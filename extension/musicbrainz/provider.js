// MusicBrainz metadata provider for VoidTune / VoidModules (experimental).
//
// Uses the public MusicBrainz Web Service v2 without an account, key, or cookie.
// The adapter is intentionally metadata-only: it never resolves audio streams.
//
// Match policy:
// - Exact normalized recording title and artist credit are required.
// - Search-index aliases may be accepted only when an exact alias is returned by
//   the recording lookup; a high search score alone is never proof of identity.
// - If the requested duration is known, the MusicBrainz recording length must
//   be present and within five seconds.
// - A unique release group may contribute its group-level album title. Edition-
//   specific album artist, release date, and UPC are returned only when an exact
//   requested release title identifies one release. Ambiguous editions are never guessed.
// - A single ISRC is returned only when the recording has exactly one valid
//   distinct ISRC; multiple identifiers are ambiguous in this host contract.
//
// The host asks metadata providers in order and uses the first non-null result;
// it does not merge details from multiple modules. This provider therefore
// returns null unless MusicBrainz supplies meaningful enrichment, not only a
// title, artist, or MusicBrainz link.

const API_BASE = 'https://musicbrainz.org/ws/2';
const USER_AGENT = 'VoidTune-MusicBrainz/0.1.0 (https://github.com/mjurran-zaba/VoidModules)';
const SEARCH_LIMIT = 25;
const MAX_SEARCH_FIELD = 256;
const ALIAS_SEARCH_SCORE_MIN = 85;
const DURATION_TOLERANCE_MS = 5000;
const REQUEST_INTERVAL_MS = 1100;
const REQUEST_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_LIMIT = 64;
const MAX_JSON_CHARS = 1024 * 1024;

const MBID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/;
const DATE_PATTERN = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

const PRESENTATION_PATTERNS = [
  /\s*[\[(](?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyrics?\s*video|audio|visualizer)[\])]/gi,
  /\s*-\s*(?:official\s*(?:video|audio)|lyrics?\s*video|audio)\s*$/gi,
];

const cache = new Map();
const inFlight = new Map();
let lastRequestStartedAt = null;
let requestQueue = Promise.resolve();

function sanitize(value) {
  return String(value ?? '')
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, match => match.length === 2 ? match : '\uFFFD')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .trim();
}

function cleanPresentationTitle(value) {
  const original = sanitize(value);
  let cleaned = original;
  for (const pattern of PRESENTATION_PATTERNS) cleaned = cleaned.replace(pattern, '').trim();
  return cleaned || original;
}

