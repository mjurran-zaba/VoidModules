<!--
// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

WHAT & WHY (PENJELASAN PERUBAHAN):
1. Mengubah nama modul katalog dari "ArchiveTune Modules" menjadi "VoidModules" untuk menyelaraskan branding resmi dengan ekosistem VoidTune (Void Guild).
2. Memperbarui URL katalog ke repositori baru https://github.com/mjurran-zaba/VoidModules dan https://raw.githubusercontent.com/mjurran-zaba/VoidModules/main/registry.json.
3. Menambahkan modul baru "LRCLIB" (penyedia lirik tersinkronisasi .lrc gratis) ke dalam daftar modul resmi.
4. Kode dokumentasi lama tetap dipertahankan di dalam blok komentar ini (non-destructive) sesuai prinsip kehati-hatian.

=================== KODE ASLI SEBELUM PERUBAHAN (ORIGINAL CODE) ===================
# ArchiveTune Modules

Module catalog for [ArchiveTune](https://github.com/rukamori/ArchiveTune).
Browse, submit, and install community-built audio provider modules.

## Add the catalog

In ArchiveTune, open **Settings → Modules → Add → Add catalog URL** and enter:

```text
https://raw.githubusercontent.com/rukamori/ArchiveTuneModules/main/registry.json
```

Refreshing the catalog only updates its entries. Each module is installed or
updated explicitly, and its package must match the `sha256` listed in
`registry.json` before installation review.

To install a single module without the catalog, use **Add module URL** with
the module's raw `.arch` URL, or download the package and use **Import file**.

## Current plugin update — 7 December 2026

- **TIDAL 1.1.1, Qobuz 1.0.1, JioSaavn 1.0.1:** reject explicit upstream track-ID mismatches; TIDAL also rejects malformed requested IDs before network access. Defensive checks verified with synthetic responses, not subscription-account live playback. No core/login/quality redesign.

- **LRCLIB 1.0.1:** stricter recording/title/artist/duration matching and LRC validation. Conservative matching can reduce coverage for aliases/collaborations.
- **Spotify 1.0.1:** metadata matching/token handling improved. **Spotify video Canvas is not implemented**; its Canvas capability returns a clean no-result without network requests.
- **BetterLyrics Motion Artwork 0.1.0 (Experimental):** optional album motion artwork, not necessarily track-specific Canvas. May duplicate native coverage. Configure a two-letter storefront (default `us`). No Android playback/UAT pass is claimed; attribution/provenance review remains pending. Do not treat as stable.

Refresh the catalog, then explicitly update existing modules or install the new experimental entry. A catalog refresh alone does not replace installed packages. File-imported modules may need explicit replacement because their origin differs from catalog installations; avoid duplicate active providers. Do not clear app data.

Back up your prior module version/settings before testing. Disable the experimental module if playback regresses. The pre-update LRCLIB package can be recovered from Git history at `d2e2f571e9019d1aedb0d53ef0c48b27b8b35b65` (`dist/lrclib.arch`); do not assume it matches every user's prior installation.

Requests to enabled services send lookup metadata and expose the requesting network IP. No cookies/keys are bundled. Core VoidTune and Kotlin lyrics libraries are unchanged.

## Available modules

| Module | Quality | Account |
| --- | --- | --- |
| TIDAL | FLAC, Hi-Res FLAC (DASH), AAC | TIDAL subscription |
| Qobuz | FLAC up to 24-bit/192 kHz, MP3 320 kbps | Qobuz subscription |
| JioSaavn | AAC up to 320 kbps | None |

Modules resolve audio for ArchiveTune's existing playback. They do not add
search pages, home feeds, or new browsing destinations to the app.
===================================================================================
-->

# VoidModules

Official modular catalog and plugin ecosystem for **[VoidTune](https://github.com/mjurran-zaba/VoidTune)**.
Browse, submit, and install community-built audio streaming providers and companion content extensions (Lyrics, Metadata, & Canvas).

## Add the catalog

In VoidTune (or ArchiveTune), open **Settings → Modules → Add → Add catalog URL** and enter:

```text
https://raw.githubusercontent.com/mjurran-zaba/VoidModules/main/registry.json
```

*(You can also simply enter the GitHub repository link `https://github.com/mjurran-zaba/VoidModules`)*

Refreshing the catalog only updates its entries. Each module is installed or
updated explicitly, and its package must match the `sha256` listed in
`registry.json` before installation review.

To install a single module without the catalog, use **Add module URL** with
the module's raw `.arch` URL, or download the package and use **Import file**.

## Latest catalog change — 14 December 2026

- **Sanitize patch (Apple Music 1.0.1, Deezer 1.0.1, LRCLIB 1.1.1):** `sanitize()` now replaces lone UTF-16 surrogates with U+FFFD and folds control characters before building query URLs. On QuickJS, a title with an unpaired surrogate raised `URIError` from `encodeURIComponent`/host URL parsing, which escaped as a failed provider call instead of a clean `null`. Apple also clamps each search term field to 256 characters. No behavior change for well-formed input.
- **Apple Music 1.0.0 (new, Metadata Provider, keyless Tier 1):** enriches VoidTune Media Info from Apple's public iTunes Search/Lookup API with no account, developer token, or key. Returns title, artists (Apple's combined credit line), album, album artist, release date, primary genre, explicit flag, artwork, an Apple Music link, and the album copyright line. ISRC, UPC, label, BPM, and credits are not provided because the keyless API does not expose them. A storefront setting (default `us`, e.g. `id`) selects the catalog region. Exact normalized title/artist identity is required, recording qualifiers are preserved, and a 5-second duration tolerance applies when duration is known. Returns null on uncertainty. Endpoint shapes were checked against live public responses during development; Android device verification is still pending.
- **LRCLIB 1.1.0 (updated, Lyrics Provider):** reads LRCLIB's Lyricsfile v1.0 word timings and returns host-compatible enhanced LRC as `syllable`, then line-synced `lrc`, then `plain` (ordered so word-synced lyrics win). Lyricsfile-only rows now derive LRC and plain text instead of returning nothing. All entries are pre-checked against host format rules and the 1 MiB text limit; HTTP 429/503 is retried once only with a short Retry-After. Android device verification is still pending.
- **Deezer 1.0.0 (new, Metadata Provider):** enriches VoidTune Media Info from the public Deezer catalog with no account or key. Returns genres, label, UPC, release date, ISRC, BPM (only when positive), contributor credits when Deezer publishes roles, artwork, and a Deezer track link. Requires exact normalized title/artist identity, preserves recording qualifiers (live/remix/acoustic/remaster), and applies a 5-second duration tolerance only when duration is known. Returns null on uncertainty. Endpoint behavior was checked against live public responses during development; Android device verification is still pending.

Refresh the catalog, then explicitly install or update the Apple Music, LRCLIB and Deezer entries. Other module versions and packages are unchanged.

## Available modules

| Module | Type | Quality / Features | Account |
| --- | --- | --- | --- |
| **Apple Music** | Metadata Provider | Title, artists, album, album artist, release date, genre, explicit, artwork, copyright; device UAT pending | Free / No account |
| **BetterLyrics Motion Artwork (Experimental)** | Canvas Provider | Album motion artwork; coverage varies; device UAT pending | Free endpoint / No bundled credentials |
| **Deezer** | Metadata Provider | Genres, label, UPC, date, ISRC, BPM, credits when published; device UAT pending | Free / No account |
| **Spotify** | Metadata Provider | Metadata; video Canvas unavailable | Token access may require own session |
| **LRCLIB** | Lyrics Provider | Word-timed (`syllable`), millisecond-synced (`.lrc`) & plain lyrics | Free / No account |
| **JioSaavn** | Audio Provider | AAC up to 320 kbps | Free / No account |
| **TIDAL** | Audio Provider | FLAC, Hi-Res FLAC (DASH), AAC | TIDAL subscription |
| **Qobuz** | Audio Provider | FLAC up to 24-bit/192 kHz, MP3 320 kbps | Qobuz subscription |

### Local research prototype — MusicBrainz (not cataloged)

`extension/musicbrainz/` contains an experimental metadata-provider candidate using MusicBrainz Web Service 2. It is source-only: **not listed in `registry.json`, not in `dist/`, and not installable from the catalog**. Node fixture tests and a mocked QuickJS host-shim probe pass; live endpoint access, data/provenance review, and Android UAT are still pending. This candidate is not a supported or release-ready module, and it does not merge fields from other providers.

### Local research prototype — ccMixter (not cataloged)

`extension/ccmixter/` contains a local experimental audio/metadata-provider candidate. It accepts only per-item CC BY license metadata and direct ccMixter-hosted MP3/FLAC files not marked as previews; attribution is exposed only after this provider resolved the same host song to a specific upload. Attribution follows ccMixter's suggested title/artist (including a featured artist when the API supplies one), source-page link, and exact license/link format. A matching stream response now also carries an optional structured `rightsAttribution` snapshot (work, credited artists, source, license, and rights caveat) for a host that persists attribution with completed downloads; the current VoidTune host does not consume or persist that field. This is an unofficial integration; search requests send the host song's title/artist to ccMixter's public Query API, without credentials. VoidTune's Media Info metadata providers are first-success rather than field-merged, so this result can preempt other metadata or be hidden by an earlier provider. Uploader rights are not independently verified, and this is not blanket authorization for the catalog. It is deliberately **not listed in `registry.json` and not release-approved**. Offline listening requires VoidTune's completed-download flow; playback cache is not a download. The selected-upload association used by Media Info still exists only in provider-engine memory, so offline Media Info after a process restart is not guaranteed until the host consumes and persists the structured snapshot. Live Query API metadata was checked for sample uploads 670 and 18203; direct audio bytes, Range/resume, offline playback, and Android UAT remain pending. See [`tests/ccmixter-uat.md`](tests/ccmixter-uat.md) for one combined handoff checklist.

Modules resolve audio streams, lyrics, metadata, and canvas animations for VoidTune's native player engine.

## Submit your module

1. Fork this repository
2. Add your provider source to `extension/<name>/` (`manifest.json`, `provider.js`, and `icon.png`)
3. Package it into `dist/<name>.arch` with the packager (see below)
4. Add your icon image (PNG, 256x256 or 512x512) to `icon/`
5. Add an entry to `registry.json`
   - Ensure `download_url` and `icon_url` point to the raw files in this
     repository (e.g. `https://raw.githubusercontent.com/mjurran-zaba/VoidModules/main/dist/your-module.arch`)
   - Set `sha256` to the SHA-256 of the `.arch` package, in lowercase hex
6. Create a Pull Request

### Registry entry

`registry.json` follows the VoidTune/ArchiveTune extension registry specification:

```json
{
  "id": "moe.rukamori.provider.my-service",
  "name": "my-service",
  "display_name": "My Service",
  "version": "1.0.0",
  "author": "Your name",
  "description": "What the module plays, which qualities it supports, and what account it needs.",
  "download_url": "https://raw.githubusercontent.com/mjurran-zaba/VoidModules/main/dist/my-service.arch",
  "sha256": "<sha256 of dist/my-service.arch>",
  "icon_url": "https://raw.githubusercontent.com/mjurran-zaba/VoidModules/main/icon/my-service.png",
  "category": "download",
  "tags": ["my-service", "lossless"],
  "labels": ["FLAC", "Lossless"],
  "capabilities": ["searchTracks", "getTrackStreamUrl"],
  "downloads": 0,
  "updated_at": "2026-11-25T00:00:00Z"
}
```

- `id`, `version`, `author`, `description`, `labels`, and `capabilities` must
  match the packaged manifest.
- `display_name` is the name shown in the catalog. `labels` and `tags` are
  shown as quality hints, such as Hi-Res or Synced LRC.
- Supported capabilities include: `searchTracks`, `getTrackStreamUrl`, `getLyrics`, `getTrackMetadata`, `getCanvas`.

## Developing the bundled modules

Modules have reviewable source in `extension/<name>/`. Edit the source, bump its manifest version, and run:

```sh
python3 scripts/package_module.py extension/lrclib --check
python3 scripts/package_module.py extension/lrclib dist/lrclib.arch
python3 scripts/package_module.py --inspect dist/lrclib.arch
```

The packager needs Python 3.9 or newer and only its standard library. It
validates the manifest, writes the `provider.js` and icon checksums, and
reports the package SHA-256.

## License

Copyright 2026 Void Guild & contributors.
Licensed under the [GNU Lesser General Public License v3.0 only (LGPL-3.0-only)](LICENSE.md), together with the incorporated [GNU GPL v3.0 terms](COPYING.md). See [NOTICE](NOTICE.md).
