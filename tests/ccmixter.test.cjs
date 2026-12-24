const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('extension/ccmixter/provider.js', 'utf8');
const plain = value => value == null ? value : JSON.parse(JSON.stringify(value));

function audioFile(overrides = {}) {
  return {
    file_upload: 670,
    file_name: 'stickymcbiscuit_-_I_Can_t_Hold_it_Down.mp3',
    file_nicname: 'mp3',
    file_format_info: {
      'media-type': 'audio',
      'format-name': 'audio-mp3-mp3',
      'default-ext': 'mp3',
      mime_type: 'audio/mpeg',
      sr: '44k',
      ch: 'stereo',
      ps: '2:16',
      br: '192kbps',
    },
    file_extra: {sha1: 'PMCCNY7XOL7IBJTO3N3LHYRRBJ4ED5SS'},
    file_is_remote: 0,
    download_url: 'https://ccmixter.org/content/stickymcbiscuit/stickymcbiscuit_-_I_Can_t_Hold_it_Down.mp3',
    file_rawsize: 3269770,
    ...overrides,
  };
}

function record(overrides = {}) {
  return {
    upload_id: 670,
    upload_name: "I Can't Hold it Down",
    user_name: 'stickymcbiscuit',
    user_real_name: 'Andy Sullivan',
    file_page_url: 'https://ccmixter.org/files/stickymcbiscuit/670',
    license_name: 'Attribution',
    license_url: 'http://creativecommons.org/licenses/by/2.5/',
    upload_tags: ',media,original,attribution,audio,mp3,44k,stereo,192kbps,ambient,',
    upload_extra: {usertags: 'ambient,electro,instrumental'},
    files: [audioFile()],
    ...overrides,
  };
}

function load(options = {}) {
  const calls = [];
  const searchRecords = options.searchRecords === undefined ? [record()] : options.searchRecords;
  const idRecords = options.idRecords === undefined ? searchRecords : options.idRecords;
  const context = {
    module: {exports: {}},
    URLSearchParams,
    fetch: async (url, init = {}) => {
      const parsed = new URL(String(url));
      calls.push({url: String(url), options: init, params: parsed.searchParams});
      if (options.networkError) throw new Error('synthetic network failure');
      if (options.status !== undefined && (options.status < 200 || options.status >= 300)) {
        return {ok: false, status: options.status, text: async () => 'upstream error'};
      }
      const payload = parsed.searchParams.has('ids') ? idRecords : searchRecords;
      const body = options.rawBody !== undefined ? options.rawBody : JSON.stringify(payload);
      return {ok: true, status: 200, text: async () => body};
    },
  };
  vm.runInNewContext(source, context);
  return {api: context.module.exports, calls};
}

test('search uses the Query API license/audio filters and maps full MP3 metadata', async () => {
  const provider = load();
  const tracks = await provider.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);

  assert.deepEqual(plain(tracks), [{
    id: '670',
    title: "I Can't Hold it Down",
    artists: ['Andy Sullivan'],
    duration: 136,
  }]);
  assert.equal(provider.calls.length, 1);
  const call = provider.calls[0];
  assert.equal(call.params.get('f'), 'json');
  assert.equal(call.params.get('dataview'), 'default');
  assert.equal(call.params.get('search'), "I Can't Hold it Down Andy Sullivan");
  assert.equal(call.params.get('search_type'), 'any');
  assert.equal(call.params.get('lic'), 'by');
  assert.equal(call.params.get('reqtags'), 'audio');
  assert.equal(call.params.get('limit'), '3', 'search over-fetches to allow local eligibility filtering');
  assert.equal(call.options.headers.Accept, 'application/json');
  assert.equal(call.options.headers['User-Agent'], 'VoidModules-ccMixter/0.1.1 (https://github.com/mjurran-zaba/VoidModules)');
  assert.equal(call.options.headers.Cookie, undefined);
});