function normalized(value) {
  return cleanPresentationTitle(value).normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function boundText(value, limit = 2048) {
  const text = sanitize(value);
  return text && text.length <= limit ? text : null;
}

function boundedList(values, limit = 32, itemLimit = 512) {
  if (!Array.isArray(values)) return [];
  const result = [];
  const seen = new Set();
  for (const raw of values) {
    const value = sanitize(raw);
    if (!value || value.length > itemLimit) continue;
    const key = normalized(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    if (result.length >= limit) break;
  }
  return result;
}

function requestedArtists(song) {
  const raw = Array.isArray(song?.artists) ? song.artists : [song?.artist];
  return raw.map(item => sanitize(typeof item === 'string' ? item : item?.name)).filter(Boolean).slice(0, 8);
}

function creditInfo(rawCredit, fallbackPhrase) {
  const names = [];
  let phrase = '';
  if (Array.isArray(rawCredit)) {
    phrase = rawCredit.map(entry => {
      const name = sanitize(entry?.name || entry?.artist?.name);
      if (name && !names.includes(name)) names.push(name);
      return name + sanitize(entry?.joinphrase);
    }).join('');
  }
  if (!phrase) phrase = sanitize(fallbackPhrase);
  if (!names.length && phrase) names.push(phrase);
  return { names: boundedList(names), phrase: boundText(phrase, 2048) };
}

function artistIdentityMatches(requested, credit) {
  if (!requested.length) return false;
  const requestedKeys = requested.map(normalized).filter(Boolean);
  const creditKeys = credit.names.map(normalized).filter(Boolean);
  const phraseKey = normalized(credit.phrase);
  if (!requestedKeys.length || !creditKeys.length) return false;

  // VoidTune may pass a single joined credit line (for example, "Artist A, Artist B")
  // or separate artist entries. A normalized full-line match handles joinphrases
  // without splitting legitimate names such as "Tyler, The Creator".
  if (requestedKeys.length === 1) {
    return requestedKeys[0] === phraseKey || creditKeys.includes(requestedKeys[0]);
  }
  if (normalized(requested.join(' ')) === phraseKey) return true;
  return requestedKeys.every(key => creditKeys.includes(key));
}

function durationMs(song) {
  const milliseconds = Number(song?.durationMs);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds;
  const seconds = Number(song?.duration);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

function lengthMatches(requestedDuration, value) {
  if (requestedDuration === null) return true;
  const candidateDuration = Number(value);
  return Number.isFinite(candidateDuration) && candidateDuration > 0 &&
    Math.abs(candidateDuration - requestedDuration) <= DURATION_TOLERANCE_MS;
}

function sameTitle(requestedTitle, candidateTitle) {
  const requested = normalized(requestedTitle);
  return requested.length > 0 && requested === normalized(candidateTitle);
}

function escapeSearchPhrase(value) {
  const luceneSpecials = '+-!(){}[]^"~*?:\\/';
  let escaped = '';
  for (const character of sanitize(value).slice(0, MAX_SEARCH_FIELD)) {
    if (luceneSpecials.includes(character)) escaped += '\\';
    escaped += character;
  }
  return `"${escaped.replace(/&&/g, '\\&&').replace(/\|\|/g, '\\||')}"`;
}

function searchQuery(title, artist) {
  return `recording:${escapeSearchPhrase(title)} AND artist:${escapeSearchPhrase(artist)}`;
}

function queryString(parameters) {
  return Object.entries(parameters)
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function delay(milliseconds) {
  return new Promise((resolve, reject) => {
    if (typeof setTimeout !== 'function') {
      reject(new Error('Timer runtime unavailable for MusicBrainz request pacing'));
      return;
    }
    try { setTimeout(resolve, milliseconds); } catch (error) { reject(error); }
  });
}

async function pacedFetch(url) {
  const previous = requestQueue;
  let release;
  requestQueue = new Promise(resolve => { release = resolve; });
  await previous;
  try {
    if (lastRequestStartedAt !== null) {
      const wait = REQUEST_INTERVAL_MS - (Date.now() - lastRequestStartedAt);
      if (wait > 0) await delay(wait);
    }
    if (typeof AbortController !== 'function' || typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') {
      throw new Error('Abortable timed fetch is not available in this module runtime');
    }

    lastRequestStartedAt = Date.now();
    const controller = new AbortController();
    let timeoutId;
    try {
      timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      return await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        signal: controller.signal,
      });
    } finally {
      if (timeoutId !== undefined) {
        try { clearTimeout(timeoutId); } catch (_) { /* timer cleanup must not hide the request result */ }
      }
    }
  } finally {
    release();
  }
}

async function requestJson(url) {
  let response;
  try {
    response = await pacedFetch(url);
  } catch (_) {
    return { state: 'error' };
  }
  if (!response) return { state: 'error' };
  if (response.status === 404) return { state: 'miss' };
  if (!response.ok) return { state: 'error' };

  let payload;
  try {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_JSON_CHARS) return { state: 'error' };
    const text = await response.text();
    if (!text || text.length > MAX_JSON_CHARS) return { state: 'error' };
    payload = JSON.parse(text);
  } catch (_) {
    return { state: 'error' };
  }
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? { state: 'ok', data: payload }
    : { state: 'error' };
}

function readCache(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache(key, value) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

function candidateFor(song, artists, requestedDuration, candidate) {
  if (!candidate || typeof candidate !== 'object' || !MBID_PATTERN.test(sanitize(candidate.id))) return null;
  const title = boundText(candidate.title);
  if (!title) return null;
  const credit = creditInfo(candidate['artist-credit'], candidate['artist-credit-phrase']);
  if (!artistIdentityMatches(artists, credit)) return null;
  if (!lengthMatches(requestedDuration, candidate.length)) return null;

  const exactTitle = sameTitle(song.title, title);
  const score = Number(candidate.score);
  // A high search score is only a shortlist hint for aliases. The actual alias
  // must still be present and match exactly in the recording lookup response.
  if (!exactTitle && (!Number.isFinite(score) || score < ALIAS_SEARCH_SCORE_MIN)) return null;
  const candidateLength = Number(candidate.length);
  const delta = requestedDuration === null ? 0 : Math.abs(candidateLength - requestedDuration);
  return { record: candidate, title, credit, exactTitle, score: Number.isFinite(score) ? score : 0, delta };
}

function rankCandidates(candidates) {
  const sorted = [...candidates].sort((left, right) =>
    Number(right.exactTitle) - Number(left.exactTitle) ||
    right.score - left.score ||
    left.delta - right.delta ||
    left.record.id.localeCompare(right.record.id));
  if (!sorted.length) return null;
  const first = sorted[0];
  const second = sorted[1];
  if (second && first.record.id !== second.record.id && first.exactTitle === second.exactTitle &&
      first.score === second.score && first.delta === second.delta) return null;
  return first.record;
}

function lookupTitleMatches(songTitle, recording) {
  if (sameTitle(songTitle, recording?.title)) return true;
  const aliases = Array.isArray(recording?.aliases) ? recording.aliases : [];
  return aliases.some(alias => sameTitle(songTitle, alias?.name));
}

function validReleaseDate(value) {
  const text = sanitize(value);
  const match = text.match(DATE_PATTERN);
  if (!match) return null;
  const year = Number(match[1]);
  if (year < 1) return null;
  if (!match[2]) return text;

  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (!match[3]) return text;

  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= monthLengths[month - 1] ? text : null;
}

function validIsrcs(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => sanitize(item).toUpperCase()).filter(item => ISRC_PATTERN.test(item)))];
}

