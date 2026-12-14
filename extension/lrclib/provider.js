// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

/**
 * LRCLIB Provider for VoidTune / ArchiveTune
 * Fetches millisecond-synced (.lrc), word-timed (enhanced LRC "syllable") and
 * plain text lyrics from https://lrclib.net
 * No API key or account required.
 *
 * 1.1.1: sanitize() now replaces lone UTF-16 surrogates with U+FFFD and folds
 * control characters before building query parameters. QuickJS
 * encodeURIComponent and the host URL parser throw "URIError: expecting
 * surrogate pair" for unpaired surrogates, which escaped the provider as a
 * failed call instead of a clean null. No behavior change for well-formed text.
 *
 * 1.1.0 changes (why below):
 * - LRCLIB now returns a `lyricsfile` (YAML v1.0) and `hasWordSync` flag. Word
 *   timings only exist inside that YAML, so this provider converts
 *   lines[].words[] into host-compatible enhanced LRC (<mm:ss.xx> tags) and
 *   advertises it as format "syllable" (host validates !ttml + line-synced LRC
 *   + at least one word-timed span). Host accepts up to 8 lyric entries per
 *   provider and stores several from one module; priority display takes the
 *   FIRST entry, so results are ordered syllable -> lrc -> plain.
 * - When legacy syncedLyrics/plainLyrics are empty but a Lyricsfile exists,
 *   LRC and plain text are derived from the Lyricsfile (mirrors LRCLIB server
 *   read fallback), so no lyrics are lost for Lyricsfile-only rows.
 * - All emitted entries are validated with the same rules as
 *   App LyricsUtils / ModuleLyricsProvider, and every text is checked against
 *   the 1 MiB host limit before returning, because ONE invalid entry would
 *   fail the whole provider response at host validation.
 * - HTTP 429/503 (LRCLIB overload answers 503 with Retry-After: 1) is retried
 *   once only when Retry-After is small (<= 2 s) to stay inside the 8 s host
 *   lyrics timeout.
 */

const API_BASE = 'https://lrclib.net/api';
const USER_AGENT = 'VoidTune-LRCLib/1.1.1 (https://github.com/mjurran-zaba/VoidModules)';
const LYRICS_LIMIT_BYTES = 1024 * 1024;
const AUTHOR_LIMIT = 256;
const MAX_WORD_TIMINGS = 50000;
const MAX_RETRY_AFTER_SECONDS = 2;
const DEFAULT_RETRY_DELAY_MS = 500;

const CLEAN_PATTERNS = [
  /\s*[\(\[](?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyric\s*video|audio|visualizer)[\)\]]/gi,
  /\s*-\s*(?:official\s*(?:video|audio)|lyric\s*video|audio)\s*$/gi,
];

// Host LyricsUtils.LINE_REGEX and ENHANCED_LRC_WORD_TIME_REGEX equivalents.
const LRC_LINE_RE = /^((?:\[\d{1,3}:\d{2}(?:[.:]\d{2,3})?\])+)(.*)$/;
const ENHANCED_TAG_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?>/g;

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
  for (const pattern of CLEAN_PATTERNS) {
    cleaned = cleaned.replace(pattern, '').trim();
  }
  return cleaned || sanitize(title);
}

function delay(millis) {
  return new Promise(resolve => {
    if (typeof setTimeout !== 'function') { resolve(); return; }
    try { setTimeout(resolve, millis); } catch (_) { resolve(); }
  });
}