test('ccMixter featured artists are retained in search results and attribution', async () => {
  const featuredRecord = record({
    upload_id: 18203,
    upload_name: 'Cool Blue (Instrumental)',
    user_name: 'CASchubert',
    user_real_name: 'CASchubert',
    file_page_url: 'https://ccmixter.org/files/CASchubert/18203',
    upload_extra: {usertags: 'instrumental', featuring: 'Pete Dragotta'},
    files: [audioFile({
      file_upload: 18203,
      file_name: 'CASchubert_-_Cool_Blue_(Instrumental).mp3',
      file_format_info: {'media-type': 'audio', 'default-ext': 'mp3', mime_type: 'audio/mpeg', sr: '44k', ch: 'stereo', ps: '3:48', br: 'CBR'},
      download_url: 'https://ccmixter.org/content/CASchubert/CASchubert_-_Cool_Blue_(Instrumental).mp3',
      file_rawsize: 3650916,
    })],
  });
  const provider = load({searchRecords: [featuredRecord], idRecords: [featuredRecord]});
  const song = {id: 'host-song-18203', title: 'Cool Blue (Instrumental)', artists: ['CASchubert', 'Pete Dragotta'], duration: 228};
  const tracks = await provider.api.searchTracks('Cool Blue CASchubert', 1);
  assert.deepEqual(plain(tracks[0].artists), ['CASchubert', 'Pete Dragotta']);
  const stream = await provider.api.getTrackStreamUrl('18203', undefined, {song});
  assert.deepEqual(plain(stream.rightsAttribution), {
    workTitle: 'Cool Blue (Instrumental)',
    creators: ['CASchubert', 'Pete Dragotta'],
    sourceName: 'ccMixter',
    sourceUrl: 'https://ccmixter.org/files/CASchubert/18203',
    licenseName: 'CC BY 2.5',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.5/',
    notice: 'Uploader-applied license shown by ccMixter; uploader rights are not independently verified by this module.',
  });
  const metadata = await provider.api.getTrackMetadata(song);
  assert.deepEqual(plain(metadata.artists), ['CASchubert', 'Pete Dragotta']);
  assert.match(metadata.description, /by CASchubert featuring Pete Dragotta/);

  const mismatchProvider = load({searchRecords: [featuredRecord], idRecords: [featuredRecord]});
  const wrongCredit = {...song, id: 'other-host-song', artists: ['CASchubert', 'Different Artist']};
  await mismatchProvider.api.searchTracks('Cool Blue CASchubert', 1);
  const mismatchStream = await mismatchProvider.api.getTrackStreamUrl('18203', undefined, {song: wrongCredit});
  assert.equal(mismatchStream.rightsAttribution, undefined,
    'the stream snapshot is omitted when the host song conflicts with the featured-artist credit');
  assert.equal(await mismatchProvider.api.getTrackMetadata(wrongCredit), null,
    'featured-credit mismatch must not emit attribution for a different host song');
});

test('stream resolves the item and records attribution for the same host song only', async () => {
  const provider = load();
  const song = {id: 'host-song-670', title: "I Can't Hold it Down", artists: ['Andy Sullivan'], duration: 136};
  await provider.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);
  const stream = await provider.api.getTrackStreamUrl('670', undefined, {track: {id: '670'}, song});

  assert.deepEqual(plain(stream), {
    streamUrl: 'https://ccmixter.org/content/stickymcbiscuit/stickymcbiscuit_-_I_Can_t_Hold_it_Down.mp3',
    mimeType: 'audio/mpeg',
    codecs: 'mp3',
    bitrate: 192000,
    sampleRate: 44000,
    contentLength: 3269770,
    expiresInSeconds: 86400,
    variant: 'cc-by-2.5-mp3',
    provider: 'ccMixter',
    track: {sourceId: '670'},
    rightsAttribution: {
      workTitle: "I Can't Hold it Down",
      creators: ['Andy Sullivan'],
      sourceName: 'ccMixter',
      sourceUrl: 'https://ccmixter.org/files/stickymcbiscuit/670',
      licenseName: 'CC BY 2.5',
      licenseUrl: 'https://creativecommons.org/licenses/by/2.5/',
      notice: 'Uploader-applied license shown by ccMixter; uploader rights are not independently verified by this module.',
    },
  });
  assert.equal(provider.calls.length, 1, 'resolved from the validated result cache');
  assert.equal((await provider.api.getTrackMetadata(song)).url, 'https://ccmixter.org/files/stickymcbiscuit/670');
  assert.equal(await provider.api.getTrackMetadata({...song, id: 'different-host-song'}), null,
    'a different host song with the same title and artist must not inherit this item’s attribution');
  await provider.api.onPlaybackError({trackId: '670', category: 'network'}, {song});
  assert.equal(await provider.api.getTrackMetadata(song), null, 'failed module playback clears its provisional attribution');
  assert.equal(provider.calls.length, 1, 'attribution is based on the stream selection, not a broad metadata search');
});

test('exact-upload lookup verifies the returned ID and license before resolving', async () => {
  const provider = load({searchRecords: [], idRecords: [record()]});
  const stream = await provider.api.getTrackStreamUrl('670');
  assert.equal(stream.track.sourceId, '670');
  assert.equal(stream.rightsAttribution, undefined,
    'do not attach a host-song attribution snapshot when songContext is absent');
  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].params.get('ids'), '670');
});

