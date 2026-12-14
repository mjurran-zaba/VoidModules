// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

/**
 * Apple Music Metadata Provider for VoidTune / VoidModules (1.0.1) — Tier 1 (keyless)
 *
 * 1.0.1: sanitize() replaces lone UTF-16 surrogates with U+FFFD and folds
 * control characters (QuickJS encodeURIComponent threw "URIError: expecting
 * surrogate pair" for unpaired surrogates and escaped as a thrown error);
 * search query terms are clamped to 256 characters per field so an over-long
 * title/artist cannot build an oversized URL (the term is only a hint because
 * every candidate still passes the exact identity gate).
 *
 * Metadata enrichment from Apple's public iTunes Search/Lookup JSON API
 * (itunes.apple.com). No Apple account, developer token, media-user-token, or
 * API key is required, and no credential is ever stored by this module.
 *
 * Tier 1 deliberately returns only fields the keyless API actually exposes:
 * title, artists (Apple's artist credit line), album, album artist (from the
 * album lookup), release date (date-only), primary genre, explicit flag,
 * artwork (upgraded to 600x600 when Apple's 100x100bb naming matches), an
 * Apple Music link, and the album copyright line from the lookup wrapper.
 * ISRC, UPC, label, BPM, key, language, composers, lyricists, producers and
 * description are NOT claimed because the keyless API does not publish them;
 * fetching those needs the authenticated AMP catalog (Tier 2), which is out of
 * scope for this low-risk build.
 *
 * Contract and identity rules (same conservatism as the Deezer module):
 * - Only exact normalized title + artist identity is accepted.
 * - Recording qualifiers (Live, Acoustic, Remix, Remastered...) are preserved.
 * - Presentation suffixes such as "(Official Video)" are stripped from titles.
 * - A "(feat. X)" title suffix folds into the base title only when every named
 *   feature artist is already among the requested artists.
 * - Duration is compared only when the host provides a positive duration,
 *   with a 5-second tolerance. Unknown duration uses the identity path.
 * - Artist credit strings are NOT split for display: Apple returns one
 *   combined credit line (e.g. "Lady Gaga & Bruno Mars") and splitting it would
 *   mangle names such as "Simon & Garfunkel". The combined line is returned
 *   unchanged; splitting is used only internally for identity matching.
 * - Values are bounded to the host's ModuleTrackDetails limits so an odd
 *   upstream field cannot fail host validation.
 */

const API_BASE = 'https://itunes.apple.com';
const USER_AGENT = 'VoidTune-AppleMusic/1.0.1 (https://github.com/mjurran-zaba/VoidModules)';
const SEARCH_LIMIT = 25;
const MAX_ARTIST_SEARCHES = 2;
const DEFAULT_STOREFRONT = 'us';
const DURATION_TOLERANCE_SECONDS = 5;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_LIMIT = 64;

const PRESENTATION_PATTERNS = [
  /\s*[\(\[](?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyric\s*video|audio|visualizer)[\)\]]/gi,
  /\s*-\s*(?:official\s*(?:video|audio)|lyric\s*video|audio)\s*$/gi,
];

const BRACKET_FEATURE = /[\(\[](?:feat\.?|ft\.?|featuring|with)\s+([^)\]]*?)\s*[\)\]]/i;
const TRAILING_FEATURE = /\s+(?:feat\.?|ft\.?|featuring)\s+(.+?)(?=\s+[-\u2013\u2014]\s+|$)/i;
// Host Media Info passes artists as a single joinToString(", ") string inside
// the array (e.g. ["Lady Gaga, Bruno Mars"]), so credit lists are split on
// commas/semicolons and feature connectors. "&" and "and" are deliberately not
// separators here: "Simon & Garfunkel" is one artist name, not two credits.
const CREDIT_SPLIT = /\s*(?:,|;|\s+(?:feat\.?|ft\.?|featuring|with)\s+)\s*/i;
// Candidate (Apple) credit lines DO join separate artists with "&" or "and"
// (e.g. "Lady Gaga & Bruno Mars", "Daft Punk, Pharrell Williams & Nile
// Rodgers"), so candidate credits are additionally segmented on those
// connectors for identity matching only. Requested names are never searched
// or displayed using these segments.
const CREDIT_CONNECTOR = /\s*&\s*|\s+and\s+/i;

const ARTWORK_UPSCALE = /\/100x100bb(\.(?:jpe?g|png))$/i;
const RELEASE_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

// Engine-lifetime cache: VoidTune keeps one QuickJS engine per module, and
// Media Info can be reopened for the same track. iTunes Search is paced at
// roughly 20 requests per minute per address, so complete results and clean
// misses are cached to stay well inside that budget.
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
  // Identity uses only the track's own artist credit line. collectionArtistName
  // is the album-level artist (for compilations or features it can name a
  // different act than the track), so accepting it would let an unrelated
  // track on that album pass identity. It is still used for display as
  // albumArtist when the album lookup is unavailable.
  const name = sanitize(candidate?.artistName);
  return name ? [name] : [];
}

