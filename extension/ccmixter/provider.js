// VoidModules ccMixter audio provider (0.1.1, experimental)
//
// WHAT & WHY:
// - Uses ccMixter's public Query API for search and exact upload lookup.
// - Requests only CC BY items, then independently checks every result's license URL.
// - Resolves only direct, ccMixter-hosted MP3/FLAC files that are not explicitly
//   marked as previews. ZIPs, remote files, unknown formats and unknown licenses
//   fail closed so a preview or non-CC-BY item is never presented as a full track.
// - getTrackMetadata exposes the item page and per-track CC BY attribution in
//   VoidTune Media Info only after this provider resolved that same host song to a
//   specific ccMixter upload and title/artist/duration still match. The association
//   lives only in this provider engine's memory: VoidTune's completed-download
//   binding does not persist this legal metadata, so offline attribution after a
//   process restart is not guaranteed.
//
// Rights boundary: ccMixter identifies the uploader-applied license; this module
// cannot independently verify the uploader's chain of title. Check the source page
// before reuse. This is not a blanket license for the ccMixter catalogue.

const API = 'https://ccmixter.org/api/query';
const USER_AGENT = 'VoidModules-ccMixter/0.1.1 (https://github.com/mjurran-zaba/VoidModules)';
const SEARCH_LIMIT_MAX = 30;
// Rights metadata is refreshed frequently; this short cache only bridges the
// host's search -> stream-resolution calls and avoids using a long-stale license.
const CACHE_TTL_MS = 60 * 1000;
const SELECTED_CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_LIMIT = 64;
const MAX_QUERY_LENGTH = 512;
const MAX_API_TEXT_LENGTH = 8 * 1024 * 1024;
const SUPPORTED_LICENSE_VERSIONS = ['1.0', '2.0', '2.5', '3.0', '4.0'];
const itemCache = new Map();
// Store attribution only after this module actually resolved an audio stream for
// the current host song. Returning metadata for unrelated songs would make this
// module win VoidTune's first-success metadata-provider chain unnecessarily.
const selectedCache = new Map();

const NAMED_ENTITIES = {
  amp: '&',
  apos: "'",
  gt: '>',
  hellip: '\u2026',
  laquo: '\u00ab',
  lt: '<',
  mdash: '\u2014',
  nbsp: ' ',
  ndash: '\u2013',
  quot: '"',
  raquo: '\u00bb',
};

function sanitize(value, maximum = 2048) {
  let text = String(value ?? '')
    // Keep valid UTF-16 pairs but replace lone surrogates before URL building.
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, match => match.length === 2 ? match : '\ufffd')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximum);
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return text;
}

function decodeEntities(value) {
  return sanitize(String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name.toLowerCase())
      ? NAMED_ENTITIES[name.toLowerCase()] : whole;
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
    if (code <= 0xffff) return String.fromCharCode(code);
    const point = code - 0x10000;
    return String.fromCharCode(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff));
  }));
}

function text(value, maximum = 512) {
  return decodeEntities(value).slice(0, maximum);
}

function numericId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
  const id = String(value);
  return /^\d{1,20}$/.test(id) && !/^0+$/.test(id) ? id : '';
}

function safeTrackPageUrl(value, id) {
  const url = typeof value === 'string' ? value : '';
  const match = /^https:\/\/ccmixter\.org\/files\/([A-Za-z0-9_.~-]{1,128})\/(\d{1,20})$/.exec(url);
  return match && match[2] === id ? url : '';
}

