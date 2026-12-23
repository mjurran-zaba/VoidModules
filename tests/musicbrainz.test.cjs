const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('extension/musicbrainz/provider.js', 'utf8');
const RECORDING_ID = '11111111-1111-4111-8111-111111111111';
const RELEASE_ID = '22222222-2222-4222-8222-222222222222';
const RELEASE_GROUP_ID = '33333333-3333-4333-8333-333333333333';
const USER_AGENT = 'VoidTune-MusicBrainz/0.1.0 (https://github.com/mjurran-zaba/VoidModules)';
const song = {title: 'Song', artists: ['Artist'], duration: 180};
const plain = value => value == null ? value : JSON.parse(JSON.stringify(value));

function credit(name, artistId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
  return [{name, joinphrase: '', artist: {id: artistId, name}}];
}

function release(overrides = {}) {
  return {
    id: RELEASE_ID,
    title: 'Album',
    date: '2024-08-16',
    status: 'Official',
    barcode: '0601234567890',
    'artist-credit': credit('Album Artist'),
    'release-group': {id: RELEASE_GROUP_ID, title: 'Album'},
    ...overrides,
  };
}

function recording(overrides = {}) {
  return {
    id: RECORDING_ID,
    title: 'Song',
    length: 180000,
    'artist-credit': credit('Artist'),
    'artist-credit-phrase': 'Artist',
    'first-release-date': '2024-08-16',
    aliases: [],
    genres: [{name: 'Pop'}],
    isrcs: ['USUM72409273'],
    releases: [release()],
    ...overrides,
  };
}

function searchRow(overrides = {}) {
  return {
    id: RECORDING_ID,
    title: 'Song',
    length: 180000,
    score: 100,
    'artist-credit': credit('Artist'),
    ...overrides,
  };
}

function load(options = {}) {
  const calls = [];
  const delays = [];
  const timerMap = new Map();
  let nextTimerId = 0;
  let clock = 1000;
  const searchRows = options.searchRows === undefined ? [searchRow()] : options.searchRows;
  const detail = options.detail === undefined ? recording() : options.detail;

  const context = {
    module: {exports: {}},
    AbortController,
    Date: {now: () => clock},
    setTimeout(callback, milliseconds, ...args) {
      const id = ++nextTimerId;
      const value = Number(milliseconds) || 0;
      timerMap.set(id, {callback, args, value});
      if (value < 12000) {
        delays.push(value);
        clock += value;
        queueMicrotask(() => {
          const timer = timerMap.get(id);
          if (!timer) return;
          timerMap.delete(id);
          timer.callback(...timer.args);
        });
      } else if (options.fireTimeouts) {
        queueMicrotask(() => {
          const timer = timerMap.get(id);
          if (!timer) return;
          timerMap.delete(id);
          timer.callback(...timer.args);
        });
      }
      return id;
    },
    clearTimeout(id) { timerMap.delete(id); },
    fetch: async (url, init = {}) => {
      calls.push({url: String(url), options: init});
      if (options.hangSearch && String(url).includes('/recording/?')) {
        return await new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      if (options.throwNetworkError) throw new Error('synthetic network failure');

      const isSearch = String(url).startsWith('https://musicbrainz.org/ws/2/recording/?');
      const isLookup = String(url).startsWith(`https://musicbrainz.org/ws/2/recording/${RECORDING_ID}?`);
      if (!isSearch && !isLookup) return response({}, 404);
      if (isSearch && options.searchStatus !== undefined) return response('', options.searchStatus);
      if (isLookup && options.lookupStatus !== undefined) return response('', options.lookupStatus);
      if (isSearch && options.malformedSearch) return response('not json');
      if (isLookup && options.malformedLookup) return response('not json');
      if (isSearch && options.oversizedSearch) return response('x'.repeat(1024 * 1024 + 1));
      if (isLookup && options.oversizedContentLength) return response(JSON.stringify(detail), 200, {'content-length': String(1024 * 1024 + 1)});
      return response(JSON.stringify(isSearch ? {recordings: searchRows} : detail));
    },
  };

  function response(body, status = 200, headers = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {get: name => headers[String(name).toLowerCase()] ?? null},
      text: async () => text,
    };
  }

  vm.runInNewContext(source, context);
  return {api: context.module.exports, calls, delays, timerMap};
}

