"""Optional offline probe: pip install quickjs; python tests/quickjs_probe.py PATH_TO_VOIDTUNE.
Uses actual module-host.js, mocked native transport, and Python quickjs engine.
Does not prove Android binding/engine-version/network/playback compatibility.
"""
import base64
import json
from pathlib import Path
import sys
import quickjs

root = Path(__file__).resolve().parents[1]
host = Path(sys.argv[1]) / 'modules/src/main/assets/module-host.js'
deezer_track = {'id': 123, 'title': 'Song', 'isrc': 'USUM72409273',
                'link': 'https://www.deezer.com/track/123', 'duration': 180,
                'release_date': '2024-08-16', 'bpm': 120, 'explicit_lyrics': False,
                'contributors': [{'name': 'Artist', 'role': 'Main'}],
                'artist': {'id': 1, 'name': 'Artist'},
                'album': {'id': 456, 'title': 'Album',
                          'cover_xl': 'https://cdn-images.dzcdn.net/images/cover/x/1000x1000.jpg'}}
deezer_album = {'id': 456, 'title': 'Album', 'upc': '602475093060', 'label': 'Label',
                'release_date': '2024-08-16', 'genres': {'data': [{'name': 'Pop'}]},
                'artist': {'id': 1, 'name': 'Artist'}}
lrclib_word = {'id': 2, 'trackName': 'Song', 'artistName': 'Artist', 'duration': 180,
                'instrumental': False, 'hasWordSync': True, 'syncedLyrics': None,
                'plainLyrics': None,
                'lyricsfile': "version: '1.0'\nmetadata:\n  title: Song\n  artist: Artist\n"
                              "  duration_ms: 180000\n  instrumental: false\nlines:\n"
                              "- text: Hello world\n  start_ms: 1000\n  end_ms: 2500\n"
                              "  words:\n  - text: 'Hello '\n    start_ms: 1000\n"
                              "    end_ms: 1500\n  - text: world\n    start_ms: 1500\n"
                              "    end_ms: 2500\n"}
apple_song = {'wrapperType': 'track', 'kind': 'song', 'trackId': 123, 'collectionId': 456,
              'trackName': 'Song', 'artistName': 'Artist', 'collectionName': 'Album',
              'collectionArtistName': 'Artist',
              'trackViewUrl': 'https://music.apple.com/us/album/song/456?i=123&uo=4',
              'artworkUrl100': 'https://is1-ssl.mzstatic.com/image/thumb/Music/x/100x100bb.jpg',
              'releaseDate': '2024-08-16T07:00:00Z', 'trackTimeMillis': 180000,
              'trackExplicitness': 'notExplicit', 'primaryGenreName': 'Pop'}
apple_album = {'wrapperType': 'collection', 'collectionType': 'Album', 'collectionId': 456,
               'artistName': 'Artist', 'collectionName': 'Album',
               'copyright': '\u2117 2024 Example Records',
               'releaseDate': '2024-08-16T07:00:00Z'}
mb_recording_id = '11111111-1111-4111-8111-111111111111'
mb_release = {'id': '22222222-2222-4222-8222-222222222222', 'title': 'Album',
              'date': '2024-08-16', 'status': 'Official', 'barcode': '0601234567890',
              'artist-credit': [{'name': 'Album Artist', 'joinphrase': '',
                                 'artist': {'name': 'Album Artist'} }],
              'release-group': {'id': '33333333-3333-4333-8333-333333333333',
                                'title': 'Album'}}
mb_recording = {'id': mb_recording_id, 'title': 'Song', 'length': 180000,
                'artist-credit': [{'name': 'Artist', 'joinphrase': '',
                                   'artist': {'name': 'Artist'}}],
                'artist-credit-phrase': 'Artist', 'first-release-date': '2024-08-16',
                'aliases': [], 'genres': [{'name': 'Pop'}], 'isrcs': ['USUM72409273'],
                'releases': [mb_release]}
mb_search = {'id': mb_recording_id, 'title': 'Song', 'length': 180000, 'score': 100,
             'artist-credit': [{'name': 'Artist', 'joinphrase': '',
                                'artist': {'name': 'Artist'}}]}