function safeDownloadUrl(value, extension) {
  const url = typeof value === 'string' ? value : '';
  if (url.length > 2048 || /[\\\s\u0000-\u001f\u007f]/.test(url) || /%(?:2f|5c|2e)/i.test(url)) return '';
  const match = /^https:\/\/ccmixter\.org\/content\/([^/?#]+)\/([^/?#]+)(?:\?[^#]*)?$/.exec(url);
  if (!match || match[2].toLowerCase().slice(-(extension.length + 1)) !== '.' + extension) return '';
  if (match[1] === '.' || match[1] === '..' || match[2].startsWith('.') || match[2].includes('..')) return '';
  return url;
}

function licenseInfo(record) {
  const rawUrl = typeof record?.license_url === 'string' ? record.license_url.trim() : '';
  const match = /^https?:\/\/creativecommons\.org\/licenses\/by\/(1\.0|2\.0|2\.5|3\.0|4\.0)\/?$/i.exec(rawUrl);
  if (!match || !SUPPORTED_LICENSE_VERSIONS.includes(match[1])) return null;
  const name = text(record?.license_name, 128);
  if (!/^Attribution(?:\s+\(\d+\.\d+\))?$/i.test(name)) return null;
  const namedVersion = /\((\d+\.\d+)\)/.exec(name)?.[1];
  if (namedVersion && namedVersion !== match[1]) return null;
  return {
    version: match[1],
    name: 'CC BY ' + match[1],
    url: 'https://creativecommons.org/licenses/by/' + match[1] + '/',
  };
}

function parseDuration(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{1,4}:\d{2}(?::\d{2})?$/.test(raw)) return null;
  const parts = raw.split(':').map(Number);
  let seconds;
  if (parts.length === 2) {
    if (parts[1] > 59) return null;
    seconds = parts[0] * 60 + parts[1];
  } else {
    if (parts[1] > 59 || parts[2] > 59) return null;
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return seconds > 0 && Number.isSafeInteger(seconds) ? seconds : null;
}

function fileIsPreview(file) {
  const extra = file?.file_extra && typeof file.file_extra === 'object' ? file.file_extra : {};
  const flags = [file?.file_is_preview, file?.is_preview, file?.preview, extra.preview];
  for (const value of flags) {
    if (value === undefined || value === null || value === false || value === 0) continue;
    const flag = String(value).trim().toLowerCase();
    if (!['', '0', 'false', 'no', 'off'].includes(flag)) return true;
  }
  const markers = [extra.type, extra.ccud].map(value => String(value ?? '').toLowerCase());
  return markers.some(value => value.includes('preview'));
}

function isRemoteFile(file) {
  const raw = file?.file_is_remote;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw !== 'string') return true;
  return !['', '0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase());
}

function parseRate(value, unit) {
  const match = new RegExp('^(\\d+(?:\\.\\d+)?)\\s*' + unit + '$', 'i').exec(String(value ?? '').trim());
  if (!match) return null;
  const result = Number(match[1]);
  return Number.isFinite(result) && result > 0 ? result : null;
}

function audioFile(file, uploadId) {
  if (!file || typeof file !== 'object' || isRemoteFile(file) || fileIsPreview(file)) return null;
  if (numericId(file.file_upload) !== uploadId) return null;

  const info = file.file_format_info && typeof file.file_format_info === 'object' ? file.file_format_info : {};
  if (String(info['media-type'] ?? '').toLowerCase() !== 'audio') return null;
  const extension = text(file.file_nicname || info['default-ext'], 16).replace(/^\./, '').toLowerCase();
  const declaredMime = String(info.mime_type ?? '').toLowerCase();
  let mimeType;
  let codecs;
  if (extension === 'mp3' && declaredMime === 'audio/mpeg') {
    mimeType = 'audio/mpeg';
    codecs = 'mp3';
  } else if (extension === 'flac' && (declaredMime === 'audio/x-flac' || declaredMime === 'audio/flac')) {
    mimeType = 'audio/flac';
    codecs = 'flac';
  } else {
    return null;
  }

  const downloadUrl = safeDownloadUrl(file.download_url, extension);
  const contentLength = Number(file.file_rawsize);
  if (!downloadUrl || !Number.isSafeInteger(contentLength) || contentLength <= 0 || contentLength > 512 * 1024 * 1024) return null;

  const duration = parseDuration(info.ps);
  const bitrateKbps = parseRate(info.br, 'kbps');
  const sampleRateKhz = parseRate(info.sr, 'k');
  return {
    url: downloadUrl,
    extension,
    mimeType,
    codecs,
    contentLength,
    duration,
    bitrate: bitrateKbps ? Math.round(bitrateKbps * 1000) : 0,
    sampleRate: sampleRateKhz ? Math.round(sampleRateKhz * 1000) : null,
  };
}

function makeEntry(record) {
  if (!record || typeof record !== 'object') return null;
  const id = numericId(record.upload_id);
  if (!id || !licenseInfo(record)) return null;
  const title = text(record.upload_name, 512);
  const artist = text(record.user_real_name || record.user_name, 256);
  const extra = record.upload_extra && typeof record.upload_extra === 'object' && !Array.isArray(record.upload_extra)
    ? record.upload_extra : {};
  const featured = text(extra.featuring, 256);
  const pageUrl = safeTrackPageUrl(record.file_page_url, id);
  const license = licenseInfo(record);
  if (!title || !artist || !pageUrl || !license || !Array.isArray(record.files)) return null;

  // Prefer a directly hosted MP3 for broad device support, falling back to FLAC
  // only when the item has no eligible MP3. A separate preview file is ignored.
  const candidates = record.files.map(file => audioFile(file, id)).filter(Boolean);
  candidates.sort((left, right) => (left.extension === 'mp3' ? 0 : 1) - (right.extension === 'mp3' ? 0 : 1));
  const file = candidates[0];
  if (!file) return null;

  const entry = {id, title, artist, pageUrl, license, file};
  if (featured && normalized(featured) !== normalized(artist)) entry.featured = featured;
  const rawDuration = file.duration;
  if (rawDuration) entry.duration = rawDuration;
  return entry;
}

function cacheEntry(entry) {
  itemCache.delete(entry.id);
  itemCache.set(entry.id, {entry, expiresAt: Date.now() + CACHE_TTL_MS});
  while (itemCache.size > CACHE_LIMIT) itemCache.delete(itemCache.keys().next().value);
}

function cacheSelectedSong(song, entry) {
  const key = selectedSongKey(song);
  if (!key || !matchesSong(song, entry)) return;
  selectedCache.delete(key);
  selectedCache.set(key, {entry, expiresAt: Date.now() + SELECTED_CACHE_TTL_MS});
  while (selectedCache.size > CACHE_LIMIT) selectedCache.delete(selectedCache.keys().next().value);
}

function cachedSelectedSong(song) {
  const key = selectedSongKey(song);
  if (!key) return null;
  const item = selectedCache.get(key);
  if (!item) return null;
  if (item.expiresAt <= Date.now()) {
    selectedCache.delete(key);
    return null;
  }
  selectedCache.delete(key);
  selectedCache.set(key, item);
  return item.entry;
}

function cachedEntry(id) {
  const item = itemCache.get(id);
  if (!item) return null;
  if (item.expiresAt <= Date.now()) {
    itemCache.delete(id);
    return null;
  }
  itemCache.delete(id);
  itemCache.set(id, item);
  return item.entry;
}

async function fetchRecords(params) {
  const query = new URLSearchParams(Object.assign({f: 'json', dataview: 'default'}, params));
  const response = await fetch(API + '?' + query.toString(), {
    headers: {Accept: 'application/json', 'User-Agent': USER_AGENT},
  });
  if (!response || !response.ok) throw new Error('ccMixter request failed with HTTP ' + String(response?.status ?? 0));
  const body = await response.text();
  if (typeof body !== 'string' || !body.trim() || body.length > MAX_API_TEXT_LENGTH) {
    throw new Error('ccMixter returned an empty or oversized response');
  }
  let payload;
  try { payload = JSON.parse(body); }
  catch (_) { throw new Error('ccMixter returned invalid JSON'); }
  if (!Array.isArray(payload)) throw new Error('ccMixter returned an invalid result list');
  return payload;
}

function queryResults(records) {
  const seen = new Set();
  const entries = [];
  for (const record of records) {
    const entry = makeEntry(record);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    cacheEntry(entry);
    entries.push(entry);
  }
  return entries;
}

function searchTerm(query) {
  return sanitize(query, MAX_QUERY_LENGTH);
}

function searchQuery(term, limit) {
  return fetchRecords({
    search: term,
    search_type: 'any',
    lic: 'by',
    reqtags: 'audio',
    limit: String(limit),
  });
}

function toModuleTrack(entry) {
  const track = {id: entry.id, title: entry.title, artists: [entry.artist, entry.featured].filter(Boolean)};
  if (entry.duration) track.duration = entry.duration;
  return track;
}

async function searchTracks(query, limit) {
  const term = searchTerm(query);
  if (!term) return [];
  const requested = Math.max(1, Math.min(Number(limit) || 10, 10));
  const fetchLimit = Math.max(requested, Math.min(SEARCH_LIMIT_MAX, requested * 3));
  const entries = queryResults(await searchQuery(term, fetchLimit));
  return entries.slice(0, requested).map(toModuleTrack);
}

async function entryById(trackId) {
  const id = numericId(trackId);
  if (!id) throw new Error('Invalid ccMixter upload ID');
  const cached = cachedEntry(id);
  if (cached) return cached;
  const records = await fetchRecords({ids: id, limit: '1'});
  const record = records.find(item => numericId(item?.upload_id) === id);
  const entry = makeEntry(record);
  if (!entry) throw new Error('ccMixter item is not a verified, downloadable CC BY audio file');
  cacheEntry(entry);
  return entry;
}

function rightsAttribution(entry) {
  return {
    workTitle: entry.title,
    creators: [entry.artist, entry.featured].filter(Boolean),
    sourceName: 'ccMixter',
    sourceUrl: entry.pageUrl,
    licenseName: entry.license.name,
    licenseUrl: entry.license.url,
    notice: 'Uploader-applied license shown by ccMixter; uploader rights are not independently verified by this module.',
  };
}

async function getTrackStreamUrl(trackId, quality, context) {
  const entry = await entryById(trackId);
  const song = context && typeof context === 'object' ? context.song : null;
  const matchedSong = song && typeof song === 'object' && matchesSong(song, entry) ? song : null;
  if (matchedSong) cacheSelectedSong(matchedSong, entry);
  return {
    streamUrl: entry.file.url,
    mimeType: entry.file.mimeType,
    codecs: entry.file.codecs,
    bitrate: entry.file.bitrate,
    sampleRate: entry.file.sampleRate,
    contentLength: entry.file.contentLength,
    expiresInSeconds: 86400,
    variant: 'cc-by-' + entry.license.version + '-' + entry.file.extension,
    provider: 'ccMixter',
    track: {sourceId: entry.id},
    // Additive stream-resolution hint for hosts that persist attribution with a
    // completed download. Older hosts ignore unknown fields; their download
    // binding still will not retain this snapshot.
    ...(matchedSong ? {rightsAttribution: rightsAttribution(entry)} : {}),
  };
}

function normalized(value) {
  return text(value, 512).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function requestedArtists(song) {
  const raw = Array.isArray(song?.artists) ? song.artists : [song?.artist];
  return raw.map(value => text(typeof value === 'object' ? value?.name : value, 256)).filter(Boolean);
}

function selectedSongKey(song) {
  const id = text(song?.id, 256);
  const title = normalized(song?.title);
  const artists = requestedArtists(song).map(normalized).filter(Boolean);
  if (!id || !title || !artists.length) return '';
  const durationValue = Number(song?.duration ?? song?.durationSeconds ?? song?.durationMs / 1000);
  const duration = Number.isFinite(durationValue) && durationValue > 0 ? durationValue : null;
  return JSON.stringify([id, title, artists, duration]);
}

function matchesSong(song, entry) {
  const title = normalized(song?.title);
  const artists = requestedArtists(song).map(normalized).filter(Boolean);
  if (!title || normalized(entry.title) !== title || !artists.length) return false;
  if (!artists.includes(normalized(entry.artist))) return false;
  if (entry.featured && artists.length > 1 && !artists.includes(normalized(entry.featured))) return false;
  const duration = Number(song?.duration ?? song?.durationSeconds ?? song?.durationMs / 1000);
  if (Number.isFinite(duration) && duration > 0 && entry.duration && Math.abs(duration - entry.duration) > 5) return false;
  return true;
}

function attributionDetails(entry) {
  // Mirror ccMixter's own requested credit format: work + artist, track page,
  // then the exact license and license link. The page may contain fuller credits.
  const creditedArtists = [entry.artist, entry.featured].filter(Boolean);
  const featuring = entry.featured ? ' featuring ' + entry.featured : '';
  const attribution = 'Music "' + entry.title + '" by ' + entry.artist + featuring + '.';
  const source = 'Available at ccMixter.org: ' + entry.pageUrl + '.';
  const license = 'Under ' + entry.license.name + ' license: ' + entry.license.url + '.';
  const caveat = 'This is the uploader-applied license shown by ccMixter; the uploader’s rights are not independently verified by this module.';
  return {
    title: entry.title,
    artists: creditedArtists,
    description: [attribution, source, license, caveat].join(' '),
    url: entry.pageUrl,
  };
}

async function getTrackMetadata(song) {
  if (!song || typeof song !== 'object' || !text(song.title, 512) || !requestedArtists(song).length) return null;
  // VoidTune calls metadata providers for the currently playing song regardless
  // of which provider supplied its audio. Only expose ccMixter rights details
  // after this provider resolved the same host song to a specific ccMixter item.
  const entry = cachedSelectedSong(song);
  if (!entry || !matchesSong(song, entry)) return null;
  return attributionDetails(entry);
}

async function onPlaybackError(failure, context) {
  const song = context && typeof context === 'object' ? context.song : null;
  const key = selectedSongKey(song);
  if (key) selectedCache.delete(key);
  return null;
}

module.exports = {searchTracks, getTrackStreamUrl, getTrackMetadata, onPlaybackError};