function retryAfterSeconds(response) {
  const headers = response && response.headers;
  if (!headers || typeof headers.get !== 'function') return null;
  const raw = headers.get('retry-after') ?? headers.get('Retry-After');
  if (raw === null || raw === undefined) return null;
  const value = Number(String(raw).trim());
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function request(endpoint, params, retried = false) {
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

    // LRCLIB overload answers 503 (and gateways may answer 429) with
    // Retry-After. Retry at most once and only for short waits, because the
    // host gives the whole lyrics lookup 8 seconds.
    if ((response.status === 429 || response.status === 503) && !retried) {
      const hint = retryAfterSeconds(response);
      if (hint !== null && hint > MAX_RETRY_AFTER_SECONDS) return null;
      await delay(hint === null ? DEFAULT_RETRY_DELAY_MS : hint * 1000);
      return request(endpoint, params, true);
    }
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

// Mirrors host LyricsUtils.hasEnhancedLrcWordTimings for non-QRC/non-TTML text.
function hasEnhancedWordTimings(text) {
  return text.split(/\r?\n/).some(line => {
    const match = LRC_LINE_RE.exec(line.trim());
    if (!match) return false;
    const content = match[2];
    const tags = [];
    ENHANCED_TAG_RE.lastIndex = 0;
    let tag;
    while ((tag = ENHANCED_TAG_RE.exec(content)) !== null) tags.push(tag);
    for (let index = 0; index < tags.length; index++) {
      const start = tags[index].index + tags[index][0].length;
      const end = index + 1 < tags.length ? tags[index + 1].index : content.length;
      if (start < end && content.slice(start, end).length > 0) return true;
    }
    return false;
  });
}

// UTF-8 byte length without TextEncoder/Buffer so it works in QuickJS and
// Node vm contexts. Host rejects lyric text above 1 MiB per entry.
function utf8Length(text) {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xD800 && code <= 0xDBFF) { bytes += 4; index++; }
    else bytes += 3;
  }
  return bytes;
}

// --- Lyricsfile v1.0 (YAML) handling -------------------------------------
// LRCLIB serves the raw stored YAML. Host has no YAML lyrics format, and word
// timings exist nowhere else, so we parse the small fixed schema LRCLIB emits
// (version/metadata/lines/plain; lines with text/start_ms/end_ms/words) with a
// dependency-free reader. Unknown keys are ignored; malformed entries degrade
// to line-only or plain text instead of throwing.

function parseScalar(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch (_) { return value.slice(1, -1); }
  }
  return value;
}

function parseInteger(raw) {
  const value = Number(parseScalar(raw));
  return Number.isFinite(value) ? value : undefined;
}

function leadingSpaces(row) {
  const match = /^ */.exec(row);
  return match ? match[0].length : 0;
}

