// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

/**
 * LRCLIB Provider for VoidTune / ArchiveTune
 * Fetches millisecond-synced (.lrc) and plain text lyrics from https://lrclib.net
 * No API key or account required.
 */

const API_BASE = 'https://lrclib.net/api';
const USER_AGENT = 'VoidTune-LRCLib/1.0.1 (https://github.com/mjurran-zaba/VoidModules)';

const CLEAN_PATTERNS = [
  /\s*[\(\[](?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyric\s*video|audio|visualizer)[\)\]]/gi,
  /\s*-\s*(?:official\s*(?:video|audio)|lyric\s*video|audio)\s*$/gi,
];

function sanitize(text) {
  return String(text ?? '').trim();
}

function cleanTitle(title) {
  let cleaned = sanitize(title);
  for (const pattern of CLEAN_PATTERNS) {
    cleaned = cleaned.replace(pattern, '').trim();
  }
  return cleaned || sanitize(title);
}

async function request(endpoint, params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      query.append(key, String(value).trim());
    }
  }
  const url = `${API_BASE}${endpoint}?${query.toString()}`;
  try {
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': USER_AGENT,
      },
    });

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      return null;
    }

    const text = await response.text();
    if (!text || !text.trim()) return null;
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

// Follow the standard LRC subset accepted by host LyricsUtils.LINE_REGEX.
function hasLrc(text) {
  return text.split(/\r?\n/).some(line => /^(?:\[\d{1,3}:\d{2}(?:[.:]\d{2,3})?\]\s*)+.*$/.test(line.trim()));
}

function toLyricsResult(item) {
  if (!item || item.instrumental) return null;

  const synced = typeof item.syncedLyrics === 'string' ? item.syncedLyrics.trim() : '';
  const plain = typeof item.plainLyrics === 'string' ? item.plainLyrics.trim() : '';

  if (synced && hasLrc(synced) && !synced.startsWith('<')) {
    return {
      format: 'lrc',
      lyrics: synced,
      author: sanitize(item.artistName) || 'LRCLIB',
      sourceUrl: item.id ? `https://lrclib.net/api/get/${item.id}` : 'https://lrclib.net',
    };
  }

  if (plain && !plain.startsWith('<') && !hasLrc(plain)) {
    return {
      format: 'plain',
      lyrics: plain,
      author: sanitize(item.artistName) || 'LRCLIB',
      sourceUrl: item.id ? `https://lrclib.net/api/get/${item.id}` : 'https://lrclib.net',
    };
  }

  return null;
}

// Reliability fix: validate every response, including /get. Never recover from
// a duration mismatch by selecting an unrelated search result. Preserve recording
// qualifiers (live/acoustic/remix) rather than removing their identity.
function normalized(value) {
  return cleanTitle(value).normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function candidateScore(item, title, artist, duration) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return -1;
  if (!toLyricsResult(item)) return -1;
  if (normalized(item.trackName) !== normalized(title)) return -1;
  if (artist && normalized(item.artistName) !== normalized(artist)) return -1;
  let delta = 0;
  if (duration !== null) {
    if (typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration <= 0) return -1;
    delta = Math.abs(item.duration - duration);
    if (delta > 5) return -1;
  }
  return (typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim() ? 10 : 0) + 5 - delta;
}

async function getLyrics(song, context) {
  if (!song || typeof song.title !== 'string') return null;
  const title = sanitize(song.title);
  const artist = sanitize(Array.isArray(song.artists) && song.artists.length ? song.artists[0] : song.artist);
  const album = sanitize(song.album);
  const seconds = Number(song.duration);
  const duration = Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  if (!normalized(title)) return null;
  const params = { track_name: title, artist_name: artist || undefined };
  if (album) params.album_name = album;
  if (duration !== null) params.duration = Math.round(duration);
  const direct = await request('/get', params);
  if (candidateScore(direct, title, artist, duration) >= 0) return toLyricsResult(direct);
  const cleaned = cleanTitle(title);
  if (cleaned !== title) {
    const alternate = await request('/get', { ...params, track_name: cleaned });
    if (candidateScore(alternate, title, artist, duration) >= 0) return toLyricsResult(alternate);
  }
  const results = await request('/search', { track_name: cleaned, artist_name: artist || undefined });
  if (!Array.isArray(results)) return null;
  let best = null;
  let score = -1;
  for (const item of results) {
    const current = candidateScore(item, title, artist, duration);
    if (current > score) { best = item; score = current; }
  }
  return best ? toLyricsResult(best) : null;
}

module.exports = { getLyrics };