ccmixter_record = {
    'upload_id': 670, 'upload_name': 'Song', 'user_name': 'artist', 'user_real_name': 'Artist',
    'file_page_url': 'https://ccmixter.org/files/artist/670', 'license_name': 'Attribution (2.5)',
    'license_url': 'http://creativecommons.org/licenses/by/2.5/',
    'files': [{'file_upload': 670, 'file_nicname': 'mp3',
               'file_format_info': {'media-type': 'audio', 'default-ext': 'mp3', 'mime_type': 'audio/mpeg',
                                    'sr': '44k', 'ps': '3:00', 'br': '192kbps'},
               'file_extra': {'sha1': 'fixture'}, 'file_is_remote': 0,
               'download_url': 'https://ccmixter.org/content/artist/song.mp3', 'file_rawsize': 3269770}],
}
cases = [
    ('lrclib', 'getLyrics', lrclib_word, True),
    ('lrclib', 'getLyrics', {'id': 1, 'trackName': 'Song', 'artistName': 'Artist',
                           'duration': 180, 'syncedLyrics': '[00:01.00]Hello'}, True),
    ('lrclib', 'getLyrics', {'id': 1, 'trackName': 'Wrong', 'artistName': 'Artist',
                           'duration': 500, 'syncedLyrics': '[00:01.00]Wrong'}, False),
    ('betterlyrics-canvas', 'getCanvas', {'name': 'Song', 'artist': 'Artist',
                                        'videoUrl': 'https://example.invalid/v.mp4'}, True),
    ('betterlyrics-canvas', 'getCanvas', {'name': 'Song', 'artist': 'Artist',
                                        'static': 'https://example.invalid/art.jpg'}, False),
    ('deezer', 'getTrackMetadata', {'track': deezer_track, 'album': deezer_album}, True),
    ('deezer', 'getTrackMetadata', {'track': {**deezer_track, 'title': 'Wrong'}, 'album': deezer_album}, False),
    ('apple', 'getTrackMetadata', {'song': apple_song, 'album': apple_album}, True),
    ('apple', 'getTrackMetadata', {'song': {**apple_song, 'trackName': 'Wrong'}, 'album': apple_album}, False),
    ('musicbrainz', 'getTrackMetadata', {'search': [mb_search], 'detail': mb_recording}, True),
    ('musicbrainz', 'getTrackMetadata', {'search': [{**mb_search, 'title': 'Wrong'}], 'detail': mb_recording}, False),
    ('ccmixter', 'getTrackMetadata', {'record': ccmixter_record}, True),
    ('ccmixter', 'getTrackMetadata', {'record': ccmixter_record}, False),
]
for name, capability, payload, expected in cases:
    context = quickjs.Context()
    calls = []

    def transport(request):
        value = json.loads(request)
        calls.append(value)
        response = payload
        if name == 'lrclib' and '/search?' in value['url']:
            response = [payload]
        if name == 'deezer':
            if '/search/track?' in value['url']:
                response = {'data': [payload['track']]}
            elif '/track/' in value['url']:
                response = payload['track']
            elif '/album/' in value['url']:
                response = payload['album']
            else:
                raise AssertionError('unexpected Deezer URL ' + value['url'])
        if name == 'apple':
            if 'itunes.apple.com/search?' in value['url']:
                response = {'resultCount': 1, 'results': [payload['song']]}
            elif 'itunes.apple.com/lookup?' in value['url']:
                response = {'resultCount': 1, 'results': [payload['album']]}
            else:
                raise AssertionError('unexpected Apple URL ' + value['url'])
        if name == 'musicbrainz':
            if '/recording/?' in value['url']:
                response = {'recordings': payload['search']}
            elif '/recording/' in value['url']:
                response = payload['detail']
            else:
                raise AssertionError('unexpected MusicBrainz URL ' + value['url'])
        if name == 'ccmixter':
            if 'ccmixter.org/api/query?' not in value['url']:
                raise AssertionError('unexpected ccMixter URL ' + value['url'])
            response = [payload['record']]
        text = json.dumps(response)
        return json.dumps({'ok': True, 'status': 200, 'url': value['url'],
                           'headers': {}, 'text': text,
                           'base64': base64.b64encode(text.encode()).decode()})

    context.add_callable('__transport', transport)
    context.eval('globalThis.__moduleDelay=request=>JSON.parse(request).millis>=12000?new Promise(()=>{}):Promise.resolve();'
                 'globalThis.__moduleTimerCreate=()=>{};globalThis.__moduleClearTimer=()=>{};globalThis.__moduleAbort=()=>{};')
    context.eval('globalThis.__moduleFetch=async request=>__transport(request);')
    context.eval(host.read_text())
    context.eval('var module={exports:{}};var answer;var failure;')
    context.eval((root / 'extension' / name / 'provider.js').read_text())
    if name == 'ccmixter':
        enabled = 'true' if expected else 'false'
        context.eval('''(async()=>{try{
            const song={id:'host-song-670',title:'Song',artists:['Artist'],duration:180};
            if(%s){
                const tracks=await module.exports.searchTracks('Song Artist',1,{song});
                if(!tracks.length)throw new Error('ccMixter search returned no candidate');
                const stream=await module.exports.getTrackStreamUrl(tracks[0].id,undefined,{track:tracks[0],song});
                if(stream.mimeType!=='audio/mpeg')throw new Error('ccMixter stream did not resolve as MP3');
                if(!stream.rightsAttribution||stream.rightsAttribution.licenseName!=='CC BY 2.5'||
                    stream.rightsAttribution.sourceName!=='ccMixter')throw new Error('ccMixter stream attribution snapshot was not emitted');
                const metadata=await module.exports.getTrackMetadata(song);
                if(!metadata||!metadata.description.includes('CC BY 2.5'))throw new Error('ccMixter attribution was not exposed');
                await module.exports.onPlaybackError({trackId:tracks[0].id},{song});
                if(await module.exports.getTrackMetadata(song)!==null)throw new Error('ccMixter attribution survived failed playback');
                answer=JSON.stringify(metadata);
            }else{
                answer=JSON.stringify(await module.exports.getTrackMetadata(song));
            }
        }catch(error){failure=String(error&&error.stack||error);}})();''' % enabled)
    else:
        context.eval('module.exports.' + capability +
                     '({title:"Song",artists:["Artist"],duration:180})'
                     '.then(x=>answer=JSON.stringify(x)).catch(e=>failure=String(e));')
    for _ in range(200):
        if not context.execute_pending_job():
            break
    assert context.eval('failure') is None, context.eval('failure')
    serialized = context.eval('answer')
    assert serialized is not None, 'Promise did not settle'
    assert (json.loads(serialized) is not None) == expected
    assert len(calls) <= 3
    if name == 'musicbrainz':
        assert len(calls) == 2, 'MusicBrainz search/lookup uses two paced, mocked requests'
    print('PASS', name, 'expected_result=' + str(expected), 'requests=' + str(len(calls)))
print('PASS: full host JavaScript shim + mocked native transport in local QuickJS. Not Android UAT.')