test('enriches only verified MusicBrainz fields and uses the WS/2 endpoints', async () => {
  const provider = load();
  const result = await provider.api.getTrackMetadata({...song, album: 'Album'});

  assert.deepEqual(plain(result), {
    title: 'Song',
    artists: ['Artist'],
    album: 'Album',
    albumArtist: 'Album Artist',
    releaseDate: '2024-08-16',
    genres: ['Pop'],
    isrc: 'USUM72409273',
    upc: '0601234567890',
    url: `https://musicbrainz.org/recording/${RECORDING_ID}`,
  });
  assert.equal(provider.calls.length, 2, 'one recording search followed by one MBID lookup');
  assert.equal(provider.calls[0].url.startsWith('https://musicbrainz.org/ws/2/recording/?'), true);
  assert.equal(provider.calls[1].url.startsWith(`https://musicbrainz.org/ws/2/recording/${RECORDING_ID}?`), true);

  const search = new URL(provider.calls[0].url);
  assert.equal(search.searchParams.get('fmt'), 'json');
  assert.equal(search.searchParams.get('limit'), '25');
  assert.equal(search.searchParams.get('query'), 'recording:"Song" AND artist:"Artist"');
  const lookup = new URL(provider.calls[1].url);
  const includes = lookup.searchParams.get('inc').split(' ');
  for (const expected of ['aliases', 'artist-credits', 'genres', 'isrcs', 'releases', 'release-groups']) {
    assert.ok(includes.includes(expected), `lookup includes ${expected}`);
  }
  for (const call of provider.calls) {
    assert.equal(call.options.headers.Accept, 'application/json');
    assert.equal(call.options.headers['User-Agent'], USER_AGENT);
    assert.equal(call.options.headers.Cookie, undefined, 'no account cookie or credential is sent');
    assert.ok(call.options.signal, 'requests use a timeout-capable abort signal');
  }
  assert.ok(provider.delays.some(value => value >= 1100), 'search and lookup are separated by the public-service pacing interval');
});

test('escapes Lucene query syntax inside quoted title and artist values', async () => {
  const provider = load({searchRows: []});
  await provider.api.getTrackMetadata({title: 'Song" OR artist:*', artists: ['A && B || C'], duration: 0});
  const query = new URL(provider.calls[0].url).searchParams.get('query');
  assert.equal(query, 'recording:"Song\\" OR artist\\:\\*" AND artist:"A \\&& B \\|| C"');
});

test('returns null for missing input, artist mismatch, title mismatch, and wrong known duration', async () => {
  for (const input of [null, {}, {title: 'Song'}, {title: '   ', artists: ['Artist']}]) {
    const provider = load();
    assert.equal(await provider.api.getTrackMetadata(input), null);
    assert.equal(provider.calls.length, 0, 'invalid input is rejected before network access');
  }

  for (const [row, expectedCalls] of [
    [searchRow({title: 'Different Song'}), 2],
    [searchRow({'artist-credit': credit('Different Artist')}), 1],
    [searchRow({length: 185001}), 1],
  ]) {
    const provider = load({searchRows: [row]});
    assert.equal(await provider.api.getTrackMetadata(song), null);
    assert.equal(provider.calls.length, expectedCalls, 'failed identity is rejected without returning an enrichment');
  }
  assert.ok(await load({searchRows: [searchRow({length: 185000})]}).api.getTrackMetadata(song));
  assert.ok(await load({searchRows: [searchRow({length: 175000})]}).api.getTrackMetadata(song));
  assert.ok(await load({searchRows: [searchRow({length: null})]}).api.getTrackMetadata({...song, duration: 0}), 'unknown requested duration does not reject a missing API length');
  assert.equal(await load({searchRows: [searchRow({length: null})]}).api.getTrackMetadata(song), null, 'known duration requires a MusicBrainz length');
});

test('preserves live/remix recording identity but strips presentation-only suffixes', async () => {
  const live = load();
  assert.equal(await live.api.getTrackMetadata({...song, title: 'Song (Live)'}), null);
  assert.equal(live.calls.length, 2, 'detail lookup confirms that no exact live recording or alias exists');

  const official = load();
  assert.ok(await official.api.getTrackMetadata({...song, title: 'Song (Official Video)'}));
  const audio = load();
  assert.ok(await audio.api.getTrackMetadata({...song, title: 'Song - Official Audio'}));
});