function parseLyricsfile(text) {
  const rows = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let instrumental = false;
  let plain = null;
  const lines = [];
  let section = null;
  let currentLine = null;
  let currentWord = null;
  let lineDashIndent = null;
  let wordsKeyIndent = null;
  let wordDashIndent = null;

  const apply = (target, rowText) => {
    if (!target) return;
    const match = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*))?$/.exec(String(rowText).trim());
    if (!match) return;
    const key = match[1];
    const value = (match[2] ?? '').trim();
    if (key === 'text') target.text = parseScalar(value);
    else if (key === 'start_ms' || key === 'end_ms') target[key] = parseInteger(value);
  };

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const indent = leadingSpaces(row);
    const trimmed = row.trim();
    if (indent === 0 && !/^-(\s|$)/.test(row)) {
      const top = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s*(.*))?$/.exec(row);
      if (top) {
        const key = top[1];
        const rest = (top[2] ?? '').trim();
        if (key === 'metadata') {
          section = 'metadata'; currentLine = null; currentWord = null;
          lineDashIndent = null; wordsKeyIndent = null; wordDashIndent = null; continue;
        }
        if (key === 'lines') {
          section = 'lines'; currentLine = null; currentWord = null;
          lineDashIndent = null; wordsKeyIndent = null; wordDashIndent = null; continue;
        }
        if (key === 'plain') {
          section = 'plain';
          const marker = rest.split(/\s+/)[0];
          if (['|', '|-', '|+', '>', '>-', '>+'].includes(marker)) {
            const folded = marker.startsWith('>');
            const parts = [];
            let blockIndent = null;
            let cursor = index + 1;
            for (; cursor < rows.length; cursor++) {
              const inner = rows[cursor];
              if (!inner.trim()) { parts.push(''); continue; }
              const innerIndent = leadingSpaces(inner);
              if (innerIndent === 0) break;
              if (blockIndent === null) blockIndent = innerIndent;
              parts.push(inner.slice(Math.min(innerIndent, blockIndent)));
            }
            index = cursor - 1;
            while (parts.length && parts[parts.length - 1] === '') parts.pop();
            plain = folded ? parts.join('\n').replace(/([^\n])\n(?!\n)/g, '$1 ') : parts.join('\n');
          } else {
            plain = parseScalar(rest);
          }
          continue;
        }
        if (key === 'version') { section = null; continue; }
      }
    }
    if (section === 'metadata') {
      const match = /^instrumental:\s*(.+)$/.exec(trimmed);
      if (match) instrumental = parseScalar(match[1]).toLowerCase() === 'true';
      continue;
    }
    if (section !== 'lines') continue;
    const dash = /^( *)-(?:\s+(.*)|\s*)$/.exec(row);
    if (dash) {
      const dashIndent = dash[1].length;
      const rest = (dash[2] ?? '').trim();
      if (lineDashIndent === null) lineDashIndent = dashIndent;
      // Word items may sit deeper than line items (indented YAML style) or at
      // the same indent as the `words:` key that serde_yaml emits (sequence
      // style). Anything at or above the line item's own indent starts a line.
      const isWordItem = currentLine !== null && wordsKeyIndent !== null &&
        dashIndent >= wordsKeyIndent && dashIndent > lineDashIndent;
      if (isWordItem) {
        wordDashIndent = wordDashIndent === null ? dashIndent : Math.min(wordDashIndent, dashIndent);
        currentWord = { text: undefined, start_ms: undefined, end_ms: undefined };
        currentLine.words.push(currentWord);
        if (rest) apply(currentWord, rest);
      } else if (dashIndent <= lineDashIndent) {
        currentLine = { text: undefined, start_ms: undefined, end_ms: undefined, words: [] };
        currentWord = null;
        wordsKeyIndent = null;
        wordDashIndent = null;
        lines.push(currentLine);
        if (rest) apply(currentLine, rest);
      } else if (currentLine) {
        currentWord = { text: undefined, start_ms: undefined, end_ms: undefined };
        wordDashIndent = wordDashIndent === null ? dashIndent : Math.min(wordDashIndent, dashIndent);
        currentLine.words.push(currentWord);
        if (rest) apply(currentWord, rest);
      }
      continue;
    }
    if (!currentLine) continue;
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_]*):/.exec(trimmed);
    if (!keyMatch) continue;
    if (keyMatch[1] === 'words') {
      const after = trimmed.slice(keyMatch[1].length + 1).trim();
      if (after === '[]') currentLine.words = [];
      wordsKeyIndent = indent;
      currentWord = null;
      wordDashIndent = null;
      continue;
    }
    if (currentWord && wordDashIndent !== null && indent > wordDashIndent) {
      apply(currentWord, row);
    } else {
      apply(currentLine, row);
    }
  }
  return { instrumental, plain, lines };
}

function lineWordText(line) {
  if (!line || !Array.isArray(line.words)) return '';
  return line.words.map(word => (word && typeof word.text === 'string' ? word.text : '')).join('');
}

// Mirrors LRCLIB core line_text(): non-empty words win, else line.text.
function lineDisplayText(line) {
  if (!line) return '';
  const joined = lineWordText(line);
  if (joined) return joined;
  return typeof line.text === 'string' ? line.text : '';
}

function sortedTimedLines(lines) {
  return lines
    .map((line, index) => ({ line, index }))
    .filter(entry => entry.line && Number.isFinite(Number(entry.line.start_ms)) && Number(entry.line.start_ms) >= 0)
    .sort((a, b) => (Number(a.line.start_ms) - Number(b.line.start_ms)) || (a.index - b.index))
    .map(entry => entry.line);
}