function creditSets(candidate) {
  // core: the whole credit line and its comma/semicolon/feat parts.
  // connector: additional pieces split on "&"/"and", used only for identity
  // matching when the requested name is clearly a multi-part credit (see
  // artistIdentity). Splitting "Simon & Garfunkel" into "simon"/"garfunkel"
  // must not let a one-word artist "Simon" claim that track.
  const core = new Set();
  const connector = new Set();
  const add = (set, value) => {
    const key = normalized(value);
    if (key) set.add(key);
  };
  candidateCreditNames(candidate).forEach(name => {
    add(core, name);
    splitCredits(name).forEach(part => {
      add(core, part);
      part.split(CREDIT_CONNECTOR).forEach(piece => add(connector, piece));
    });
  });
  return { core, connector };
}

function artistIdentity(requestedArtists, candidate) {
  const requested = requestedArtists.map(normalized).filter(Boolean);
  if (!requested.length) return false;
  const { core, connector } = creditSets(candidate);
  const multi = requested.length > 1;
  return requested.some(name => {
    if (core.has(name)) return true;
    // Connector pieces are trusted only when the request itself looks like a
    // multi-part credit (several artists, or a multi-word artist name). A
    // single-token single artist must match the whole credit line, so a name
    // that is merely part of a different act ("Simon" vs "Simon & Garfunkel")
    // fails closed.
    const multiWord = name.split(' ').filter(Boolean).length > 1;
    return (multi || multiWord) && connector.has(name);
  });
}

// iTunes Search rejects very long terms and the host caps fetch URLs; the
// requested title/artist is also only a search hint because every candidate
// still passes the exact identity gate, so clamp the term component.
const QUERY_FIELD_LIMIT = 256;