test('requires an exact detail title or exact lookup alias; search score alone is insufficient', async () => {
  const aliasMatch = load({
    searchRows: [searchRow({title: 'Alternate Title', score: 96})],
    detail: recording({title: 'Alternate Title', aliases: [{name: 'Song'}]}),
  });
  const aliasResult = await aliasMatch.api.getTrackMetadata(song);
  assert.ok(aliasResult);
  assert.equal(aliasResult.title, 'Alternate Title');

  const highScoreButNoAlias = load({
    searchRows: [searchRow({title: 'Alternate Title', score: 96})],
    detail: recording({title: 'Alternate Title', aliases: []}),
  });
  assert.equal(await highScoreButNoAlias.api.getTrackMetadata(song), null);

  const lowScoreAlias = load({
    searchRows: [searchRow({title: 'Alternate Title', score: 84})],
    detail: recording({title: 'Alternate Title', aliases: [{name: 'Song'}]}),
  });
  assert.equal(await lowScoreAlias.api.getTrackMetadata(song), null);
  assert.equal(lowScoreAlias.calls.length, 1);
});

test('rejects ambiguous equally ranked recording search results', async () => {
  const provider = load({searchRows: [
    searchRow(),
    searchRow({id: '44444444-4444-4444-8444-444444444444'}),
  ]});
  assert.equal(await provider.api.getTrackMetadata(song), null);
  assert.equal(provider.calls.length, 1, 'ambiguous recording is not followed by a guessed lookup');
});

test('uses only a release that matches the requested album; otherwise keeps safe enrichment only', async () => {
  const exactEdition = load({detail: recording({releases: [
    release({title: 'Album (Deluxe)', date: '2025-01-02', barcode: '12345678'}),
    release({id: '55555555-5555-4555-8555-555555555555', title: 'Album', date: '2024-08-16'}),
  ]})});
  const exactResult = await exactEdition.api.getTrackMetadata({...song, album: 'Album'});
  assert.equal(exactResult.album, 'Album');
  assert.equal(exactResult.upc, '0601234567890');

  const groupTitleOnly = load({detail: recording({releases: [release({
    title: 'Album (Deluxe)', date: '2025-12-01',
  })]})});
  const groupResult = await groupTitleOnly.api.getTrackMetadata({...song, album: 'Album'});
  assert.equal(groupResult.album, 'Album');
  assert.equal(groupResult.albumArtist, undefined);
  assert.equal(groupResult.upc, undefined, 'group title cannot identify an edition barcode');
  assert.equal(groupResult.releaseDate, '2024-08-16', 'edition date is not borrowed from a group-title match');

  const mismatch = load();
  assert.equal(await mismatch.api.getTrackMetadata({...song, album: 'Unrelated Album'}), null,
    'a known album that cannot be tied to this recording makes the match uncertain');
});

test('without a requested album, requires one known release-group MBID rather than same-looking titles', async () => {
  const sameGroup = load({detail: recording({releases: [
    release({title: 'Album (2010 Remaster)'}),
    release({id: '55555555-5555-4555-8555-555555555555', title: 'Album (Expanded Edition)'}),
  ]})});
  const sameGroupResult = await sameGroup.api.getTrackMetadata(song);
  assert.equal(sameGroupResult.album, 'Album');
  assert.equal(sameGroupResult.albumArtist, undefined, 'an arbitrary edition does not define the group-level album artist');
  assert.equal(sameGroupResult.upc, undefined, 'edition UPC is omitted when no exact release was requested');

  const ambiguousGroups = load({detail: recording({releases: [
    release({'release-group': {id: RELEASE_GROUP_ID, title: 'Album'}}),
    release({id: '55555555-5555-4555-8555-555555555555', 'release-group': {
      id: '66666666-6666-4666-8666-666666666666', title: 'Album',
    }}),
  ]})});
  const ambiguousResult = await ambiguousGroups.api.getTrackMetadata(song);
  assert.equal(ambiguousResult.album, undefined);
  assert.equal(ambiguousResult.albumArtist, undefined);
  assert.equal(ambiguousResult.upc, undefined);

  const noGroupIds = load({detail: recording({releases: [
    release({'release-group': undefined}),
    release({id: '55555555-5555-4555-8555-555555555555', 'release-group': undefined}),
  ]})});
  assert.equal((await noGroupIds.api.getTrackMetadata(song)).album, undefined);
});

