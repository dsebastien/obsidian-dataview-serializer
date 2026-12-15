# Changelog

All notable changes to this project will be documented in this file.

## [3.10.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.10.0...3.10.1) (2026-12-15)

### Bug Fixes

* **plugin:** keep the rename index between starts instead of reading the vault ([326ff2c](https://github.com/dsebastien/obsidian-dataview-serializer/commit/326ff2c5e60b887e03585c34a077be2ae0500275)), closes [#106](https://github.com/dsebastien/obsidian-dataview-serializer/issues/106)
* **plugin:** make the rename index cache safe for folders, short sessions and slow storage ([429ac19](https://github.com/dsebastien/obsidian-dataview-serializer/commit/429ac19299001e8403008933e9a7f83f82243223))

## [3.10.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.9.1...3.10.0) (2026-12-09)

### Features

* **plugin:** add progress, pauses and stop to refreshNotes ([02e0d4e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/02e0d4ec722ab1d88d20923a30e38be5cdcbf13e))

### Bug Fixes

* **plugin:** mark every unsettled note after a refresh stop ([fc769e8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/fc769e8869d2dad164d5f2d32aaa09392b8a5a85))

## [3.9.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.9.0...3.9.1) (2026-12-08)

### Bug Fixes

* **plugin:** wait for Dataview to index a note before serializing its queries ([f499cfc](https://github.com/dsebastien/obsidian-dataview-serializer/commit/f499cfc9dab7db429bb207f7e3257c00c4134321)), closes [#103](https://github.com/dsebastien/obsidian-dataview-serializer/issues/103)

## [3.9.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.8.0...3.9.0) (2026-11-24)

### Features

* **plugin:** add refreshNotes to the public API ([9ae9455](https://github.com/dsebastien/obsidian-dataview-serializer/commit/9ae945566de4aa723887e85f35d41370de3bffa1))
* **plugin:** wait for the Dataview index in refreshNotes ([6217edd](https://github.com/dsebastien/obsidian-dataview-serializer/commit/6217edd80f173b195fadf1fefccf3a125b070b84))

### Bug Fixes

* **plugin:** check every query of a refresh, count writes, settle per note ([3632447](https://github.com/dsebastien/obsidian-dataview-serializer/commit/36324472d79dacd34c6196a6dd04366ee742c0d1))
* **plugin:** make refreshNotes place, check and settle every output ([5699563](https://github.com/dsebastien/obsidian-dataview-serializer/commit/56995633162bc721816b8292cab5ccd72291e6a2))
* **plugin:** make refreshNotes report only what really holds ([46083f0](https://github.com/dsebastien/obsidian-dataview-serializer/commit/46083f0ff19e48dfab9fe57d5f4789e3ccda406a))
* **plugin:** mark every note of an unsettled last pass in refreshNotes ([1040575](https://github.com/dsebastien/obsidian-dataview-serializer/commit/1040575e0cb3b5730a499fb03d56fe08343b13d4))

## [3.8.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.7.1...3.8.0) (2026-11-15)

### Force update triggers

**Folders to force update** re-serializes your index notes after a change to any file in the vault. With the new **Force update triggers** setting, it runs only when one of the notes or folders you list (or a note inside those folders) is created, modified, renamed or moved. Notes that have nothing to do with your indexes no longer re-run their queries.

Leave the list empty and nothing changes. Triggers take the same date placeholders, such as `{{year}}`.

### Custom views with dv.view()

Serialized DataviewJS queries can now call `dv.view(path, input)`, as in Dataview. What the view renders through `dv.list()`, `dv.table()` and the other supported methods is serialized like the query's own output. A `view.css` file is not applied, and a view that builds HTML through `dv.container` has nothing to render into.

Also handy: a marker comment cannot contain `--`, but a view script can.

### Results keep updating after Dataview reloads

After Dataview was disabled and re-enabled, or updated, serialized results stopped changing until you restarted Obsidian. No more. The plugin now uses the Dataview that is loaded at that moment, and while Dataview is disabled, your notes are left untouched.

### Hide query text covers single-line DataviewJS queries

With **Hide query text** on, single-line DataviewJS queries now collapse in Live Preview, like single-line DQL queries.

Thanks to @demrom, who contributed every change in this release.

## [3.7.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.7.0...3.7.1) (2026-10-23)

### Bug Fixes

* **plugin:** ignore queries inside fenced code blocks and inline code ([3e50adb](https://github.com/dsebastien/obsidian-dataview-serializer/commit/3e50adbf078dd53edf676bffc6f4aa002e38a959)), closes [#91](https://github.com/dsebastien/obsidian-dataview-serializer/issues/91)

## [3.7.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.6.0...3.7.0) (2026-10-23)

### Features

* **plugin:** add a "Validate all queries" command and API ([e8fb3e8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/e8fb3e86132f660775a6051de9f7d52dcb3808e0)), closes [#87](https://github.com/dsebastien/obsidian-dataview-serializer/issues/87) [#88](https://github.com/dsebastien/obsidian-dataview-serializer/issues/88) [87/#88](https://github.com/87/obsidian-dataview-serializer/issues/88) [#89](https://github.com/dsebastien/obsidian-dataview-serializer/issues/89)
* **plugin:** rewrite query references when notes or folders are renamed ([a390a7b](https://github.com/dsebastien/obsidian-dataview-serializer/commit/a390a7b681c3068e9404f3e2ab56325e5f26a688)), closes [#88](https://github.com/dsebastien/obsidian-dataview-serializer/issues/88) [#87](https://github.com/dsebastien/obsidian-dataview-serializer/issues/87)

## [3.6.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.5.1...3.6.0) (2026-10-23)

### Features

* **plugin:** skip queries that reference missing notes or folders ([b14ccff](https://github.com/dsebastien/obsidian-dataview-serializer/commit/b14ccfffca6797b04bb3aa0754bdbf6dcae86219)), closes [#88](https://github.com/dsebastien/obsidian-dataview-serializer/issues/88)

## [3.5.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.5.0...3.5.1) (2026-10-14)

### Bug Fixes

* **deps:** clear the handlebars and source-map-js advisories ([c1c867b](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c1c867bf45346e3e2391e6d98438146bc66e9617))

## [3.5.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.4.0...3.5.0) (2026-10-14)

### Periodic full serialization

Index notes and MoCs whose queries read other notes no longer have to wait for you to touch them. Turn on **Periodic full serialization** in the plugin settings and every query in your folders to scan is re-serialized every X minutes (30 by default, 5 minimum).

The timer behaves like an automatic update: folders to ignore, the `dataview_serializer_ignore` flag, and manual-only queries are respected. It stays silent, and it only rewrites notes whose output actually changed. It works even with automatic updates disabled.

The setting is stored on each device and never synced. Turn it on on one device, typically your desktop, so several devices don't rewrite the same notes and cause sync conflicts.

### Folders to scan now limits "Scan and serialize all"

The **Folders to scan** setting was saved but ignored: the "Scan and serialize all Dataview queries" command always processed the whole vault. It now covers only the folders you list, or the whole vault when the list is empty. If you had folders listed there, the command will now skip notes outside them.

## [3.4.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.3.0...3.4.0) (2026-10-03)

### Hide query text also hides the result markers

With **Hide query text** on, the `SerializedQuery` start and end marker lines around each serialized result are collapsed in Live Preview too, so a serialized block shows only its output. Move the cursor onto a marker to see it again. Markers of multi-line queries stay visible.

## [3.3.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.2.0...3.3.0) (2026-10-03)

### Hide query text is on by default

New installs now start with **Hide query text** enabled: in Live Preview, single-line queries collapse to their badge and refresh button until the cursor is on the line. If you installed 3.2.0, your setting was saved as off: switch it on in the plugin settings.

## [3.2.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.1.4...3.2.0) (2026-10-03)

### Hide query text in Live Preview

Long query definitions no longer have to clutter your notes. Turn on **Hide query text** in the plugin settings and, in Live Preview, each single-line query collapses to its query type badge and refresh button.

Place the cursor on the line (arrow keys, or click just before the badge) and the full query shows again so you can edit it. Multi-line queries, Source mode and Reading view are unchanged. The setting is off by default.

## [3.1.4](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.1.3...3.1.4) (2026-09-28)

### Bug Fixes

* **plugin:** keep the support block from stacking on every settings refresh ([b86ab76](https://github.com/dsebastien/obsidian-dataview-serializer/commit/b86ab765fa0f3deb5bf2085678566cb83e81019b))
* **plugin:** lowercase the newsletter line ([c816d0e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c816d0e566254bbc36f1aae3f31176af9e1ce0be))

## [3.1.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.1.2...3.1.3) (2026-09-23)

### Bug Fixes

* **build:** exclude bun-types alongside @types/bun from the release-age gate ([380d8ae](https://github.com/dsebastien/obsidian-dataview-serializer/commit/380d8ae3c1b05f8149e0ddf662c3eae88c5fa102))
* **build:** harden the release path from the template ([0c83d1e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/0c83d1ebdf3d90a870c48bc0cd8c597337bad629))
* **build:** rebuild versions.json from the published releases ([c8282f8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c8282f8cb6c990be8b56151ee2df0a75832afb57))
* **plugin:** rename the insert query block command without losing hotkeys, and clear the source lint findings ([11bb09b](https://github.com/dsebastien/obsidian-dataview-serializer/commit/11bb09b21d6f4d798c7e190f93ad4367ad95ef19))

## [3.1.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.1.1...3.1.2) (2026-09-06)

## [3.1.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.1.0...3.1.1) (2026-09-06)

### Bug Fixes

* keep changes made by other plugins while queries are being serialized ([78881ff](https://github.com/dsebastien/obsidian-dataview-serializer/commit/78881ffe26168760d3cd9de2a7cb3dc24bd6b601))

## [3.1.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.0.1...3.1.0) (2026-08-30)

### Features

* **build:** fail the build on a lockfile the catalog review cannot parse ([36daf79](https://github.com/dsebastien/obsidian-dataview-serializer/commit/36daf798680bc7488ef23eef09550b8e58c3c54b))
* **build:** make the rule floor check that it is still wired in ([2f6f4ff](https://github.com/dsebastien/obsidian-dataview-serializer/commit/2f6f4ff6c96c54bbeed34257ee829a6c36cf17fe))
* **build:** refuse commits that loosen the rules instead of fixing the finding ([96821a0](https://github.com/dsebastien/obsidian-dataview-serializer/commit/96821a00584bb07bfba9f794740e2e29e7093837))
* **plugin:** add the {{isoyear}} path placeholder ([604f690](https://github.com/dsebastien/obsidian-dataview-serializer/commit/604f690d84f06686afa10573e8a1b4543c5562a3))

## [3.0.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/3.0.0...3.0.1) (2026-08-29)

### Bug Fixes

* **build:** move the command-id exemption out of the source file ([2401366](https://github.com/dsebastien/obsidian-dataview-serializer/commit/24013666da06a9dd5348d7a7fbc94ffe5f85b263))

## [3.0.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.15.1...3.0.0) (2026-08-28)

### ⚠ BREAKING CHANGES

* **plugin:** requires Obsidian 1.13.0 (minAppVersion bumped from 1.8.7).

`getSettingDefinitions()` replaces `display()` — all-or-nothing, so the whole
404-line tab is now declarative. Obsidian owns navigation, focus and ARIA, and
every setting name and description is indexed by the settings search.

The write path changed with it. Every control used to `produce()` a new settings
object and then call `saveSettings()`, so a failed write left memory ahead of
disk and the control showing a value that was never stored. Edits now go through
a serialized, persist-then-commit `updateSettings`: memory is swapped only after
saveData() resolves, and writes queue so each mutation derives from the previous
committed state. That matters here because adding a folder and flipping a toggle
are one click apart, and the old code would have dropped the first of two
overlapping edits.

The three folder lists become native `type: 'list'` groups, so delete comes from
the framework rather than a hand-rolled Remove button per row. `onDelete` reads
the LIVE array and resolves the entry by value before writing — the index it
receives can be stale by the time the write runs. Adding keeps its inline search
box rather than moving to the framework's `addItem` affordance, because the
point of that box is the FolderSuggest completion.

Side effects preserved and now sequenced after the write: registering and
unregistering the file-event handlers, and `setDebugMode`. The device-local
disable is deliberately NOT routed through `updateSettings` — it lives in
device-local storage and is never synced — and turning automatic updates back on
no longer resurrects handlers on a device where the plugin is switched off.

Covered by settings-write.spec.ts (13 tests: queue, rollback, validation, and
handler sequencing) plus the collection's settings guard spec. Both regressions
were checked against a deliberately broken `updateSettings` to confirm the tests
actually fail. Verified in a live vault: pane renders, folder add and delete
round-trip, an invalid link format is rejected without touching the store, all
six command ids unchanged, and data.json byte-identical afterwards.

### Features

* **plugin:** declare settings via getSettingDefinitions (Obsidian 1.13) ([da6ef4a](https://github.com/dsebastien/obsidian-dataview-serializer/commit/da6ef4a8823a9b2c74c5f26b3da1312af32a6e12))

### Bug Fixes

* **build:** lint against the catalog's ruleset, and fix what it found ([2473373](https://github.com/dsebastien/obsidian-dataview-serializer/commit/247337394ee280bca9664a3f442ec278a6f0e2e3))
* **plugin:** a failed dv.execute() must not erase the query it came from ([a94ff6c](https://github.com/dsebastien/obsidian-dataview-serializer/commit/a94ff6c0ad551dca894d7d79609a11a8886c5f08))

## [2.15.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.15.0...2.15.1) (2026-08-19)

### Bug Fixes

* **plugin:** harden the DataviewJS abandonment guard and skip reads for rejected files ([7a89a2c](https://github.com/dsebastien/obsidian-dataview-serializer/commit/7a89a2c0274c1617cbc4678254b27a02e7123c1a))
* **plugin:** keep cached editor widgets and folder index from serving stale state ([6a3267d](https://github.com/dsebastien/obsidian-dataview-serializer/commit/6a3267d4ae898f39098cdc74ffc5c0390b5ebb59))

### Performance Improvements

* **plugin:** reduce vault scans and editor rebuild cost (11 items) ([c54d121](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c54d12169343fb3487c426087678ae79ae59dc5d))

## [2.15.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.14.0...2.15.0) (2026-08-19)

### Features

* **plugin:** show what's new in a tab instead of a modal dialog ([d9e0b81](https://github.com/dsebastien/obsidian-dataview-serializer/commit/d9e0b810eeda194c8171d40d2910c731ab1a825b))

### Bug Fixes

* **logging:** restore console output when debug logging is enabled ([0faf1c6](https://github.com/dsebastien/obsidian-dataview-serializer/commit/0faf1c6eb896426405091aeae6b441b47d5b67dd)), closes [#66](https://github.com/dsebastien/obsidian-dataview-serializer/issues/66)

## [2.14.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.13.0...2.14.0) (2026-07-29)

### Features

* **plugin:** surface support CTAs everywhere users can see them ([c37f233](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c37f233c136b69147e73e1eef834e1da6ac63cb1))

### Bug Fixes

* **plugin:** keep serialized output inside callouts and blockquotes ([408c469](https://github.com/dsebastien/obsidian-dataview-serializer/commit/408c4697b6fde53a8d3f4426550685614427fc1e)), closes [#64](https://github.com/dsebastien/obsidian-dataview-serializer/issues/64)

## [2.13.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.12.0...2.13.0) (2026-07-29)

### Features

* **plugin:** aggregate what's new dialogs across simultaneously updated plugins ([6ae76c8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/6ae76c854425c293b4e692bfd159565d98f27152))

## [2.12.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.11.0...2.12.0) (2026-07-29)

### Features

* **plugin:** add Knowii community to the what's new dialog and harden it ([3d81b94](https://github.com/dsebastien/obsidian-dataview-serializer/commit/3d81b947ccb9a99154f263f4e1762155c8dd8e77))

## [2.11.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.10.0...2.11.0) (2026-07-29)

### Features

* **plugin:** add Knowii community to the what's new dialog and harden it ([8c6b173](https://github.com/dsebastien/obsidian-dataview-serializer/commit/8c6b17310708016e5a9b05b3576c975ef2c8fb7d))

## [2.10.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.9.0...2.10.0) (2026-07-29)

### Features

* **plugin:** support date placeholders in folders to force update ([3a80538](https://github.com/dsebastien/obsidian-dataview-serializer/commit/3a805384f93edee9ce9ecc46e799de3273db34e4)), closes [#65](https://github.com/dsebastien/obsidian-dataview-serializer/issues/65)

## [2.9.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.8.1...2.9.0) (2026-07-27)

### Features

* **plugin:** show a what's new dialog once after plugin updates ([562ca9b](https://github.com/dsebastien/obsidian-dataview-serializer/commit/562ca9b8851345b44267f4d89f61a0e70b55032b))

## [2.8.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.8.0...2.8.1) (2026-07-18)

### Bug Fixes

* **plugin:** remove disallowed no-explicit-any casts flagged by catalog review ([9116666](https://github.com/dsebastien/obsidian-dataview-serializer/commit/9116666a62a2b7b8728a0bb7679405cf73550bd4))

## [2.8.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.7.0...2.8.0) (2026-07-17)

### Features

* **plugin:** add device-local "disable on this device" toggle ([a3376f8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/a3376f803d44b75d6e1dc19be37b7b6d1262a142))

## [2.7.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.6.4...2.7.0) (2026-05-15)

### Features

* **all:** added a way to force ignore dataview serializer queries in a note ([561df86](https://github.com/dsebastien/obsidian-dataview-serializer/commit/561df8681d688980112280599c6731832b3fa8c5))

## [2.6.4](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.6.3...2.6.4) (2026-05-14)

## [2.6.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.6.2...2.6.3) (2026-05-13)

## [2.6.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.6.1...2.6.2) (2026-05-13)

## [2.6.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.6.0...2.6.1) (2026-04-28)

### Bug Fixes

* **plugin:** allow forced folder files to re-process after cooldown expires ([e39ca7d](https://github.com/dsebastien/obsidian-dataview-serializer/commit/e39ca7dd30ffb5929a389877725d6e0e239754e2))

## [2.6.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.5.2...2.6.0) (2026-03-27)

### Features

* **all:** fixed bug with link format setting ([f1fe8f3](https://github.com/dsebastien/obsidian-dataview-serializer/commit/f1fe8f3382e8c9f656d0a439650fc79576a423a4))
* **all:** updated workflows ([bcab7c3](https://github.com/dsebastien/obsidian-dataview-serializer/commit/bcab7c3b4901d21d72bcf870e9476977ef96b858))

## [2.5.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.5.1...2.5.2) (2026-03-10)

### Bug Fixes

* **all:** fix EOF limitation ([46e1481](https://github.com/dsebastien/obsidian-dataview-serializer/commit/46e14811798d032280cc85057a6c3af5f9c6d36d)), closes [#58](https://github.com/dsebastien/obsidian-dataview-serializer/issues/58)

## [2.5.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.5.0...2.5.1) (2026-03-10)

### Bug Fixes

* **all:** fixed bug with regex queries ([28669b6](https://github.com/dsebastien/obsidian-dataview-serializer/commit/28669b6124d1b44c50897e555de8f9ea5f09b499)), closes [#59](https://github.com/dsebastien/obsidian-dataview-serializer/issues/59)

## [2.5.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.5...2.5.0) (2026-02-21)

### Features

* **all:** added command to remove all dataview serializer queries ([77afd5e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/77afd5e9fb9f9ef18ba8bfc3dabbc29749e2c6a5))
* **all:** added validate and release scripts ([fbf5eec](https://github.com/dsebastien/obsidian-dataview-serializer/commit/fbf5eec5949a7fb174e302b55b0ada0cf8fe69a6))
* **all:** improved notes ([dad5651](https://github.com/dsebastien/obsidian-dataview-serializer/commit/dad5651fe0f82cb5722a8ab4b8e9316c876cc8f5))
* **all:** updated release ([4420257](https://github.com/dsebastien/obsidian-dataview-serializer/commit/442025752559317baa54ae3535443b6b25e706bf))
* **all:** updated scripts ([7a8fba7](https://github.com/dsebastien/obsidian-dataview-serializer/commit/7a8fba709f224747f0c37557b3789fe408b6e29d))

## [2.4.5](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.4...2.4.5) (2026-01-28)

### Bug Fixes

* **all:** removed Tailwind CSS reset to avoid side-effects ([8941c6c](https://github.com/dsebastien/obsidian-dataview-serializer/commit/8941c6cbd9d3db84931c084aaafd8775fa036908))

### Performance Improvements

* **all:** precompile regular expressions ([5e835f9](https://github.com/dsebastien/obsidian-dataview-serializer/commit/5e835f9ee23c1afa951a679c9648d1a37da3d766))
## [2.4.4](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.3...2.4.4) (2026-01-25)

### Bug Fixes

* **all:** ensure previous serialized queries are cleaned up correctly ([d23252a](https://github.com/dsebastien/obsidian-dataview-serializer/commit/d23252a53837cd25110da5e483fe4364af5495f7)), closes [#56](https://github.com/dsebastien/obsidian-dataview-serializer/issues/56)
## [2.4.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.2...2.4.3) (2026-01-25)

### Bug Fixes

* **all:** added a fix for absolute paths ignoring setting for tables ([3765e11](https://github.com/dsebastien/obsidian-dataview-serializer/commit/3765e118673933ddc9da7421991301dd8a9dd346)), closes [#55](https://github.com/dsebastien/obsidian-dataview-serializer/issues/55)
## [2.4.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.1...2.4.2) (2026-01-25)

### Features

* **all:** added support for DataviewJS queries ([dafa77c](https://github.com/dsebastien/obsidian-dataview-serializer/commit/dafa77c7556b668cb6c6f312994825213356497a))

### Bug Fixes

* **all:** removed node path module usage to fix iOS issue ([b9f23de](https://github.com/dsebastien/obsidian-dataview-serializer/commit/b9f23de83245dc1509cc025c1b540c4db73870d0))
## [2.4.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.4.0...2.4.1) (2026-01-25)

### Bug Fixes

* **all:** fixed  matching for single-line queries where there are spaces before the end marker ([9d91f81](https://github.com/dsebastien/obsidian-dataview-serializer/commit/9d91f8176ee5ff60b1ab68c1f9f30b1485039c67))
## [2.4.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.3.2...2.4.0) (2026-01-24)

### Features

* **all:** added a notice for invalid queries with the file path ([f816442](https://github.com/dsebastien/obsidian-dataview-serializer/commit/f81644235869571e77695107cca5a8048a77023f))
* **all:** added query serialization batching to improve perf ([1fb7a32](https://github.com/dsebastien/obsidian-dataview-serializer/commit/1fb7a3220582ed7c04d5c651fb5141c1ee5c49b3))
## [2.3.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.3.1...2.3.2) (2026-01-24)

### Features

* **all:** added support for alternative syntax ([9c8a30b](https://github.com/dsebastien/obsidian-dataview-serializer/commit/9c8a30b0c06fe4fc68c2186347346618492a5dbe))
* **all:** added support for inline queries ([46cce77](https://github.com/dsebastien/obsidian-dataview-serializer/commit/46cce77857033ab97e769e6990274e7d2f6f230d))
## [2.3.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.3.0...2.3.1) (2026-01-24)

### Bug Fixes

* **all:** implemented a fix for [#47](https://github.com/dsebastien/obsidian-dataview-serializer/issues/47) ([a326b40](https://github.com/dsebastien/obsidian-dataview-serializer/commit/a326b40ee907742f004a174b8d95af22694c4d45))
## [2.3.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.2.0...2.3.0) (2026-01-24)

### Features

* **all:** added support for TASK queries ([cea235e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/cea235ef4d3602e5957df3afbf3e798ee1256865))
## [2.2.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/2.0.0...2.2.0) (2026-01-24)

### Features

* **all:** added a setting to control how links are generated in serialized queries ([eb77405](https://github.com/dsebastien/obsidian-dataview-serializer/commit/eb77405dc02b4f1e7ca3b5501a8161808cbfbed0))
* **all:** added setting to add an extra new line before the end marker ([f0d7351](https://github.com/dsebastien/obsidian-dataview-serializer/commit/f0d7351e1cc47caa482d00ef0133375fd159ec3e))
* **all:** added support for converting dataview queries ([4ee933e](https://github.com/dsebastien/obsidian-dataview-serializer/commit/4ee933eeac770c1b1696fc38e54736045fbd9fa6))
* **all:** added support for multiline queries ([c151b3a](https://github.com/dsebastien/obsidian-dataview-serializer/commit/c151b3a49b4b1a6fce4fb911fae6c819df4b432f))
* **all:** improved query rendering ([83ffd35](https://github.com/dsebastien/obsidian-dataview-serializer/commit/83ffd35ed95db3470982a973385209b482133cfd))

### Bug Fixes

* **all:** fix query matching ([8a6289a](https://github.com/dsebastien/obsidian-dataview-serializer/commit/8a6289a30351a18ee37aca9e6268fcd0128e5b51)), closes [#25](https://github.com/dsebastien/obsidian-dataview-serializer/issues/25)
* **all:** fixed matching issue with idempotency checks vs initial serialized query removal ([2924d97](https://github.com/dsebastien/obsidian-dataview-serializer/commit/2924d9731e4dd87222d1bedde04db70566c0c61a))
## [2.0.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.9.0...2.0.0) (2026-01-24)

### Features

* **all:** added command to serialize queries in the current file ([4921016](https://github.com/dsebastien/obsidian-dataview-serializer/commit/4921016ab102f180759d4f26fabe6360d9ec3f0d)), closes [#48](https://github.com/dsebastien/obsidian-dataview-serializer/issues/48)
* **all:** added debug mode and error notices for invalid queries ([f362c98](https://github.com/dsebastien/obsidian-dataview-serializer/commit/f362c986f8cd01adf4811049c5ef7a8b273aa7cd))
* **all:** added support for forcing updates to specific folders ([1f39c53](https://github.com/dsebastien/obsidian-dataview-serializer/commit/1f39c5357b9f120920f937e5aacfab4408c2903e))
* **all:** added support for manual and 'once' queries ([1915517](https://github.com/dsebastien/obsidian-dataview-serializer/commit/1915517bbcada8f02633b4e56a5e00b14120fed0))
* **all:** added support for queries that disappear once serialized (ie only keep the output) ([ac431bf](https://github.com/dsebastien/obsidian-dataview-serializer/commit/ac431bf689e30c2831ad6006f657c3d813425e11))
* **all:** improved look and feel of queries ([2131c96](https://github.com/dsebastien/obsidian-dataview-serializer/commit/2131c96f1a5ac02f21bfbbc681bbc32dd4a27f6d))
* **all:** improved manual query refresh button ([3302e98](https://github.com/dsebastien/obsidian-dataview-serializer/commit/3302e98ecd23b9dc27a2f0994229d9530252d5aa))
* **all:** skip serialization of queries that would cause needless file modifications ([71eb1a8](https://github.com/dsebastien/obsidian-dataview-serializer/commit/71eb1a8d105bb8cf50b6e74ef451b793cc1ce1c0))
* **plugin:** add inline refresh button for Dataview queries ([443bf7d](https://github.com/dsebastien/obsidian-dataview-serializer/commit/443bf7de8e4562600c1396e2e1fe95882f2844cb))

### Bug Fixes

* **all:** wait for all plugins to be loaded to avoid loading this plugin before Dataview ([76f7093](https://github.com/dsebastien/obsidian-dataview-serializer/commit/76f7093f19ee169fd164d9410f09483ca875e85e)), closes [#32](https://github.com/dsebastien/obsidian-dataview-serializer/issues/32)
## [1.9.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.8.1...1.9.0) (2026-01-06)
## [1.8.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.8.0...1.8.1) (2025-08-03)
## [1.8.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.7.3...1.8.0) (2025-05-23)
## [1.7.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.7.2...1.7.3) (2025-05-23)
## [1.7.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.7.1...1.7.2) (2025-05-23)
## [1.7.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.7.0...1.7.1) (2025-05-23)
## [1.7.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.6.0...1.7.0) (2025-05-23)
## [1.6.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.5.1...1.6.0) (2025-05-23)
## [1.5.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.5.0...1.5.1) (2024-11-26)

### Reverts

* Revert "feat: Enable updates to all files, not just recently modified" ([97688c9](https://github.com/dsebastien/obsidian-dataview-serializer/commit/97688c9655d82d70c90c522f65ad9a51c3e9e567))
## [1.5.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.4.1...1.5.0) (2024-11-26)

### Features

* Enable updates to all files, not just recently modified ([35cbd62](https://github.com/dsebastien/obsidian-dataview-serializer/commit/35cbd62f4327c4755cf7b6604bac423173432f9d))
## [1.4.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.4.0...1.4.1) (2024-10-27)
## [1.4.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.3.0...1.4.0) (2024-10-09)
## [1.3.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.2.0...1.3.0) (2024-08-25)
## [1.2.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.5...1.2.0) (2024-07-04)
## [1.1.5](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.4...1.1.5) (2024-07-04)
## [1.1.4](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.3...1.1.4) (2024-06-05)
## [1.1.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.2...1.1.3) (2024-06-05)
## [1.1.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.1...1.1.2) (2024-05-23)
## [1.1.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.1.0...1.1.1) (2024-05-22)
## [1.1.0](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.5...1.1.0) (2024-05-22)
## [1.0.5](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.4...1.0.5) (2024-05-18)
## [1.0.4](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.3...1.0.4) (2024-05-16)
## [1.0.3](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.2...1.0.3) (2024-05-14)
## [1.0.2](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.1...1.0.2) (2024-05-14)
## [1.0.1](https://github.com/dsebastien/obsidian-dataview-serializer/compare/1.0.0...1.0.1) (2024-05-14)
## 1.0.0 (2024-05-13)








































