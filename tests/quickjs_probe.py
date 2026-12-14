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
        text = json.dumps(response)
        return json.dumps({'ok': True, 'status': 200, 'url': value['url'],
                           'headers': {}, 'text': text,
                           'base64': base64.b64encode(text.encode()).decode()})

    context.add_callable('__transport', transport)
    context.eval('globalThis.__moduleFetch=async request=>__transport(request);')
    context.eval(host.read_text())
    context.eval('var module={exports:{}};var answer;var failure;')
    context.eval((root / 'extension' / name / 'provider.js').read_text())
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
    print('PASS', name, 'expected_result=' + str(expected), 'requests=' + str(len(calls)))
print('PASS: full host JavaScript shim + mocked native transport in local QuickJS. Not Android UAT.')