function queryValue(value) {
  return sanitize(value).replace(/"/g, ' ').replace(/\s+/g, ' ').trim().slice(0, QUERY_FIELD_LIMIT);
}

function buildQuery(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value).trim())}`)
    .join('&');
}

function storefrontSetting(context) {
  const raw = context?.settings?.storefront?.value ?? context?.settings?.storefront;
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return /^[a-z]{2}$/.test(value) ? value : DEFAULT_STOREFRONT;
}

/**
 * Returns { state: 'ok', items } | { state: 'error' }.
 * The iTunes Search API answers HTTP 200 with { resultCount, results: [] } for
 * a valid empty search; non-2xx, throttling (HTTP 403/429) and malformed
 * bodies are treated as errors and are never cached as clean misses.
 */
async function requestJson(path, params) {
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
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.results)) {
    return { state: 'error' };
  }
  return { state: 'ok', items: payload.results };
}

async function searchSongs(term, storefront) {
  const result = await requestJson('/search', {
    term,
    entity: 'song',
    limit: SEARCH_LIMIT,
    country: storefront,
  });
  if (result.state === 'error') return { state: 'error', items: [] };
  // Guard against wrapper objects sneaking in: only song track rows are
  // identity-scored. A collection row has no trackName and is skipped anyway.
  const items = result.items.filter(item =>
    item && typeof item === 'object' &&
    (!item.wrapperType || item.wrapperType === 'track') &&
    typeof item.trackName === 'string');
  return { state: 'ok', items };
}

async function lookupAlbum(collectionId, storefront) {
  const result = await requestJson('/lookup', { id: collectionId, country: storefront });
  if (result.state === 'error') return { state: 'error', album: null };
  // Without entity=, lookup returns the album collection wrapper (copyright,
  // artistName, releaseDate) as a single result row.
  const album = result.items.find(item =>
    item && typeof item === 'object' && item.wrapperType === 'collection' &&
    Number(item.collectionId) === collectionId) || null;
  return { state: 'ok', album };
}

function mapExplicit(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (text === 'explicit') return true;
  if (text === 'notexplicit' || text === 'cleaned') return false;
  return null;
}

function scoreCandidate(song, requestedArtists, duration, candidate) {
  if (!candidate || typeof candidate !== 'object') return null;
  if (candidate.wrapperType && candidate.wrapperType !== 'track') return null;
  const candidateTitle = sanitize(candidate.trackName);
  if (!normalized(candidateTitle)) return null;
  if (!titleIdentity(song.title, candidateTitle, requestedArtists)) return null;
  if (!artistIdentity(requestedArtists, candidate)) return null;
  let delta = null;
  if (duration !== null) {
    const millis = Number(candidate.trackTimeMillis);
    if (!Number.isFinite(millis) || millis <= 0) return null;
    delta = Math.abs(millis / 1000 - duration);
    if (delta > DURATION_TOLERANCE_SECONDS) return null;
  }
  let score = normalized(candidateTitle) === normalized(song.title) ? 5 : 2;
  const album = sanitize(song.album);
  if (album && normalized(album) && normalized(candidate.collectionName) === normalized(album)) score += 3;
  if (typeof song.explicit === 'boolean') {
    const explicit = mapExplicit(candidate.trackExplicitness);
    if (explicit !== null && explicit === song.explicit) score += 2;
  }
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
 * Search strategy: the iTunes Search API only has a plain `term` query, so
 * up to two requested artist names are combined with the cleaned title, then
 * a title-only fallback is tried when the title has at least two normalized
 * tokens. Every candidate still passes the exact identity gate, so a loose
 * fallback query cannot substitute a wrong track.
 */
async function findCandidate(song, title, requestedArtists, duration, storefront) {
  const base = queryValue(cleanTitle(title));
  const terms = [];
  const pushTerm = value => {
    const term = queryValue(value);
    if (term && !terms.includes(term)) terms.push(term);
  };
  for (const artist of requestedArtists.slice(0, MAX_ARTIST_SEARCHES)) {
    if (!base) break;
    pushTerm(`${base} ${artist}`);
  }
  let sawError = false;
  for (const term of terms) {
    const search = await searchSongs(term, storefront);
    if (search.state === 'error') { sawError = true; continue; }
    const candidate = bestCandidate(song, requestedArtists, duration, search.items);
    if (candidate) return { candidate, state: 'ok' };
  }
  const titleTokens = normalized(title).split(' ').filter(Boolean);
  if (base && titleTokens.length >= 2 && !terms.includes(base)) {
    const search = await searchSongs(base, storefront);
    if (search.state === 'error') sawError = true;
    else {
      const candidate = bestCandidate(song, requestedArtists, duration, search.items);
      if (candidate) return { candidate, state: 'ok' };
    }
  }
  return { candidate: null, state: sawError ? 'error' : 'empty' };
}

const LIMITS = { text: 2048, list: 32, item: 512, date: 64 };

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

function artworkUrl(value) {
  const text = boundText(value);
  if (!text) return null;
  const upgraded = ARTWORK_UPSCALE.test(text) ? text.replace(ARTWORK_UPSCALE, '/600x600bb$1') : text;
  return httpsUrl(upgraded) || httpsUrl(text);
}

function pickReleaseDate(candidate, album) {
  for (const value of [candidate?.releaseDate, album?.releaseDate]) {
    const date = boundText(value, LIMITS.date);
    if (!date) continue;
    const match = RELEASE_DATE.exec(date);
    if (!match) continue;
    if (Number(match[1]) <= 1900) continue;
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  return null;
}

function buildDetails(candidate, album) {
  if (!candidate || typeof candidate !== 'object') return null;
  const title = boundText(candidate.trackName);
  // Apple exposes one combined credit line; it is kept intact (not split) so
  // names like "Simon & Garfunkel" survive unchanged for display.
  const artists = boundedList([candidate.artistName]);
  const albumTitle = boundText(candidate.collectionName);
  const albumArtist = boundText(album?.artistName) || boundText(candidate.collectionArtistName);
  const releaseDate = pickReleaseDate(candidate, album);
  const genres = boundedList([candidate.primaryGenreName, album?.primaryGenreName]);
  const copyright = boundText(album?.copyright);
  const explicit = mapExplicit(candidate.trackExplicitness);
  const artwork = artworkUrl(candidate.artworkUrl100) || artworkUrl(album?.artworkUrl100) ||
    artworkUrl(candidate.artworkUrl60);
  const url = httpsUrl(candidate.trackViewUrl);

  const result = {};
  if (title) result.title = title;
  if (artists.length) result.artists = artists;
  if (albumTitle) result.album = albumTitle;
  if (albumArtist) result.albumArtist = albumArtist;
  if (releaseDate) result.releaseDate = releaseDate;
  if (genres.length) result.genres = genres;
  if (copyright) result.copyright = copyright;
  if (explicit !== null) result.explicit = explicit;
  if (artwork) result.artworkUrl = artwork;
  if (url) result.url = url;
  return result.title && result.artists && result.artists.length ? result : null;
}

function cacheKey(title, requestedArtists, duration, storefront) {
  const artists = requestedArtists.map(normalized).filter(Boolean).join(',');
  return `${normalized(title)}|${artists}|${duration === null ? '' : Math.round(duration)}|${storefront}`;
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
  const storefront = storefrontSetting(context);
  const key = cacheKey(title, requestedArtists, duration, storefront);
  const cached = readCache(key);
  if (cached !== undefined) return cached;

  const found = await findCandidate(song, title, requestedArtists, duration, storefront);
  if (!found.candidate) {
    if (found.state === 'empty') writeCache(key, null);
    return null;
  }
  const collectionId = Number(found.candidate.collectionId);
  const albumResult = Number.isFinite(collectionId) && collectionId > 0
    ? await lookupAlbum(collectionId, storefront)
    : { state: 'empty', album: null };
  const result = buildDetails(found.candidate, albumResult.album);
  if (!result) return null;
  // A failed album lookup leaves copyright/album-artist missing; such a
  // partial result is returned but not cached so a later call can retry.
  if (albumResult.state !== 'error') writeCache(key, result);
  return result;
}

// [AUDIT-FIX 2026-11-26]: ModulePackageReader strictly enforces that exported
// functions match manifest.json capabilities (actual.length === capabilities.length).
// getTrackMetadata is the only declared capability; no other export is allowed.
module.exports = { getTrackMetadata };
