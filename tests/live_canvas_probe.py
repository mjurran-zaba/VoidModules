"""Opt-in live public-song probe, NOT part of CI. Never logs returned media URLs.
Reads at most 64 KiB per selected media resource; does not download full videos.
Usage: python tests/live_canvas_probe.py
"""
import json
import urllib.parse
import urllib.request


def inspect_resource(url):
    if not isinstance(url, str) or not url.startswith('https://'):
        return {'checked': False}
    request = urllib.request.Request(url, headers={
        'Range': 'bytes=0-65535', 'User-Agent': 'VoidModules-CompatibilityCheck/1.0'})
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            prefix = response.read(65536)
            kind = 'hls' if prefix.lstrip().startswith(b'#EXTM3U') else (
                'mp4' if len(prefix) >= 12 and prefix[4:8] == b'ftyp' else 'other')
            return {'checked': True, 'status': response.status,
                    'content_type': response.headers.get('Content-Type'),
                    'prefix_bytes': len(prefix), 'signature': kind,
                    'final_https': response.url.startswith('https://')}
    except Exception as error:
        # Exception messages can contain signed URLs. Print class only.
        return {'checked': True, 'error_type': type(error).__name__}


for title, artist in [('Anti-Hero', 'Taylor Swift'),
                      ('Never Gonna Give You Up', 'Rick Astley'),
                      ('BIRDS OF A FEATHER', 'Billie Eilish')]:
    try:
        query = urllib.parse.urlencode({'s': title, 'a': artist, 'storefront': 'us'})
        with urllib.request.urlopen('https://artwork.boidu.dev/?' + query, timeout=12) as response:
            raw = response.read(1048577)
            if len(raw) > 1048576:
                raise ValueError('Response too large')
            item = json.loads(raw)
            result = {'query': title, 'http': response.status,
                      'name': item.get('name'), 'artist': item.get('artist'),
                      'motion_present': {key: bool(item.get(key)) for key in
                                         ['animated', 'animatedVertical', 'videoUrl', 'videoUrlVertical']}}
        # Test one video and one playlist at most for each result.
        result['video_probe'] = inspect_resource(item.get('videoUrlVertical') or item.get('videoUrl'))
        result['animation_probe'] = inspect_resource(item.get('animatedVertical') or item.get('animated'))
        print(json.dumps(result, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'query': title, 'error_type': type(error).__name__}))