test('invalid IDs and an ID-mismatched API result fail before a stream is returned', async () => {
  const invalid = load();
  await assert.rejects(invalid.api.getTrackStreamUrl('../other'), /Invalid ccMixter upload ID/);
  assert.equal(invalid.calls.length, 0);

  const wrong = load({searchRecords: [], idRecords: [record({upload_id: 671, file_page_url: 'https://ccmixter.org/files/stickymcbiscuit/671'})]});
  await assert.rejects(wrong.api.getTrackStreamUrl('670'), /not a verified, downloadable CC BY audio file/);
  assert.equal(wrong.calls.length, 1);
});

test('only supported CC BY licenses are accepted; NC, SA, ND and malformed URLs are rejected', async () => {
  const cases = [
    record({license_name: 'Attribution-NonCommercial (3.0)', license_url: 'http://creativecommons.org/licenses/by-nc/3.0/'}),
    record({license_name: 'Attribution-ShareAlike (3.0)', license_url: 'http://creativecommons.org/licenses/by-sa/3.0/'}),
    record({license_name: 'Attribution-NoDerivatives (3.0)', license_url: 'http://creativecommons.org/licenses/by-nd/3.0/'}),
    record({license_name: 'Attribution (3.0)', license_url: 'https://creativecommons.org.evil.example/licenses/by/3.0/'}),
    record({license_name: 'Attribution (4.0)', license_url: 'https://creativecommons.org/licenses/by/3.0/'}),
  ];
  for (const item of cases) {
    const provider = load({searchRecords: [item]});
    assert.deepEqual(plain(await provider.api.searchTracks('test artist', 10)), []);
  }
});

test('preview-marked files, archives, unknown formats and remote files are not presented as full tracks', async () => {
  const preview = record({files: [audioFile({file_extra: {type: 'preview'}})]});
  const previewProperty = record({files: [audioFile({file_is_preview: true})]});
  const booleanPreview = record({files: [audioFile({file_extra: {preview: true}})]});
  const stringPreview = record({files: [audioFile({file_extra: {preview: '1'}})]});
  const ambiguousPreview = record({files: [audioFile({file_extra: {preview: 'maybe'}})]});
  const archive = record({files: [audioFile({file_nicname: 'ZIP', file_format_info: {'media-type': 'archive', mime_type: 'application/zip'}, download_url: 'https://ccmixter.org/content/stickymcbiscuit/file.zip'})]});
  const unknown = record({files: [audioFile({file_nicname: 'aac', file_format_info: {'media-type': 'audio', mime_type: 'audio/aac'}, download_url: 'https://ccmixter.org/content/stickymcbiscuit/file.aac'})]});
  const remote = record({files: [audioFile({file_is_remote: 1})]});
  const remoteString = record({files: [audioFile({file_is_remote: 'true'})]});
  const unknownRemote = record({files: [audioFile({file_is_remote: 'unknown'})]});
  const missingRemote = record({files: [audioFile({file_is_remote: undefined})]});
  const wrongUpload = record({files: [audioFile({file_upload: 671})]});
  const missingUpload = record({files: [audioFile({file_upload: undefined})]});
  for (const item of [preview, previewProperty, booleanPreview, stringPreview, ambiguousPreview, archive, unknown,
    remote, remoteString, unknownRemote, missingRemote, wrongUpload, missingUpload]) {
    const provider = load({searchRecords: [item]});
    assert.deepEqual(plain(await provider.api.searchTracks('test artist', 10)), []);
  }
});

test('a preview MP3 is skipped in favor of a separate non-preview FLAC file', async () => {
  const flac = {
    file_upload: 670,
    file_name: 'full.flac',
    file_nicname: 'flac',
    file_format_info: {'media-type': 'audio', 'default-ext': 'flac', mime_type: 'audio/x-flac', sr: '48k', ps: '2:16', br: 'VBR'},
    file_extra: {sha1: 'fixture'},
    file_is_remote: 0,
    download_url: 'https://ccmixter.org/content/stickymcbiscuit/full.flac',
    file_rawsize: 11000000,
  };
  const item = record({files: [audioFile({file_extra: {type: 'preview'}}), flac]});
  const provider = load({searchRecords: [item]});
  await provider.api.searchTracks('test artist', 1);
  const stream = await provider.api.getTrackStreamUrl('670');
  assert.equal(stream.streamUrl, flac.download_url);
  assert.equal(stream.mimeType, 'audio/flac');
  assert.equal(stream.codecs, 'flac');
  assert.equal(stream.variant, 'cc-by-2.5-flac');
});

test('unsafe download hosts, paths and incomplete sizes fail closed', async () => {
  const cases = [
    audioFile({download_url: 'https://evil.example/file.mp3'}),
    audioFile({download_url: 'https://ccmixter.org/content/../secret.mp3'}),
    audioFile({file_rawsize: 0}),
    audioFile({file_rawsize: 600 * 1024 * 1024}),
  ];
  for (const file of cases) {
    const provider = load({searchRecords: [record({files: [file]})]});
    assert.deepEqual(plain(await provider.api.searchTracks('test artist', 10)), []);
  }
});

