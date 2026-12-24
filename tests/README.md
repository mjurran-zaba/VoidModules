# Local checks

Run from the VoidModules repo root:

```sh
node --test tests/*.test.cjs
python tests/check_packages.py
```

Default package validation checks the released registry, then validates, builds in a temporary folder and inspects **all** source directories, including unregistered candidates. It permits unreleased changes. To enforce registry source/package equality before publishing:

```sh
python tests/check_packages.py --release
```

Registered source/package versions and hashes were synchronized for the approved catalog push. `--release` now passes locally and is required by CI. This does not imply Android UAT, provider uptime, or legal review passed.

Optional local QuickJS probe (not Android engine/bindings):

```sh
python -m pip install quickjs==1.19.4
python tests/quickjs_probe.py /path/to/VoidTune
```

Reads actual `module-host.js` from the supplied checkout, substitutes native transport only, and checks success/no-result paths. Cases: LRCLIB (hit / Lyricsfile word-sync syllable / identity mismatch), BetterLyrics Canvas (video / static-only), Deezer (hit with track+album detail / title mismatch), Apple Music (iTunes search + lookup hit / title mismatch), MusicBrainz (WS/2 recording search + lookup hit / search/detail mismatch), and ccMixter (search + stream resolution + main/featured-artist attribution + exact-match stream-bound `rightsAttribution` snapshot / no attribution before selection or after engine reinitialization). MusicBrainz pacing and timeout timers are shimmed without live waiting. This is a local QuickJS run, not Android UAT. Recheck installed package version if reproducing in another environment. The host checkout commit must be recorded with results. No device or real network is exercised here.

## ccMixter combined UAT handoff

See [`ccmixter-uat.md`](ccmixter-uat.md) for the single-session device checklist and the artifact hash. It separates same-session offline observation from the known process-restart attribution gap. No result in that handoff is marked passed until a human performs the Android checks.

Opt-in live metadata probe (public catalog endpoints only, no credentials, never prints media/artwork URLs):

```sh
python tests/live_metadata_probe.py
```

Checks iTunes Search/Lookup (apple), Deezer search, and LRCLIB `/api/get` reachability and field presence from your own network. It is a reachability check, not Android app verification.

Opt-in live probe, outside CI:

```sh
python tests/live_canvas_probe.py
```

Uses public song metadata, one video and one HLS prefix at most per matching response, reads at most 64 KiB/resource, never prints media URLs. Confirms resource accessibility/signatures, not full playback or downstream HLS segments. Requires network. Never add production credentials to fixtures.

Candidate packages are staged outside public dist in `/home/user/release-artifacts/candidates/`. Not registry-published; device UAT is still required.
