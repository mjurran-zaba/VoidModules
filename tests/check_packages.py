"""Offline registry/package baseline validation; no network or credentials."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--release', action='store_true', help='Require packaged bytes/manifest to match source; fails for unreleased changes')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
registry = json.loads((root / 'registry.json').read_text())
seen = set()
for entry in registry['extensions']:
    assert entry['id'] not in seen, 'Duplicate module ID'
    seen.add(entry['id'])
    package = root / 'dist' / (entry['name'] + '.arch')
    assert hashlib.sha256(package.read_bytes()).hexdigest() == entry['sha256'], package
    with zipfile.ZipFile(package) as archive:
        packaged_manifest = json.loads(archive.read('manifest.json'))
        manifest = packaged_manifest['module']
        if args.release:
            source = root / 'extension' / entry['name']
            for filename in ['provider.js', 'icon.png']:
                assert archive.read(filename) == (source / filename).read_bytes(), f'Source/package drift: {entry["name"]}/{filename}'
            comparable = dict(packaged_manifest)
            comparable.pop('sha256', None)
            comparable.pop('iconSha256', None)
            assert comparable == json.loads((source / 'manifest.json').read_text()), f'Manifest drift: {entry["name"]}'
        assert manifest['id'] == entry['id'], package
        assert manifest['version'] == entry['version'], package
        assert sorted(manifest['capabilities']) == sorted(entry['capabilities']), package
    subprocess.run(['python', str(root / 'scripts/package_module.py'), '--inspect', str(package)], check=True, stdout=subprocess.DEVNULL)
for source in sorted((root / 'extension').iterdir()):
    if source.is_dir():
        subprocess.run(['python', str(root / 'scripts/package_module.py'), '--check', str(source)], check=True, stdout=subprocess.DEVNULL)
        with tempfile.TemporaryDirectory() as folder:
            target = str(Path(folder) / (source.name + '.arch'))
            subprocess.run(['python', str(root / 'scripts/package_module.py'), str(source), target], check=True, stdout=subprocess.DEVNULL)
            subprocess.run(['python', str(root / 'scripts/package_module.py'), '--inspect', target], check=True, stdout=subprocess.DEVNULL)
print(f"PASS: {len(seen)} registry packages, manifests and source validators. Use --release to enforce source/package equality for registry entries. Unregistered candidate sources are validated but not release-approved.")
