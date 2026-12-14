# Implementation checkpoint — 7 December 2026

Local changes only. No commit, push, public release, registry update or replacement of existing dist packages. VoidTune core and lyrics Kotlin unchanged.

## Implemented locally
- LRCLIB candidate validation applied to direct and search responses; hard 5-second duration tolerance when known.
- Conservative normalized exact title/artist matching. Live/acoustic/remix qualifiers are preserved; official video/audio presentation suffixes may be removed.
- Empty synced strings fall back to usable plain lyrics. Instrumental, malformed and invalid-duration candidates rejected.
- Unknown duration has an explicit identity-based path; original album retained on cleaned direct request.
- New dependency-free Node regression suite: 12 tests passed.
- New offline Python registry/package validator: all 5 baseline packages passed inspection, manifest/registry checks and source validation.
- Proposed GitHub Actions CI file runs syntax, regression tests and package checks. Workflow not run on GitHub yet.

## Canvas discovery
- Native Spotify source uses protobuf request/response, access token, client ID and client token. Port is not just adding a videoUrl field. Binary transport and auth still need end-to-end investigation.
- BetterLyrics artwork source is a simpler JSON candidate; Apple Music and TIDAL native paths also exist.
- Minimal live smoke check in this environment: LRCLIB search returned HTTP 200 with 20 entries; artwork.boidu.dev returned HTTP 200 JSON containing name/artist/static/animated/video fields for a public song query. Field presence is NOT proof that a non-null valid video exists, correct matching, playback or uptime.

## Known remaining risks / not done
- Node/V8 success is not a QuickJS compatibility test. Unicode property escapes and String.normalize in new matching must be verified against target runtime before release, or replaced with a compatible approach.
- Strict title/artist matching favors rejecting wrong lyrics but may reduce recall for aliases, collaborations, transliteration and punctuation edge cases. Expand negative/positive fixtures before release; do not silently loosen matching.
- Existing toLyricsResult does not fully validate LRC content syntax; host rejects mismatches. Add format fixtures/checks before release.
- Source now intentionally differs from released LRCLIB package; registry and dist still represent baseline 1.0.0. Version/UA/manifest synchronization is a release gate, not complete at this checkpoint.
- New CI does not currently enforce source/package byte equality, because this checkpoint includes unreleased source. Add a release-mode equality check before publishing.
- No new provider released or implemented yet. Spotify plugin Canvas remains unfixed at this checkpoint.
- No device UAT, Android build, throughput/battery/memory benchmark, account-backed audio test or full endpoint reliability assessment performed.

Next: expand fixture coverage and runtime compatibility tests, implement release-mode integrity checks, validate BetterLyrics video values and identity, then implement candidate plugins only after contract/access gates pass. Keep public registry unchanged until review and UAT.

## Checkpoint 2 — supersedes earlier discovery/runtime notes where indicated

- Corrected BetterLyrics smoke-test query keys to native contract `s`, `a`, `storefront`. Earlier `song`/`artist` request was not valid lookup evidence.
- Correct-query public examples: Never Gonna Give You Up / Rick Astley returned HTTP 200 but static-only; Anti-Hero / Taylor Swift returned matching identity and non-empty motion/video fields; BIRDS OF A FEATHER / Billie Eilish returned matching identity but no motion fields.
- Implemented candidate `extension/betterlyrics-canvas/`: independent GPL-3.0 adapter, manifest, self-authored placeholder solid-color PNG. It maps album motion artwork; does not claim Spotify track-specific Canvas. Candidate is NOT in public registry. Icon is a placeholder, not final visual design.
- Candidate validates exact normalized title/artist, HTTPS URL shape, non-static content, returns null on no-motion/error. One request per lookup. Fixed `us` storefront for now (limitation to document/configure before broader release).
- Actual Node adapter live lookup for Anti-Hero returned matching output with video and vertical fields. URLs were not printed or stored. Media bytes/playback have NOT been verified; API response presence is insufficient to prove playable video.
- 18 Node tests passed (12 LRCLIB + 6 Canvas). Candidate passed packager --check, package build and --inspect.
- Python quickjs binding installed for a supplementary local runtime probe. Both providers compiled/executed successful mock responses under that engine using URLSearchParams extracted from VoidTune host. Unicode normalization/property escapes passed. This resolves generic QuickJS syntax concerns, NOT exact Android engine/version/network/host compatibility.
- Candidate artifact only: `/home/user/release-artifacts/candidates/betterlyrics-canvas-0.1.0.arch`; build/inspect reports adjacent. No public dist/registry changes. LRCLIB source/package still intentionally unsynchronized pending release gate.
- Remaining: persist/extend QuickJS harness, test all source candidates in CI (not only registry entries), verify media fetch/host restrictions/device playback, attribution/terms/provenance review, release-mode source/package equality, unknown duration/LRC format edge fixtures and broader positive matching corpus. Spotify Canvas still unresolved; no metadata/audio changes.

