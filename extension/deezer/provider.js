// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

/**
 * Deezer Metadata Provider for VoidTune / VoidModules (1.0.1)
 *
 * 1.0.1: sanitize() replaces lone UTF-16 surrogates with U+FFFD and folds
 * control characters. QuickJS encodeURIComponent throws "URIError: expecting
 * surrogate pair" for unpaired surrogates, which escaped getTrackMetadata as a
 * thrown error instead of a clean null. No behavior change for well-formed text.
 *
 * Metadata enrichment from Deezer's public, keyless JSON API (api.deezer.com).
 * No account, cookie, or key is required. Returns fields that Deezer actually
 * exposes: title, artists, album, albumArtist, releaseDate, genres, label,
 * ISRC, UPC, contributor credits (only when roles are published), BPM (> 0),
 * explicit flag, artwork URL and a Deezer track link.
 *
 * Contract and identity rules:
 * - Only exact normalized title + artist-credit identity is accepted.
 * - Recording qualifiers (Live, Acoustic, Remix, Remastered...) are preserved.
 * - A "(feat. X)" title suffix is folded into the base title only when every
 *   credited feature artist is already among the requested artists.
 * - Duration is compared only when the host provides a positive duration,
 *   with a 5-second tolerance. Unknown duration uses the identity path.
 * - Deezer error code 800 ("no data") is a clean miss. Codes 4 (quota) and
 *   700 (busy) are retried once after a short delay. Anything else returns
 *   null; a wrong track is never substituted for a missing one.
 * - Values are bounded to the host's ModuleTrackDetails limits so a hostile
 *   or odd upstream field cannot fail host validation (e.g. BPM 0 is dropped
 *   because the host rejects non-positive BPM).
 */

const API_BASE = 'https://api.deezer.com';
const USER_AGENT = 'VoidTune-Deezer/1.0.1 (https://github.com/mjurran-zaba/VoidModules)';
const SEARCH_LIMIT = 25;
const DURATION_TOLERANCE_SECONDS = 5;
const RETRY_DELAY_MS = 600;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_LIMIT = 64;

const PRESENTATION_PATTERNS = [
  /\s*[\(\[](?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyric\s*video|audio|visualizer)[\)\]]/gi,
  /\s*-\s*(?:official\s*(?:video|audio)|lyric\s*video|audio)\s*$/gi,
];

const BRACKET_FEATURE = /[\(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]*?)\s*[\)\]]/i;
const TRAILING_FEATURE = /\s+(?:feat\.?|ft\.?|featuring)\s+(.+?)(?=\s+[-\u2013\u2014]\s+|$)/i;
// Host Media Info passes artists as a single joinToString(", ") string inside
// the array (e.g. ["Lady Gaga, Bruno Mars"]), so credit lists are split on
// commas/semicolons and feature connectors. "&" and "and" are deliberately not
// separators: "Simon & Garfunkel" is one artist name, not two credits.
const CREDIT_SPLIT = /\s*(?:,|;|\s+(?:feat\.?|ft\.?|featuring|with)\s+)\s*/i;

const ARTIST_ROLE = /^(?:main|featured|featuring|artist|primary)$/i;
const COMPOSER_ROLE = /composer|songwriter|writer/i;
const LYRICIST_ROLE = /lyricist|lyrics|author/i;
const PRODUCER_ROLE = /producer/i;

// Engine-lifetime cache: VoidTune keeps one QuickJS engine per module, and
// Media Info can be reopened for the same track. Caching only complete results
// (and clean misses) keeps Deezer's 50-requests-per-5-seconds quota safe.
const cache = new Map();

// Lone UTF-16 surrogates (unpaired) cannot be encoded into a URL: QuickJS
// encodeURIComponent and the host URL parser both raise "URIError: expecting
// surrogate pair", which would escape the provider as a failed call. Control
// characters are stripped for the same reason (host ModuleHttpClient also
// rejects raw control bytes). Replace unpaired surrogates with U+FFFD so
// well-formed text is untouched while malformed input stays a clean miss.
function sanitize(text) {
  return String(text ?? '')
    // A valid surrogate pair (2 code units) is kept; a lone surrogate becomes
    // U+FFFD. Written without lookbehind for older QuickJS engines.
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, match => match.length === 2 ? match : '\uFFFD')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .trim();
}

function cleanTitle(title) {
  let cleaned = sanitize(title);
  for (const pattern of PRESENTATION_PATTERNS) {
    cleaned = cleaned.replace(pattern, '').trim();
  }
  return cleaned || sanitize(title);
}