function validBarcode(value) {
  const text = sanitize(value);
  return /^\d{8,14}$/.test(text) ? text : null;
}

function releaseSort(left, right) {
  const leftOfficial = left.status === 'Official' ? 1 : 0;
  const rightOfficial = right.status === 'Official' ? 1 : 0;
  if (leftOfficial !== rightOfficial) return rightOfficial - leftOfficial;
  const leftDate = validReleaseDate(left.date) || '9999';
  const rightDate = validReleaseDate(right.date) || '9999';
  return leftDate.localeCompare(rightDate) || sanitize(left.id).localeCompare(sanitize(right.id));
}

function uniqueReleaseGroup(rows) {
  if (!rows.length) return null;
  const groupIds = rows.map(release => sanitize(release['release-group']?.id));
  const groupTitles = rows.map(release => boundText(release['release-group']?.title));
  if (groupIds.some(id => !MBID_PATTERN.test(id)) || new Set(groupIds).size !== 1 ||
      groupTitles.some(title => !title) || new Set(groupTitles.map(normalized)).size !== 1) return null;
  return {id: groupIds[0], title: groupTitles[0]};
}

function selectRelease(song, releases) {
  if (!Array.isArray(releases)) return null;
  const rows = releases.filter(release => release && typeof release === 'object' &&
    MBID_PATTERN.test(sanitize(release.id)) && boundText(release.title));
  if (!rows.length) return null;

  const requestedAlbum = normalized(song?.album);
  if (requestedAlbum) {
    // A unique exact release title can identify edition-specific fields such as
    // barcode and release credit. A group-title match is useful for the group
    // name only; it cannot safely identify one reissue or UPC.
    const exactReleases = rows.filter(release => normalized(release.title) === requestedAlbum);
    if (exactReleases.length === 1) {
      const selected = exactReleases[0];
      return {release: selected, title: boundText(selected.title)};
    }
    if (exactReleases.length > 1) return null;

    const groupMatches = rows.filter(release => normalized(release['release-group']?.title) === requestedAlbum);
    const group = uniqueReleaseGroup(groupMatches);
    return group ? {release: null, title: group.title} : null;
  }

  // Without a requested album, only expose a group-level title. Even a unique
  // release-group can contain multiple editions, so don't guess its UPC, date,
  // or release artist credit from an arbitrary release row.
  const group = uniqueReleaseGroup(rows);
  return group ? {release: null, title: group.title} : null;
}