## Checkpoint 3 — media verification, stronger contracts, reproducible probes

- Bounded live fetch for Anti-Hero media: video returned HTTP 206, Content-Type video/mp4, 64 KiB prefix with MP4 ftyp signature; animation returned HTTP 206, application/vnd.apple.mpegurl, 14,994-byte HLS playlist beginning #EXTM3U. Final responses HTTPS. No signed/media URLs logged. Full playback, HLS variant/segment fetches, decoder and Android networking NOT verified.
- Other two public song examples remain static-only/no-motion. These are coverage examples, not statistical service reliability measurements.
- Read ModuleHttpClient: binary request/response transport is supported; response limit 8 MiB, connect 10s/read 15s/call 20s, retryOnConnectionFailure false, cross-origin redirect strips auth/cookies. Content lookup timeout may be stricter. This removes the assumption that protobuf is categorically unsupported, but Spotify protocol/auth port still unproven.
- Runtime validates Canvas media field URLs; default contentText limit is 2048 chars. Candidate URL check corrected from 8192 to 2048 to avoid host rejection.
- Extension domain allowlists are conditional on declared extension network permissions; ordinary module and declared-extension paths differ. Do not generalize allowlist semantics to all packages or promise player access from plugin lookup success.
- LRCLIB now validates a host-compatible standard LRC timestamp subset, falls back to valid plain for malformed synced text, rejects XML mislabeled as plain/LRC, and avoids punctuation-only title requests. Remastered and featured-recording suffix removal also removed: prioritizes recording identity at possible recall cost.
- 24 Node tests pass. Four local QuickJS cases pass using FULL host JS shim and mocked native transport. Harness is persisted in tests/quickjs_probe.py; quickjs binding version 1.19.4. Exact Android QuickJS engine/binding UAT remains outstanding.
- Package check now builds/inspects every source candidate in temporary folders. New --release mode enforces registered source/package equality; expected to fail on current unreleased LRCLIB changes until approved publish synchronization.
- LRCLIB source manifest version bumped to 1.0.1 to match UA and candidate artifact. Both local candidate packages rebuilt and inspected; existing public dist/registry untouched.
- Exploratory public requests to Unison metadata and SimpMusic video-ID endpoints each returned HTTP 403 in this environment. Cause not established (service policy, gateway/WAF or environment possible). Not evidence services are dead, nor proof Android requests fail. No plugin stub added to pretend support.
- Live probe, QuickJS probe and test run documentation saved under tests/. CI file not remotely executed. No commit/push; no core or Kotlin library edits. BetterLyrics legal/attribution review, final icon, configurable region, wider identity corpus, device UAT and Spotify Canvas remain pending.

## Checkpoint 4 — attribution blocker, storefront setting, Spotify safety hardening

- Unison attribution flow traced through actual UI: ProviderLyrics has authorUrl, native UnisonLyricsProvider supplies it, and LyricsSourceLabel supports two links. BUT module runtime ModuleLyrics only carries author/sourceUrl and ModuleLyricsProvider.toProviderLyrics does not forward authorUrl. Therefore native UI support does NOT mean plugin attribution supports both required links. Unison release blocked pending compliant plugin-only presentation or upstream clarification. No core changes made and no plugin stub added.
- Additional lyrics discovery: Binimum lookup returned HTTP 200, 20 results with title/artist/duration/timing metadata and lyricsUrl on lrc.red. Mixed/remaster candidates exist; first-hit selection would be wrong. This is not yet a new independent provider or release-ready implementation; source attribution/redirect/terms review required before port.
- BetterLyrics Canvas now offers storefront setting through existing settings@1 host capability, default us, accepts validated two-letter country codes, raw and wrapped host setting formats. No guarantee upstream supports every country. Added tests for valid/invalid settings; user invalid value triggers no request.
- Spotify 1.0.1 candidate: credential-keyed in-engine cache invalidation, clear token on search 401 (no immediate retry loop), artists-array input support, conservative exact normalized identity gate, explicit enum equality instead of truthiness.
- Spotify getCanvas now returns null without requests, rather than returning a host-invalid static-only object. Capability retained for installation compatibility; candidate manifest/source clearly say video support is unavailable. This is error-path repair, NOT implementation of Spotify Canvas.
- 34 Node regression tests passed. Existing 4-case full host-shim local QuickJS harness passed at prior run; Spotify new source separately compiled with QuickJS. Spotify successful live metadata/auth NOT tested and no performance guarantee inferred.
- All 5 public packages still validate; every source directory builds/inspects in temporary staging. All 3 local candidate packages rebuilt/inspected under /home/user/release-artifacts/candidates (LRCLIB 1.0.1, Spotify 1.0.1, BetterLyrics Canvas 0.1.0). Public registry/dist untouched; --release strict check intentionally fails until source/package/version synchronization.
- Still pending: compliance/attribution review, device UAT, final candidate icons/docs, broader identity coverage, independent Canvas candidates and authorized audio testing. No commits, push, public release, core changes or Kotlin lyrics edits.