function normalized(value) {
  return cleanTitle(value).normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function splitCredits(value) {
  return String(value ?? '').split(CREDIT_SPLIT).map(sanitize).filter(Boolean);
}

function requestedArtistList(song) {
  const raw = [];
  if (Array.isArray(song?.artists)) song.artists.forEach(value => raw.push(value));
  else raw.push(song?.artist);
  const list = [];
  const wholes = [];
  const add = value => {
    const text = sanitize(value);
    if (text && !list.includes(text)) list.push(text);
  };
  for (const value of raw) {
    const text = sanitize(value);
    if (!text) continue;
    const parts = splitCredits(text);
    if (parts.length > 1) {
      // Host Media Info passes artists as one joinToString(", ") string.
      // Split parts come first (primary artist is usually first), while the
      // joined whole stays reachable for names like "Tyler, The Creator".
      parts.forEach(add);
      if (!wholes.includes(text)) wholes.push(text);
    } else {
      add(text);
    }
  }
  wholes.forEach(add);
  return list;
}

function durationSeconds(song) {
  const seconds = Number(song?.duration);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  const milliseconds = Number(song?.durationMs);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds / 1000;
  return null;
}

// Fold a "(feat. X)" / trailing "feat. X" phrase into the base title only when
// every named feature artist is already credited on the requested song.
function stripQualifiedFeature(title, requestedSet) {
  const pattern = BRACKET_FEATURE.test(title) ? BRACKET_FEATURE : TRAILING_FEATURE;
  const match = pattern.exec(title);
  if (!match) return title;
  const names = splitCredits(match[1]).map(normalized).filter(Boolean);
  if (!names.length || !names.every(name => requestedSet.has(name))) return title;
  return (title.slice(0, match.index) + ' ' + title.slice(match.index + match[0].length)).trim();
}

function titleIdentity(requestedTitle, candidateTitle, requestedArtists) {
  if (normalized(requestedTitle) === normalized(candidateTitle)) return true;
  const requestedSet = new Set(requestedArtists.map(normalized).filter(Boolean));
  const left = stripQualifiedFeature(requestedTitle, requestedSet);
  const right = stripQualifiedFeature(candidateTitle, requestedSet);
  return normalized(left) === normalized(right);
}

function candidateCreditNames(candidate) {
  const names = [];
  const push = value => {
    const name = sanitize(value);
    if (name) names.push(name);
  };
  push(candidate?.artist?.name);
  if (Array.isArray(candidate?.contributors)) {
    candidate.contributors.forEach(item => push(item?.name));
  }
  return names;
}

function creditSet(candidate) {
  const set = new Set();
  candidateCreditNames(candidate).forEach(name => {
    const whole = normalized(name);
    if (whole) set.add(whole);
    splitCredits(name).forEach(part => {
      const key = normalized(part);
      if (key) set.add(key);
    });
  });
  return set;
}

function artistIdentity(requestedArtists, candidate) {
  const requested = requestedArtists.map(normalized).filter(Boolean);
  if (!requested.length) return false;
  const set = creditSet(candidate);
  return requested.some(name => set.has(name));
}

function queryValue(value) {
  return sanitize(value).replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildQuery(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value).trim())}`)
    .join('&');
}

function delay(millis) {
  return new Promise(resolve => {
    if (typeof setTimeout !== 'function') { resolve(); return; }
    try { setTimeout(resolve, millis); } catch (_) { resolve(); }
  });
}

/**
 * Returns { state: 'ok', data } | { state: 'empty' } | { state: 'error' }.
 * Deezer reports errors inside HTTP 200 bodies: 800 = no data, 4 = quota,
 * 700 = service busy. Only quota/busy are retried, once.
 */
async function requestJson(path, params, retried = false) {
  let url = API_BASE + path;
  const query = params ? buildQuery(params) : '';
  if (query) url += '?' + query;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
  } catch (_) {
    return { state: 'error' };
  }
  if (!response || !response.ok) return { state: 'error' };
  let payload;
  try {
    const text = await response.text();
    if (!text || !text.trim()) return { state: 'error' };
    payload = JSON.parse(text);
  } catch (_) {
    return { state: 'error' };
  }
  if (!payload || typeof payload !== 'object') return { state: 'error' };
  const error = payload.error;
  if (error && typeof error === 'object') {
    const code = Number(error.code);
    if (code === 800) return { state: 'empty' };
    if ((code === 4 || code === 700) && !retried) {
      await delay(RETRY_DELAY_MS);
      return requestJson(path, params, true);
    }
    return { state: 'error' };
  }
  return { state: 'ok', data: payload };
}

async function searchCandidates(query) {
  const result = await requestJson('/search/track', { q: query, limit: SEARCH_LIMIT });
  if (result.state === 'error') return { state: 'error', items: [] };
  const items = result.state === 'ok' && Array.isArray(result.data?.data) ? result.data.data : [];
  return { state: 'ok', items };
}

function scoreCandidate(song, requestedArtists, duration, candidate) {
  if (!candidate || typeof candidate !== 'object') return null;
  const candidateTitle = sanitize(candidate.title);
  if (!normalized(candidateTitle)) return null;
  if (!titleIdentity(song.title, candidateTitle, requestedArtists)) return null;
  if (!artistIdentity(requestedArtists, candidate)) return null;
  let delta = null;
  if (duration !== null) {
    const value = Number(candidate.duration);
    if (!Number.isFinite(value) || value <= 0) return null;
    delta = Math.abs(value - duration);
    if (delta > DURATION_TOLERANCE_SECONDS) return null;
  }
  let score = normalized(candidateTitle) === normalized(song.title) ? 5 : 2;
  const album = sanitize(song.album);
  if (album && normalized(album) && normalized(candidate?.album?.title) === normalized(album)) score += 3;
  if (typeof song.explicit === 'boolean' && typeof candidate.explicit_lyrics === 'boolean' &&
      candidate.explicit_lyrics === song.explicit) score += 2;
  if (delta !== null) score += DURATION_TOLERANCE_SECONDS - delta;
  return score;
}

function bestCandidate(song, requestedArtists, duration, items) {
  let best = null;
  let bestScore = -Infinity;
  for (const item of items) {
    const score = scoreCandidate(song, requestedArtists, duration, item);
    if (score !== null && score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Search strategy: Deezer's advanced query (artist:"..." track:"...") per
 * requested artist (collaborations list a different primary artist per
 * edition), then one plain-text fallback. Up to 3 artists are tried.
 */
async function findCandidate(song, title, requestedArtists, duration) {
  const trackQuery = queryValue(title);
  let sawError = false;
  for (const artist of requestedArtists.slice(0, 3)) {
    const artistQuery = queryValue(artist);
    if (!artistQuery || !trackQuery) continue;
    const search = await searchCandidates(`artist:"${artistQuery}" track:"${trackQuery}"`);
    if (search.state === 'error') { sawError = true; continue; }
    const candidate = bestCandidate(song, requestedArtists, duration, search.items);
    if (candidate) return { candidate, state: 'ok' };
  }
  const plainTitle = queryValue(cleanTitle(title));
  const plainArtist = queryValue(requestedArtists[0]);
  if (plainTitle && plainArtist) {
    const search = await searchCandidates(`${plainTitle} ${plainArtist}`);
    if (search.state === 'error') sawError = true;
    else {
      const candidate = bestCandidate(song, requestedArtists, duration, search.items);
      if (candidate) return { candidate, state: 'ok' };
    }
  }
  return { candidate: null, state: sawError ? 'error' : 'empty' };
}

async function fetchDetails(candidate) {
  const trackId = Number(candidate.id);
  const albumId = Number(candidate?.album?.id);
  const trackJob = Number.isFinite(trackId) && trackId > 0
    ? requestJson(`/track/${trackId}`)
    : Promise.resolve({ state: 'empty' });
  const albumJob = Number.isFinite(albumId) && albumId > 0
    ? requestJson(`/album/${albumId}`)
    : Promise.resolve({ state: 'empty' });
  const [trackResult, albumResult] = await Promise.all([trackJob, albumJob]);
  return {
    track: trackResult.state === 'ok' ? trackResult.data : null,
    album: albumResult.state === 'ok' ? albumResult.data : null,
    failed: trackResult.state === 'error' || albumResult.state === 'error',
  };
}

const LIMITS = { text: 2048, list: 32, item: 512, date: 64, isrc: 32, upc: 32 };

function boundText(value, limit = LIMITS.text) {
  const text = sanitize(value);
  return text && text.length <= limit ? text : null;
}

function boundedList(values) {
  const seen = new Set();
  const list = [];
  for (const value of values) {
    const text = boundText(value, LIMITS.item);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(text);
    if (list.length >= LIMITS.list) break;
  }
  return list;
}

function httpsUrl(value) {
  const text = boundText(value);
  if (!text) return null;
  return /^https:\/\/[^\s/@?#]+(?:[/?#][^\s]*)?$/.test(text) ? text : null;
}

function contributorNames(contributors, pattern) {
  if (!Array.isArray(contributors)) return [];
  const names = [];
  contributors.forEach(item => {
    if (!item || typeof item.name !== 'string' || typeof item.role !== 'string') return;
    if (!pattern.test(item.role.trim())) return;
    names.push(item.name);
  });
  return names;
}

function pickReleaseDate(track, album) {
  for (const value of [track?.release_date, album?.release_date]) {
    const date = boundText(value, LIMITS.date);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (Number(date.slice(0, 4)) <= 1900) continue;
    return date;
  }
  return null;
}

function boundIsrc(value) {
  const text = boundText(value, LIMITS.isrc);
  return text && /^[A-Z0-9][A-Z0-9-]{4,31}$/i.test(text) ? text.toUpperCase() : null;
}

function boundUpc(value) {
  const text = boundText(value, LIMITS.upc);
  return text && /^[0-9]{6,32}$/.test(text) ? text : null;
}

function boundBpm(value) {
  const bpm = Number(value);
  return Number.isFinite(bpm) && bpm > 0 && bpm < 1000 ? bpm : null;
}

function buildDetails(song, candidate, track, album) {
  const source = track && typeof track === 'object' ? track : candidate;
  const contributors = Array.isArray(track?.contributors) ? track.contributors
    : Array.isArray(candidate?.contributors) ? candidate.contributors : [];
  let artists = boundedList(contributorNames(contributors, ARTIST_ROLE));
  if (!artists.length) {
    const primary = sanitize(source?.artist?.name) || sanitize(candidate?.artist?.name);
    artists = boundedList([primary]);
  }
  const title = boundText(source?.title) || boundText(candidate?.title);
  const albumTitle = boundText(source?.album?.title) || boundText(candidate?.album?.title);
  const albumArtist = boundText(album?.artist?.name);
  const releaseDate = pickReleaseDate(track, album);
  const genres = boundedList((Array.isArray(album?.genres?.data) ? album.genres.data : []).map(item => item?.name));
  const label = boundText(album?.label);
  const isrc = boundIsrc(track?.isrc || candidate?.isrc);
  const upc = boundUpc(album?.upc);
  const composers = boundedList(contributorNames(contributors, COMPOSER_ROLE));
  const lyricists = boundedList(contributorNames(contributors, LYRICIST_ROLE));
  const producers = boundedList(contributorNames(contributors, PRODUCER_ROLE));
  const bpm = boundBpm(track?.bpm);
  let explicitValue = source?.explicit_lyrics;
  if (typeof explicitValue !== 'boolean') explicitValue = candidate?.explicit_lyrics;
  const explicit = typeof explicitValue === 'boolean' ? explicitValue : null;
  const cover = source?.album || candidate?.album || {};
  const artworkUrl = httpsUrl(cover.cover_xl) || httpsUrl(album?.cover_xl) ||
    httpsUrl(cover.cover_big) || httpsUrl(cover.cover_medium);
  const url = httpsUrl(source?.link) || httpsUrl(candidate?.link);

  const result = {};
  if (title) result.title = title;
  if (artists.length) result.artists = artists;
  if (albumTitle) result.album = albumTitle;
  if (albumArtist) result.albumArtist = albumArtist;
  if (releaseDate) result.releaseDate = releaseDate;
  if (genres.length) result.genres = genres;
  if (label) result.label = label;
  if (isrc) result.isrc = isrc;
  if (upc) result.upc = upc;
  if (composers.length) result.composers = composers;
  if (lyricists.length) result.lyricists = lyricists;
  if (producers.length) result.producers = producers;
  if (bpm !== null) result.bpm = bpm;
  if (explicit !== null) result.explicit = explicit;
  if (artworkUrl) result.artworkUrl = artworkUrl;
  if (url) result.url = url;
  return result.title && result.artists && result.artists.length ? result : null;
}

function cacheKey(title, requestedArtists, duration) {
  const artists = requestedArtists.map(normalized).filter(Boolean).join(',');
  return `${normalized(title)}|${artists}|${duration === null ? '' : Math.round(duration)}`;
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

async function getTrackMetadata(song, context) {
  if (!song || typeof song.title !== 'string') return null;
  const title = sanitize(song.title);
  if (!normalized(title)) return null;
  const requestedArtists = requestedArtistList(song);
  if (!requestedArtists.length || !requestedArtists.some(name => normalized(name))) return null;
  const duration = durationSeconds(song);
  const key = cacheKey(title, requestedArtists, duration);
  const cached = readCache(key);
  if (cached !== undefined) return cached;

  const found = await findCandidate(song, title, requestedArtists, duration);
  if (!found.candidate) {
    if (found.state === 'empty') writeCache(key, null);
    return null;
  }
  const details = await fetchDetails(found.candidate);
  const result = buildDetails(song, found.candidate, details.track, details.album);
  if (!details.failed) writeCache(key, result);
  return result;
}

// [AUDIT-FIX 2026-11-26]: ModulePackageReader strictly enforces that exported
// functions match manifest.json capabilities (actual.length === capabilities.length).
// getTrackMetadata is the only declared capability; no other export is allowed.
module.exports = { getTrackMetadata };
