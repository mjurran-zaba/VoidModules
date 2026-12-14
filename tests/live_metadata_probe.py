"""Opt-in live metadata probe, NOT part of CI. Public catalog endpoints only,
no account and no credential. Never prints returned media/artwork URLs.
Usage: python tests/live_metadata_probe.py
Confirms endpoint reachability from your own network (e.g. carrier Wi-Fi),
not Android app behavior. Artwork URLs are reported only as present/absent.
"""
import json
import urllib.parse
import urllib.request

USER_AGENT = 'VoidModules-MetadataProbe/1.0'


def get_json(url, timeout=12):
    request = urllib.request.Request(url, headers={'Accept': 'application/json',
                                                   'User-Agent': USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        raw = response.read(262145)
        if len(raw) > 262144:
            raise ValueError('response too large')
        return response.status, json.loads(raw)


def probe_apple(title, artist, storefront='us'):
    term = urllib.parse.quote_plus(f'{title} {artist}')
    url = (f'https://itunes.apple.com/search?term={term}&entity=song&limit=5'
           f'&country={storefront}')
    try:
        status, body = get_json(url)
    except Exception as error:
        print(json.dumps({'provider': 'apple', 'query': f'{title} - {artist}',
                          'error_type': type(error).__name__}))
        return
    rows = body.get('results') if isinstance(body, dict) else None
    match = None
    for row in rows or []:
        if str(row.get('trackName', '')).strip().lower() == title.strip().lower():
            match = row
            break
    if not match:
        print(json.dumps({'provider': 'apple', 'query': f'{title} - {artist}',
                          'http': status, 'matched': False,
                          'result_count': body.get('resultCount')}))
        return
    detail = {'provider': 'apple', 'query': f'{title} - {artist}',
              'http': status, 'matched': True,
              'fields': sorted(k for k in match if match.get(k) not in (None, '', []))}
    collection = match.get('collectionId')
    if collection:
        try:
            lstatus, lbody = get_json(
                f'https://itunes.apple.com/lookup?id={collection}&country={storefront}')
            album = next((row for row in (lbody.get('results') or [])
                          if row.get('wrapperType') == 'collection'), None)
            detail['lookup_http'] = lstatus
            detail['copyright_present'] = bool(album and album.get('copyright'))
            detail['album_artist_present'] = bool(album and album.get('artistName'))
        except Exception as error:
            detail['lookup_error_type'] = type(error).__name__
    print(json.dumps(detail, ensure_ascii=False))


def probe_deezer(title, artist):
    query = urllib.parse.quote(f'artist:"{artist}" track:"{title}"')
    url = f'https://api.deezer.com/search/track?q={query}&limit=5'
    try:
        status, body = get_json(url)
    except Exception as error:
        print(json.dumps({'provider': 'deezer', 'query': f'{title} - {artist}',
                          'error_type': type(error).__name__}))
        return
    if isinstance(body, dict) and body.get('error'):
        print(json.dumps({'provider': 'deezer', 'query': f'{title} - {artist}',
                          'http': status, 'deezer_error': body['error'].get('code')}))
        return
    rows = body.get('data') if isinstance(body, dict) else None
    match = next((row for row in rows or []
                  if str(row.get('title', '')).strip().lower() == title.strip().lower()), None)
    if not match:
        print(json.dumps({'provider': 'deezer', 'query': f'{title} - {artist}',
                          'http': status, 'matched': False}))
        return
    print(json.dumps({'provider': 'deezer', 'query': f'{title} - {artist}',
                      'http': status, 'matched': True,
                      'fields': sorted(k for k in match if match.get(k) not in (None, '', []))},
                     ensure_ascii=False))


def probe_lrclib(title, artist, duration):
    params = urllib.parse.urlencode({'track_name': title, 'artist_name': artist,
                                     'duration': duration})
    url = f'https://lrclib.net/api/get?{params}'
    request = urllib.request.Request(url, headers={'Accept': 'application/json',
                                                   'User-Agent': USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            status, raw = response.status, response.read(524289)
        body = json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        print(json.dumps({'provider': 'lrclib', 'query': f'{title} - {artist}',
                          'http': error.code}))
        return
    except Exception as error:
        print(json.dumps({'provider': 'lrclib', 'query': f'{title} - {artist}',
                          'error_type': type(error).__name__}))
        return
    if not isinstance(body, dict):
        print(json.dumps({'provider': 'lrclib', 'query': f'{title} - {artist}',
                          'http': status, 'body': False}))
        return
    print(json.dumps({'provider': 'lrclib', 'query': f'{title} - {artist}',
                      'http': status,
                      'instrumental': body.get('instrumental'),
                      'has_word_sync': body.get('hasWordSync'),
                      'has_lyricsfile': bool(body.get('lyricsfile')),
                      'has_synced': bool(body.get('syncedLyrics')),
                      'has_plain': bool(body.get('plainLyrics'))}, ensure_ascii=False))


for title, artist, seconds in [('Blinding Lights', 'The Weeknd', 200),
                               ('Die With A Smile', 'Lady Gaga & Bruno Mars', 252),
                               ('Mantan Kekasih', 'Sheila On 7', 275)]:
    probe_apple(title, artist, storefront='id')
    probe_deezer(title, artist)
    probe_lrclib(title, artist, seconds)