test('Media Info exposes attribution only after ccMixter resolved this exact host song', async () => {
  const provider = load();
  const song = {id: 'host-song-670', title: "I Can't Hold it Down", artists: ['Andy Sullivan'], duration: 136};
  assert.equal(await provider.api.getTrackMetadata(song), null, 'unselected ccMixter catalog entries are not metadata hits');
  assert.equal(provider.calls.length, 0);

  await provider.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);
  await provider.api.getTrackStreamUrl('670', undefined, {song});
  const result = await provider.api.getTrackMetadata(song);
  assert.equal(provider.calls.length, 1);
  assert.deepEqual(plain(result), {
    title: "I Can't Hold it Down",
    artists: ['Andy Sullivan'],
    description: 'Music "I Can\'t Hold it Down" by Andy Sullivan. Available at ccMixter.org: https://ccmixter.org/files/stickymcbiscuit/670. Under CC BY 2.5 license: https://creativecommons.org/licenses/by/2.5/. This is the uploader-applied license shown by ccMixter; the uploader’s rights are not independently verified by this module.',
    url: 'https://ccmixter.org/files/stickymcbiscuit/670',
  });

  const secondFile = audioFile({
    file_upload: 671,
    file_name: 'another-copy.mp3',
    download_url: 'https://ccmixter.org/content/another/another-copy.mp3',
  });
  const duplicate = record({
    upload_id: 671,
    file_page_url: 'https://ccmixter.org/files/another/671',
    files: [secondFile],
  });
  const selectedDuplicate = load({searchRecords: [record(), duplicate]});
  const duplicateSong = {...song, id: 'host-song-duplicate'};
  await selectedDuplicate.api.searchTracks("I Can't Hold it Down Andy Sullivan", 2);
  await selectedDuplicate.api.getTrackStreamUrl('671', undefined, {song: duplicateSong});
  assert.equal((await selectedDuplicate.api.getTrackMetadata(duplicateSong)).url, 'https://ccmixter.org/files/another/671',
    'attribution follows the specific selected upload even when another exact catalog item exists');
});

test('selected attribution is deliberately unavailable after a fresh provider engine is created', async () => {
  const song = {id: 'host-song-670', title: "I Can't Hold it Down", artists: ['Andy Sullivan'], duration: 136};
  const online = load();
  await online.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);
  await online.api.getTrackStreamUrl('670', undefined, {song});
  assert.ok(await online.api.getTrackMetadata(song));

  const afterRestart = load({searchRecords: [], idRecords: []});
  assert.equal(await afterRestart.api.getTrackMetadata(song), null,
    'do not guess from title/artist or present a prior engine’s selection as a persisted offline rights record');
  assert.equal(afterRestart.calls.length, 0, 'Media Info does not search unrelated catalog entries to reconstruct attribution');
});

test('metadata fails closed on title, artist or known-duration mismatch', async () => {
  const provider = load();
  const song = {id: 'host-song-670', title: "I Can't Hold it Down", artists: ['Andy Sullivan'], duration: 136};
  await provider.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);
  await provider.api.getTrackStreamUrl('670', undefined, {song});
  for (const mismatch of [
    {...song, title: 'Different Song'},
    {...song, artists: ['Different Artist']},
    {...song, duration: 200},
  ]) {
    assert.equal(await provider.api.getTrackMetadata(mismatch), null);
  }

  const wrongAtSelection = load();
  await wrongAtSelection.api.searchTracks("I Can't Hold it Down Andy Sullivan", 1);
  const wrongSong = {...song, title: 'Different Song'};
  await wrongAtSelection.api.getTrackStreamUrl('670', undefined, {song: wrongSong});
  assert.equal(await wrongAtSelection.api.getTrackMetadata(wrongSong), null,
    'a stream ID with mismatched host metadata never gets attribution');
});

test('invalid upstream status and malformed JSON do not become empty search results', async () => {
  await assert.rejects(load({status: 503}).api.searchTracks('search', 10), /HTTP 503/);
  await assert.rejects(load({rawBody: '<html>not JSON</html>'}).api.searchTracks('search', 10), /invalid JSON/);
  await assert.rejects(load({rawBody: '{"unexpected":true}'}).api.searchTracks('search', 10), /invalid result list/);
});

test('HTML entities and malformed UTF-16 query input are handled safely', async () => {
  const item = record({upload_name: 'Rock &amp; Roll &#x266b;'});
  const provider = load({searchRecords: [item]});
  const tracks = await provider.api.searchTracks('Rock \uD800', 1);
  assert.equal(tracks[0].title, 'Rock & Roll \u266b');
  assert.ok(!provider.calls[0].url.includes('%00'));
});