// Host LRC timestamp: minutes 1-3 digits, seconds 00-59, 2-digit centiseconds.
function lrcTimestamp(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return null;
  const total = Math.round(value);
  const minutes = Math.floor(total / 60000);
  if (minutes > 999) return null;
  const seconds = Math.floor((total % 60000) / 1000);
  const centis = Math.floor((total % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function singleLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function buildLineLrc(lines) {
  const out = [];
  for (const line of sortedTimedLines(lines)) {
    const stamp = lrcTimestamp(line.start_ms);
    if (!stamp) continue;
    const text = singleLine(lineDisplayText(line));
    if (!text) continue;
    out.push(`[${stamp}]${text}`);
  }
  if (!out.length) return null;
  const text = out.join('\n');
  return hasLrc(text) ? text : null;
}

function buildEnhancedLrc(lines) {
  const sorted = sortedTimedLines(lines);
  const totalWords = sorted.reduce((count, line) => count + (Array.isArray(line.words) ? line.words.length : 0), 0);
  if (totalWords > MAX_WORD_TIMINGS) return null;
  const out = [];
  let wordLines = 0;
  for (const line of sorted) {
    const stamp = lrcTimestamp(line.start_ms);
    if (!stamp) continue;
    let content = null;
    const rawWords = Array.isArray(line.words)
      ? line.words.filter(word => word && typeof word.text === 'string')
      : [];
    if (rawWords.length && typeof line.text === 'string' && rawWords.map(word => word.text).join('') === line.text) {
      const prepared = rawWords.map((word, index) => ({
        text: word.text,
        ms: Number.isFinite(Number(word.start_ms)) && Number(word.start_ms) >= 0 ? Math.round(Number(word.start_ms)) : null,
        index,
      })).sort((a, b) => (a.ms ?? 0) - (b.ms ?? 0) || a.index - b.index);
      const usable = prepared.every(word => word.ms !== null && !/[<>\r\n]/.test(word.text));
      if (usable) {
        const parts = [];
        let valid = true;
        for (const word of prepared) {
          if (!word.text) continue;
          const wordStamp = lrcTimestamp(word.ms);
          if (!wordStamp) { valid = false; break; }
          parts.push(`<${wordStamp}>${word.text}`);
        }
        if (valid && parts.length) { content = parts.join(''); wordLines++; }
      }
    }
    if (content === null) {
      content = singleLine(lineDisplayText(line));
      if (!content) continue;
    }
    out.push(`[${stamp}]${content}`);
  }
  if (!wordLines || !out.length) return null;
  const text = out.join('\n');
  return hasLrc(text) && hasEnhancedWordTimings(text) ? text : null;
}

function derivedPlain(lines) {
  const texts = [];
  for (const line of lines) {
    const text = lineDisplayText(line);
    if (typeof text === 'string' && text.trim()) texts.push(text);
  }
  return texts.join('\n');
}

function authorOf(item) {
  return sanitize(item?.artistName).slice(0, AUTHOR_LIMIT) || 'LRCLIB';
}

function sourceUrlOf(item) {
  return item?.id ? `https://lrclib.net/api/get/${item.id}` : 'https://lrclib.net';
}

// Legacy single-result conversion kept for reference/compatibility; the
// provider now returns an ordered array from toLyricsResults().
function toLyricsResult(item) {
  if (!item || item.instrumental) return null;

  const synced = typeof item.syncedLyrics === 'string' ? item.syncedLyrics.trim() : '';
  const plain = typeof item.plainLyrics === 'string' ? item.plainLyrics.trim() : '';

  if (synced && hasLrc(synced) && !synced.startsWith('<')) {
    return {
      format: 'lrc',
      lyrics: synced,
      author: authorOf(item),
      sourceUrl: sourceUrlOf(item),
    };
  }

  if (plain && !plain.startsWith('<') && !hasLrc(plain)) {
    return {
      format: 'plain',
      lyrics: plain,
      author: authorOf(item),
      sourceUrl: sourceUrlOf(item),
    };
  }

  return null;
}

/**
 * Builds the ordered host lyric entries for one LRCLIB item:
 * syllable (enhanced LRC from Lyricsfile words) -> lrc -> plain.
 * Every entry is pre-validated against host rules and the 1 MiB text limit,
 * because a single invalid entry would fail the whole provider call.
 */
function toLyricsResults(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item) || item.instrumental) return null;
  let lyricsfile = null;
  if (typeof item.lyricsfile === 'string' && item.lyricsfile.trim()) {
    const needsParse = item.hasWordSync === true || /\bwords:/.test(item.lyricsfile) ||
      !item.syncedLyrics || !item.plainLyrics;
    if (needsParse) {
      try { lyricsfile = parseLyricsfile(item.lyricsfile); } catch (_) { lyricsfile = null; }
    }
  }
  if (lyricsfile && lyricsfile.instrumental) return null;

  const results = [];
  const seen = new Set();
  const push = (format, text) => {
    if (typeof text !== 'string') return;
    const value = text.trim();
    if (!value || seen.has(value) || utf8Length(value) > LYRICS_LIMIT_BYTES) return;
    seen.add(value);
    results.push({
      format,
      lyrics: value,
      author: authorOf(item),
      sourceUrl: sourceUrlOf(item),
    });
  };

  const fileLines = lyricsfile && Array.isArray(lyricsfile.lines) ? lyricsfile.lines : [];

  if (fileLines.length) {
    const enhanced = buildEnhancedLrc(fileLines);
    if (enhanced) push('syllable', enhanced);
  }

  const synced = typeof item.syncedLyrics === 'string' ? item.syncedLyrics.trim() : '';
  if (synced && !synced.startsWith('<') && hasLrc(synced)) {
    push('lrc', synced);
  } else if (fileLines.length) {
    const derived = buildLineLrc(fileLines);
    if (derived) push('lrc', derived);
  }

  const plain = typeof item.plainLyrics === 'string' ? item.plainLyrics.trim() : '';
  let plainText = plain;
  if (!plainText && lyricsfile) {
    const block = typeof lyricsfile.plain === 'string' ? lyricsfile.plain.trim() : '';
    plainText = block || derivedPlain(fileLines);
  }
  if (plainText && !plainText.startsWith('<') && !hasLrc(plainText)) {
    push('plain', plainText);
  }

  // No separate legacy fallback: the branches above already cover every case
  // toLyricsResult() handled, while push() also enforces the 1 MiB host limit.
  return results.length ? results : null;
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
  const results = toLyricsResults(item);
  if (!results) return -1;
  if (normalized(item.trackName) !== normalized(title)) return -1;
  if (artist && normalized(item.artistName) !== normalized(artist)) return -1;
  let delta = 0;
  if (duration !== null) {
    if (typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration <= 0) return -1;
    delta = Math.abs(item.duration - duration);
    if (delta > 5) return -1;
  }
  const formats = new Set(results.map(entry => entry.format));
  // Word-synced syllables rank above line-synced LRC, which ranks above plain.
  const syncedScore = formats.has('syllable') ? 15 : formats.has('lrc') ? 10 : 0;
  return syncedScore + 5 - delta;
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
  if (candidateScore(direct, title, artist, duration) >= 0) return toLyricsResults(direct);
  const cleaned = cleanTitle(title);
  if (cleaned !== title) {
    const alternate = await request('/get', { ...params, track_name: cleaned });
    if (candidateScore(alternate, title, artist, duration) >= 0) return toLyricsResults(alternate);
  }
  const results = await request('/search', { track_name: cleaned, artist_name: artist || undefined });
  if (!Array.isArray(results)) return null;
  let best = null;
  let score = -1;
  for (const item of results) {
    const current = candidateScore(item, title, artist, duration);
    if (current > score) { best = item; score = current; }
  }
  return best ? toLyricsResults(best) : null;
}

module.exports = { getLyrics };
