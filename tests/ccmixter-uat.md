# ccMixter combined Android UAT handoff

**Status: NOT RUN.** This is the single combined device session checklist, not a test result or legal approval. The candidate is now listed in `registry.json` as Experimental; catalog visibility is not a test result, production approval, or legal clearance.

**Scope decision:** the VoidTune host-side attribution-persistence change is deferred. The current host can still be UATed with the post-restart offline-attribution limitation recorded as a known gap; that row must not be marked as passed.

## Candidate artifact

- Import file: `artifacts/ccmixter-uat-0.1.1.arch`
- SHA-256: `f7e86a0a979ca9d66e6c07dc12d3d1f753a145592a80efa3c8bb8ad68f0c0198`
- Expected identity: `moe.rukamori.provider.ccmixter` `0.1.1`
- Required runtime features: `fetch@1`, `streamResolution@1`, `songContext@1`
- Capabilities: audio search/stream resolution, track metadata, playback-error notification
- Stream payload: `getTrackStreamUrl` adds optional structured `rightsAttribution` only when title, credited artists (including featured artist), and known duration match the host `songContext`. This is a forward-compatible proposal; the reference host below ignores it and does not persist it.
- Reference host source: ArchiveTune/VoidTune tag `v0.0.3`, commit `f45b2edb2017a5246c5cfa92835c3a64e2b8af69`, recognizes these required runtime features and capabilities. This was source inspection only; record and verify the actual installed APK.
- Live metadata fixtures: upload `670`, “I Can't Hold it Down” by Andy Sullivan, [item page](https://ccmixter.org/files/stickymcbiscuit/670), CC BY 2.5; and upload `18203`, “Cool Blue (Instrumental)” by CASchubert featuring Pete Dragotta, [item page](https://ccmixter.org/files/CASchubert/18203), CC BY 2.5. These verify API metadata shape only; neither is confirmed as a matching playable song in the host catalog, nor constitutes legal clearance.

## Before the one session

1. Have an Android build that accepts the three required runtime features and `onPlaybackError`; record the exact app version/build and Android version.
2. Identify one host-catalog track whose title, artist, and (when available) duration match an actual ccMixter Query API item with an accepted CC BY license and a direct, non-preview MP3 or FLAC. Record the ccMixter upload ID, item page, license URL/version, and file type. Do not assume the fixture above exists in the host catalog.
3. Refresh the modules catalog, verify the Experimental ccMixter v0.1.1 listing and SHA above, then explicitly install/update it. If the catalog cache has not refreshed yet, use the handoff `.arch` file. A listing or install is not UAT or rights approval.
4. Remember that searches send the host song's title/artist to the public ccMixter API; review the [ccMixter Terms](https://ccmixter.org/terms) and [Privacy Policy](https://ccmixter.org/privacy). No credentials are used by the candidate.
5. Ensure a controlled network is available for the online cases. Have a second, obviously non-matching host song ready for negative identity checks. Do not distribute/export any downloaded file as part of the test.

## Run the combined matrix

| # | Action | Pass evidence |
|---|---|---|
| 1 | Import the package; enable ccMixter. Record import/runtime diagnostics and module priority. | Import succeeds; the installed identity/version match; no unsupported feature or configuration error. |
| 2 | Play the selected exact-match host track while online. Let it play, pause/resume, seek to a middle position and near the end. | Audible, continuous audio from the selected ccMixter upload; correct MP3/FLAC format; no fallback to an unrelated result, playback error, or preview-only file. Record the item ID/source and any playback diagnostics. |
| 3 | Open Media Info → Details for that host song after successful resolution. | Attribution shows the work title and artist, a link to the exact ccMixter item page, and the exact CC BY version plus a link to that license. Note whether other metadata was hidden/preempted; the host uses first-success metadata providers, not field merging. |
| 4 | Open Media Info for the second/non-matching song and for the selected song before ccMixter has resolved it (if the flow permits). Trigger one controlled failed playback attempt if practical, then reopen Media Info. | No ccMixter attribution is shown for an unrelated song, before selection, or after playback-error cleanup. The module does not infer attribution from title/artist alone. |
| 5 | Observe network behavior during pause/seek/retry. If a network inspector or server-side request log is available, capture request and response headers for a Range request. | Record whether the source actually responds with `206 Partial Content` and a valid `Content-Range`. Smooth seeking alone is not proof of HTTP Range/resume support. If no headers/log are available, mark Range/resume **NOT VERIFIED**, not pass. |
| 6 | Use the app's explicit completed-download action for the same track. Wait until the app reports the download complete; then enable airplane mode and play the downloaded copy. | The completed download plays fully offline. A playback cache or previously buffered stream does not count. Do not export or share the file. |
| 7 | While still offline and in the same app process, open Media Info. Then force-stop/relaunch the app (still offline) and open the same Media Info again. | Record both outcomes separately. Same-process attribution may remain available while the provider engine is alive. The reference v0.0.3 host ignores the optional `rightsAttribution` stream field and does not persist the module association; after engine recreation, attribution is therefore not guaranteed. Host persistence is deferred for this trial; record the restart result as a known gap, never as a pass. |
| 8 | Restore connectivity and inspect the exact ccMixter item page and license; check for featured artists, sample/derivative credits, additional notices, and any rights claims. | Human reviewer records an explicit rights decision. CC BY metadata alone is not blanket clearance, and a passing playback test does not establish uploader authority or offline-copy rights. |

## Decision record

Record one outcome per row, plus app/build, Android device, date/time, package hash, selected host song, ccMixter upload ID, exact license URL, and evidence location. Do not include credentials or private account data.

- Android UAT: **PENDING**
- Direct audio bytes / complete MP3 or FLAC playback: **PENDING**
- HTTP Range/resume: **PENDING**
- Completed offline download and playback: **PENDING**
- Same-process offline attribution: **PENDING**
- Attribution after process restart: **KNOWN GAP / PENDING DEVICE CONFIRMATION**
- Human rights review for the specific upload and offline use: **PENDING**
- Registry listing: **EXPERIMENTAL**; production/UAT/legal approval: **NOT GRANTED**

## Known integration boundary

The inspected VoidTune v0.0.3 `ModuleRuntime.stream` decodes known stream fields into `ModuleStream` and drops unrecognized properties; its `ModuleDownloadRepository` persists the selected module/stream/source IDs and standard track metadata, not arbitrary license attribution. The candidate now emits an optional `rightsAttribution` object alongside the exact stream result (only after host-song title/artist/known-duration checks, including featured-artist credit). The v0.0.3 host ignores that field, and this candidate's `runtime: archivetune` cannot use extension-runtime storage. Durable offline attribution still needs a host contract/UI change before it can be promised. A minimal host-side change is to validate and retain the bounded structured field on `ModuleAudioSelection`, persist it in the completed-download binding with backwards-compatible handling for existing records, and render it in a dedicated offline Media Info section rather than the first-success metadata-provider chain. Tests should cover selection identity, malformed/oversized payloads, old records, completed-only persistence, deletion, offline rendering, and process recreation. The host-side change is intentionally deferred for this trial; the candidate can be device-tested only with this known limitation recorded. This repository contains no VoidTune core/Kotlin changes.