## Catalog publication preparation — approved by user

User explicitly requested pushing so modules can be updated from the APK. Earlier "no push/registry unchanged" entries above describe historical checkpoints, not current publication intent. LRCLIB 1.0.1, Spotify 1.0.1 and experimental BetterLyrics Motion Artwork 0.1.0 are now rebuilt in dist and synchronized into registry (six total entries); source manifest/package/registry equality passes strict release validation locally. CI now enforces --release. README includes update behavior and limitations. 34 Node tests and four local QuickJS host-shim tests pass. This is authorization to publish candidates, not evidence of Android UAT or resolved attribution/provenance review. Those remain pending; Canvas is labeled experimental and Spotify video Canvas remains unavailable. Core/Kotlin unchanged. Push result must be checked separately.

## Checkpoint 5 — Deezer metadata module (14 December 2026)

- Added `extension/deezer/`: `moe.rukamori.provider.deezer` 1.0.0, type `metadata_provider`, capability `getTrackMetadata` only, runtime feature `fetch@1` (no settings block, no account, no key; `settings@1` was removed from the manifest because the provider reads no settings). Self-made 256×256 PNG icon (`icon/deezer.png` and packaged copy identical).
- Source: keyless `https://api.deezer.com` public JSON API. Flow: advanced search `artist:"…" track:"…"` per requested artist (up to 3, split parts first for host-joined `"A, B"` artist strings, joined whole kept reachable for comma names like "Tyler, The Creator"), then one plain-text fallback. Candidate gate requires exact normalized title identity, artist-credit identity, and — only when the host provides a positive duration or durationMs — a 5-second duration tolerance. Presentation suffixes (`(Official Video)` etc.) are stripped; recording qualifiers (Live/Acoustic/Remix/Remastered) are preserved. A `(feat. X)` suffix folds into the base title only when every named feature artist is already requested. Best candidate then gets `/track/{id}` and `/album/{id}` in parallel.
- Mapping: title, artists (contributors with Main/Featured/Featuring roles, else primary artist), album, albumArtist (album artist name), releaseDate (track then album, rejects dates at/before 1900), genres, label, isrc (pattern-checked), upc (digits 6–32), composers/lyricists/producers only from contributors whose role matches (public Deezer responses observed during development only carried Main roles, so these are usually absent), bpm only when finite and 0 < bpm < 1000 (Deezer reports 0 for many tracks, which the host would reject), explicit, artworkUrl (cover_xl → cover_big → cover_medium, HTTPS only), url (track link, HTTPS only). All texts/lists bounded to host limits (2048/512/32). Fields Deezer does not expose (key, language, copyright, description, albumArtist upstream) are omitted rather than invented.
- Deezer error semantics: HTTP 200 body `{error:{code}}`. 800 = clean no-data miss (cached per engine); 4 (quota) and 700 (busy) retried once after 600 ms; other codes/network/HTTP errors return null and are not cached as misses. Complete results and clean misses are cached in-engine (10 min TTL, 64 entries) to respect Deezer's ~50 req/5 s pacing.
- Verified live via public `fetch_page` GETs during development (not from the Android app): `/search/track?q=artist:"…" track:"…"` (including apostrophes), `/search/track?q=…` plain, `/track/{id}`, `/track/isrc:…`, `/album/{id}`, `/search/artist`, and unknown-ID error 800. Observed `bpm: 0` on real tracks and contributors limited to `Main`/`Featuring` roles — both handled above.
- Tests: new `tests/deezer.test.cjs` with 16 tests (63 Node tests total, all passing). `tests/quickjs_probe.py` extended with two Deezer cases; ran locally in Python quickjs 1.19.4 with the actual VoidTune `module-host.js` shim (6 cases pass). Not Android UAT.
- Packaged `dist/deezer.arch` (10.7 KB) and registered in `registry.json` (7 entries). `python tests/check_packages.py --release` passes; CI will enforce the same. README updated with the catalog note and module table row.
- Remaining: Android device UAT (Media Info tab), real-world identity coverage sampling, and the approved next steps — LRCLIB 1.1.0 Lyricsfile/word-sync (Step 2) and Spotify 1.1.0 hash/TOTP/Canvas (Step 3), Apple Music metadata (Step 4). No changes to existing modules, VoidTune core, or Kotlin code.