test('omits malformed or ambiguous identifiers, malformed dates, and invalid text', async () => {
  const detail = recording({
    isrcs: ['usum72409273', 'INVALID', 'USUM72409274'],
    releases: [release({barcode: '12-345', date: '2024-13-45'})],
    'first-release-date': '2024-13-45',
    genres: [{name: 'Pop'}, {name: 'Pop'}, {name: 'x'.repeat(513)}],
  });
  const provider = load({detail});
  const result = await provider.api.getTrackMetadata({...song, album: 'Album'});
  assert.equal(result.isrc, undefined, 'multiple valid ISRCs are ambiguous for the single-value host field');
  assert.equal(result.upc, undefined);
  assert.equal(result.releaseDate, undefined, 'malformed recording and release dates are ignored');
  assert.deepEqual(plain(result.genres), ['Pop']);
  assert.equal(result.url, `https://musicbrainz.org/recording/${RECORDING_ID}`);

  const invalidMbid = load({searchRows: [searchRow({id: 'not-a-mbid'})]});
  assert.equal(await invalidMbid.api.getTrackMetadata(song), null);
  assert.equal(invalidMbid.calls.length, 1);
});

test('does not return a low-value title/artist/URL-only result', async () => {
  const provider = load({detail: recording({
    'first-release-date': null,
    genres: [],
    isrcs: [],
    releases: [],
  })});
  assert.equal(await provider.api.getTrackMetadata(song), null);
  assert.equal(provider.calls.length, 2);
});

test('caches complete results and clean misses, coalesces in-flight duplicates, retries errors', async () => {
  const success = load();
  const [first, concurrent] = await Promise.all([
    success.api.getTrackMetadata(song),
    success.api.getTrackMetadata({...song}),
  ]);
  assert.deepEqual(plain(first), plain(concurrent));
  assert.equal(success.calls.length, 2, 'concurrent duplicate requests share one lookup');
  const beforeCache = success.calls.length;
  assert.deepEqual(plain(await success.api.getTrackMetadata(song)), plain(first));
  assert.equal(success.calls.length, beforeCache, 'complete result is cached');

  const miss = load({searchRows: []});
  assert.equal(await miss.api.getTrackMetadata(song), null);
  assert.equal(await miss.api.getTrackMetadata(song), null);
  assert.equal(miss.calls.length, 1, 'clean no-match is cached');

  const error = load({searchStatus: 503});
  assert.equal(await error.api.getTrackMetadata(song), null);
  assert.equal(await error.api.getTrackMetadata(song), null);
  assert.equal(error.calls.length, 2, 'upstream error is not cached as a clean miss');
});

test('handles HTTP failures, malformed JSON, oversized bodies, and request timeout safely', async () => {
  for (const options of [
    {searchStatus: 429},
    {lookupStatus: 503},
    {malformedSearch: true},
    {malformedLookup: true},
    {oversizedSearch: true},
    {oversizedContentLength: true},
    {throwNetworkError: true},
  ]) {
    const provider = load(options);
    assert.equal(await provider.api.getTrackMetadata(song), null);
  }

  const timedOut = load({hangSearch: true, fireTimeouts: true});
  assert.equal(await timedOut.api.getTrackMetadata(song), null);
  assert.equal(timedOut.calls.length, 1);
  assert.equal(timedOut.calls[0].options.signal.aborted, true);
});

test('does not issue network requests when timed/abortable fetch primitives are unavailable', async () => {
  const context = {
    module: {exports: {}},
    fetch: async () => { throw new Error('must not be reached'); },
  };
  vm.runInNewContext(source, context);
  assert.equal(await context.module.exports.getTrackMetadata(song), null);
});

test('sanitizes malformed input before constructing bounded search URLs', async () => {
  const surrogate = load();
  await surrogate.api.getTrackMetadata({title: 'Song\uD800', artists: ['Artist'], duration: 180});
  assert.ok(surrogate.calls[0].url.includes('%EF%BF%BD'));

  const control = load();
  await control.api.getTrackMetadata({title: 'So\u0000ng', artists: ['Artist'], duration: 180});
  assert.ok(!control.calls[0].url.includes('%00'));

  const longInput = load();
  await longInput.api.getTrackMetadata({title: 'T'.repeat(10000), artists: ['A'.repeat(10000)], duration: 0});
  const parsed = new URL(longInput.calls[0].url);
  assert.ok(parsed.searchParams.get('query').length < 600, 'query fields are independently bounded');
});