function buildDetails(song, recording, selected) {
  const title = boundText(recording.title);
  const recordingCredit = creditInfo(recording['artist-credit'], recording['artist-credit-phrase']);
  const artists = boundedList(recordingCredit.names);
  if (!title || !artists.length) return null;

  const release = selected?.release;
  const releaseCredit = release
    ? creditInfo(release['artist-credit'], release['artist-credit-phrase'])
    : { names: [], phrase: null };
  const isrcs = validIsrcs(recording.isrcs);
  const genres = boundedList((Array.isArray(recording.genres) ? recording.genres : [])
    .map(genre => typeof genre === 'string' ? genre : genre?.name));
  const releaseDate = validReleaseDate(release?.date) || validReleaseDate(recording['first-release-date']);

  const result = { title, artists };
  if (selected?.title) result.album = selected.title;
  if (releaseCredit.phrase) result.albumArtist = releaseCredit.phrase;
  if (releaseDate) result.releaseDate = releaseDate;
  if (genres.length) result.genres = genres;
  if (isrcs.length === 1) result.isrc = isrcs[0];
  const barcode = validBarcode(release?.barcode);
  if (barcode) result.upc = barcode;
  result.url = `https://musicbrainz.org/recording/${recording.id}`;

  // Avoid becoming an early, low-value provider result that would suppress a
  // richer provider later in VoidTune's first-success metadata chain.
  const requestedAlbum = normalized(song.album);
  const albumAddsInformation = result.album && (!requestedAlbum || normalized(result.album) !== requestedAlbum);
  const enriched = albumAddsInformation || result.albumArtist || result.releaseDate ||
    result.genres?.length || result.isrc || result.upc;
  return enriched ? result : null;
}

function cacheKey(song, artists, requestedDuration) {
  return [normalized(song.title), artists.map(normalized).join(','), normalized(song.album),
    requestedDuration === null ? '' : Math.round(requestedDuration)].join('|');
}

async function lookup(song, artists, requestedDuration) {
  const title = sanitize(song.title).slice(0, MAX_SEARCH_FIELD);
  const artist = artists[0]?.slice(0, MAX_SEARCH_FIELD);
  if (!title || !artist) return { state: 'miss', value: null };

  const searchUrl = `${API_BASE}/recording/?${queryString({
    query: searchQuery(title, artist),
    fmt: 'json',
    limit: SEARCH_LIMIT,
  })}`;
  const search = await requestJson(searchUrl);
  if (search.state !== 'ok') return search.state === 'miss'
    ? { state: 'miss', value: null }
    : { state: 'error' };
  const rows = Array.isArray(search.data.recordings) ? search.data.recordings : [];
  const ranked = rankCandidates(rows.map(row => candidateFor(song, artists, requestedDuration, row)).filter(Boolean));
  if (!ranked) return { state: 'miss', value: null };

  const lookupUrl = `${API_BASE}/recording/${encodeURIComponent(ranked.id)}?${queryString({
    inc: 'aliases artist-credits genres isrcs releases release-groups',
    fmt: 'json',
  })}`;
  const detail = await requestJson(lookupUrl);
  if (detail.state !== 'ok') return detail.state === 'miss'
    ? { state: 'miss', value: null }
    : { state: 'error' };
  const recording = detail.data;
  if (sanitize(recording.id) !== sanitize(ranked.id) || !lookupTitleMatches(song.title, recording) ||
      !lookupTitleMatches(ranked.title, recording) ||
      !artistIdentityMatches(artists, creditInfo(recording['artist-credit'], recording['artist-credit-phrase'])) ||
      !lengthMatches(requestedDuration, recording.length)) return { state: 'miss', value: null };

  const selectedRelease = selectRelease(song, recording.releases);
  if (normalized(song.album) && !selectedRelease) return { state: 'miss', value: null };
  const value = buildDetails(song, recording, selectedRelease);
  return value ? { state: 'ok', value } : { state: 'miss', value: null };
}

async function getTrackMetadata(song) {
  if (!song || typeof song.title !== 'string') return null;
  const title = sanitize(song.title);
  const artists = requestedArtists(song);
  if (!normalized(title) || !artists.some(normalized)) return null;

  const requestedDuration = durationMs(song);
  const key = cacheKey({ ...song, title }, artists, requestedDuration);
  const cached = readCache(key);
  if (cached !== undefined) return cached;
  if (inFlight.has(key)) return inFlight.get(key);

  const pending = lookup({ ...song, title }, artists, requestedDuration)
    .then(result => {
      if (result.state === 'ok' || result.state === 'miss') writeCache(key, result.value);
      return result.state === 'ok' ? result.value : null;
    })
    .catch(() => null)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}

module.exports = { getTrackMetadata };
