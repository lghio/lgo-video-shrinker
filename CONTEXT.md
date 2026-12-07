# LGO Video Shrinker — Project Context

## What this app is

A Windows desktop application to recursively scan folders for large video files (`.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`), compress them into `.mp4` using FFmpeg (with automatic H.264 & H.265/HEVC hardware encoder detection: NVIDIA NVENC, Intel QuickSync, AMD AMF, or CPU `libx264`/`libx265`), monitor real-time progress, speed, ETA, and server logs in a split-pane UI, and safely move original files to the Windows Recycle Bin once compressed.

The UI is available in English (default) and French; the language is chosen in Settings → Language.

## Stack

| Layer | Choice |
|---|---|
| Desktop Framework | Tauri v2 (Rust backend in `src-tauri/` + native Windows WebView2) |
| Frontend | HTML5 + Vanilla JS (modules ES) + custom CSS design system (RGAA / WCAG 2.1 AA palette) bundled with Vite (`src/` $\rightarrow$ `src-tauri/target/frontend-dist/`). Bootstrap is no longer used. |
| Frontend–Backend IPC | `@tauri-apps/api` (`invoke` commands + `emit`/`listen` events) |
| Video Processing | Static `ffmpeg` & `ffprobe` Tauri sidecar binaries (`src-tauri/binaries/`) via `tokio::process::Command` |
| Folder Picker & Shell | `@tauri-apps/plugin-dialog` & `@tauri-apps/plugin-opener` |
| Recycle Bin Deletion | Rust `trash` crate (native Windows Shell Recycle Bin API) |
| Automatic Updates | `tauri-plugin-updater` + `tauri-plugin-process` + Minisign-signed GitHub Releases (`latest.json`) |
| Installer | Windows NSIS (`currentUser` install mode, passive updater mode) |

## Project structure

```text
lgo-video-shrinker/
├── .github/
│   ├── agents/                        # Custom Copilot agents aligned with Tauri v2 + auto-update
│   │   ├── deployment.agent.md        # Git/GitHub release, signing keys, CI/CD & auto-update delivery specialist
│   │   ├── developer.agent.md         # Implementation & bug-fix specialist (Rust/Tauri, Vite/JS)
│   │   ├── orchestrator.agent.md      # Delivery coordinator across PM, Developer, QA, and Deployment
│   │   ├── product-manager.agent.md   # Requirements, user stories, and acceptance criteria specialist
│   │   └── qa.agent.md                # Non-regression testing (TNR) and verification specialist
│   ├── copilot-instructions.md        # Repository-wide Copilot rules and security constraints
│   ├── prompts/
│   │   └── caveman.prompt.md          # Optional concise-response prompt
│   ├── skills/
│   │   └── update-context/
│   │       └── SKILL.md               # Skill to synchronize CONTEXT.md and CHANGELOG.md
│   └── workflows/
│       └── release.yml                # GitHub Actions CI/CD (TNR gate, bilingual notes from whatsNew.js, signed NSIS release & latest.json)
├── PLAN/
│   ├── V1-1-to-tauri.md               # Completed migration plan from Python/Electron to Tauri v2 + auto-update
│   ├── v2.md                          # Completed product & technical roadmap v1.1.0 -> v2.0.0 (18/18 tasks across 5 phases)
│   ├── V3.md                          # v3.0.0 plan: left-menu UI, compact table, FFmpeg compression profiles, deletion confirmation popup, RGAA (T1-T15)
│   ├── maquette-ui-v3/
│   │   └── index.html                 # Non-functional HTML mockup of the v3 UI (reference for layout/labels/colors; deep links #settings, #updates, #profile-new, #delete, #palette)
│   └── maquette-cut/
│       └── index.html                 # Non-functional mockup of the "Couper une vidéo" screen (4 states: empty / edit / busy / done; interactive timeline)
├── scripts/
│   ├── release.ps1                    # Pre-release Git/TNR check (--lib), UTF-8 SemVer version bump, commit, git tag, push & GH Actions watcher
│   └── setup-updater-keys.ps1         # Generates Minisign keypair, updates tauri.conf.json pubkey & sets GH secret
├── tests/
│   ├── profiles.test.mjs              # Node test runner (`node --test`): profile migration/validation rules and SemVer comparison (16 tests; forces the French language since it asserts French labels)
│   ├── i18n.test.mjs                  # Node tests for i18n: default EN, language switch/persistence, plurals, EN/FR key & `{param}` parity, every key used in index.html/modules exists, localized profile messages/names
│   ├── cut.test.mjs                   # Node tests for cutMath.js (time format/parse, bounds, keyboard step, size estimate) and cut.* i18n keys (7 tests)
│   ├── scanExclusions.test.mjs        # Exclusion defaults, persistence, Windows path validation and storage failures
│   └── whatsNew.test.mjs              # Bilingual release-note completeness and version ordering
├── src/                               # Tauri v2 + Vite frontend source
│   ├── index.html                     # UI v3 written in English (default) and translated at runtime via `data-i18n*` attributes: left nav + screens (Compress, Cut, Settings incl. Language and scan exclusions, Updates, Changelog, About), sticky zones, video table, batch action bar, profile & delete <dialog>s, collapsed log panel
│   ├── css/
│   │   └── style.css                  # Design tokens (RGAA palette), nav, sticky zones, compact table, buttons/badges/chips, dialogs, toasts, log panel, responsive rules (900 px / 700 px height)
│   └── js/
│       ├── main.js                    # Tauri IPC orchestration: scan (progress/cancel), compression single/batch (profile frozen at batch start), progress/ETA, taskbar & notifications, Smart Skip, delete flow, drag & drop, menu://action
│       ├── i18n.js                    # i18n engine: `t(key, params)`, `tn()` plurals, `applyTranslations()` (data-i18n / data-i18n-html / data-i18n-attr), `getLanguage/setLanguage` (localStorage `uiLanguage`, default `en`), `onLanguageChange` hooks, `getLocale`
│       ├── messages.js                # Message catalogue: each key → [EN, FR] (`.one`/`.other` plural keys, `{param}` placeholders)
│       ├── router.js                  # 6-screen router (compress, cut, settings, updates, changelog, about; aria-current, focus management)
│       ├── cut.js                     # "Couper une vidéo" screen: load/probe video, timeline (pointer + keyboard), <video> preview or FFmpeg still-frame fallback, keyframe snap hint, start_cut/cancel_cut, cut://event progress, optional trash of original, drop via `cut:drop`
│       ├── cutMath.js                 # Pure helpers (formatTime/parseTime, withStart/withEnd min-duration clamp, keyboardStep, estimateSize) — testable with node --test
│       ├── profiles.js                # Compression profile model: localStorage storage, validation, legacy migration (seedFromLegacy), default/last-used profile
│       ├── profilesUi.js              # Settings profile table + New/Edit/Duplicate dialog, live FFmpeg command preview (preview_ffmpeg_command)
│       ├── videoTable.js              # Compact video table rendering (8 row states, per-row actions, filter/sort/search, select-all)
│       ├── deleteDialog.js            # Confirmation <dialog> listing originals before Recycle Bin deletion (initial focus on Annuler)
│       ├── scanCriteria.js            # Scan criteria zone: directory, recents, min size, format chips (scanFormats), dirty hint
│       ├── settings.js                # Settings screen: GPU card, default scan options and excluded folders, post-compression options
│       ├── hardware.js                # GPU/encoder info display and probe_hardware action
│       ├── updater.js                 # Updates screen: check()/get_latest_release_info, download/install/relaunch, menu badge
│       ├── changelog.js               # "What's new" screen rendering (from whatsNew.js)
│       ├── whatsNew.js                # User-facing bilingual release notes (marketing tone, no jargon)
│       ├── lifetime.js                # Cumulative lifetime savings (localStorage)
│       ├── logs.js                    # Collapsible/resizable log panel (collapsed by default)
│       ├── prefs.js                   # Misc localStorage preferences (rename default, formats, scan exclusions…)
│       ├── semver.js                  # SemVer comparison helper
│       ├── ui.js                      # Toasts and generic confirm dialog
│       └── utils.js                   # Shared helpers (formatting, DOM)
├── src-tauri/                         # Tauri v2 Rust backend
│   ├── Cargo.toml                     # Rust dependencies (tauri v2, dialog, opener, process, updater, tokio, walkdir, trash, reqwest[rustls] + rustls[ring])
│   ├── Cargo.lock                     # Locked Rust dependencies and app version
│   ├── build.rs                       # Tauri build script
│   ├── tauri.conf.json                # Window (1400x900, min 900x600), NSIS currentUser bundle, sidecars, updater endpoint & pubkey
│   ├── capabilities/
│   │   └── default.json               # Tauri v2 permissions (core, window progress/attention, dialog, opener, process, updater)
│   ├── gen/schemas/                   # Generated Tauri ACL and platform schemas
│   ├── binaries/                      # Bundled Windows x64 sidecars (gitignored; auto-downloaded in CI)
│   │   ├── ffmpeg-x86_64-pc-windows-msvc.exe
│   │   └── ffprobe-x86_64-pc-windows-msvc.exe
│   ├── icons/                         # Application icons (32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico)
│   └── src/
│       ├── main.rs                    # Binary entry point
│       ├── lib.rs                     # Tauri builder, native menu built by `build_menu(language)` (menu://action) + `set_menu_language` command, get_app_info & probe_hardware (updates AppState), command registration, exit cleanup hook
│       ├── state.rs                   # AppState (hardware: RwLock<HardwareInfo> with hardware_snapshot()/update_hardware(), scan_cancelled, set_prevent_sleep, active_processes with run_id & cleanup)
│       ├── logger.rs                  # Emits server://log events to the frontend log panel
│       ├── profile.rs                 # CompressionProfile (serde camelCase), strict validation, extraArgs tokenizer & guard-rails (no shell), build_ffmpeg_args_from_profile + tests
│       ├── updates.rs                 # get_latest_release_info: reads GitHub releases latest.json (redirects, 10 s timeout) + tests
│       ├── scanner.rs                 # Parallel multi-format scanner with extension and directory exclusions, `extension` field, scan://progress, cancel_scan, OneDrive Cloud-only, low-bitrate & AAC passthrough detection, long paths + tests
│       ├── compressor.rs              # GPU/HW encoder probe, legacy preset builder (tests only), start_compression(profile), preview_ffmpeg_command, early cancel registration (stop during ffprobe), output-collision check, progress/speed/ETA parser, Smart Skip, cancellation + unit/E2E tests
│       ├── cutter.rs                  # Lossless cut (`-c copy`): probe_cut_video, snap_to_keyframe, extract_preview_frame, suggest_cut_output, start_cut (cut://event, single active cut, temp file + non-overwriting `_cut` name), cancel_cut/cancel_active_cut + unit/E2E tests
│       └── files.rs                   # Native folder dialog, Recycle Bin deletion (single/batch) + non-overwriting rename of _compressed.mp4 to <stem>.mp4 + tests
├── .gitignore                         # Excludes target/, node_modules/, binaries/*.exe, and *.key
├── package.json                       # Root Vite + Tauri CLI, TNR scripts (test / test:tnr [build + test:js + cargo --lib] / test:js / test:rust / clean) & frontend dependencies; version 3.1.3
├── package-lock.json                  # Locked frontend dependencies and app version
├── vite.config.js                     # Vite bundler configuration (root: src, outDir: ../src-tauri/target/frontend-dist, port: 1420)
├── STACK.md                           # Tauri v2 + auto-update architecture specification
├── README.md                          # Currently empty
├── UPDATE.md                          # Notes on the PowerShell release command
├── CHANGELOG.md                       # Chronological change history (source for latest changes)
└── CONTEXT.md                         # Architecture and current implementation context
```

## Latest changes

See [CHANGELOG.md](./CHANGELOG.md) for the chronological history of changes.

## Key implementation decisions

### Hardware Encoder Detection & Quality Presets (H.264 & H.265/HEVC)
- At startup (and on demand via `probe_hardware`), the backend probes the GPU model (`detect_nvidia_gpu_name` via `nvidia-smi` with Windows CIM fallback) and tests candidate H.264 and H.265/HEVC encoders against a `0.1s` `256x256` null video (`-f lavfi -i nullsrc=s=256x256:d=0.1`, avoiding NVENC's minimum resolution rejection on `64x64`) with `CREATE_NO_WINDOW` (`0x08000000` on Windows) in priority order:
  1. `h264_nvenc` / `hevc_nvenc` (NVIDIA GPU / RTX)
  2. `h264_qsv` / `hevc_qsv` (Intel QuickSync)
  3. `h264_amf` / `hevc_amf` (AMD GPU)
  4. Fallback: `libx264` / `libx265` (CPU with `-threads 0`)
- Three user-selectable quality modes (`low` / Rapide, `medium` / Équilibré [default], `high` / Lent) and two codecs (`h264` [default], `hevc` with `-tag:v hvc1` for native Windows/macOS/iOS playback):
  - **Resolution scaling**:
    - `low`: `scale=480:-2,format=yuv420p`
    - `medium`: `scale=1280:-2,format=yuv420p`
    - `high`: `format=yuv420p` (preserves original resolution)
  - **H.264 encoder-specific quality & preset flags**:
    - `libx264`: `-preset fast|fast|medium -crf 28|23|20 -threads 0`
    - `h264_nvenc`: `-hwaccel auto` (before `-i`) + `-preset p4|p4|p5 -tune hq -rc vbr -cq 32|26|22 -b:v 0 -multipass qres -spatial-aq 1 -temporal-aq 1`
    - `h264_qsv`: `-preset faster|faster|medium -global_quality 32|26|22`
    - `h264_amf`: `-quality speed|speed|balanced -qp_i 32|26|22 -qp_p 32|26|22`
  - **H.265 / HEVC encoder-specific quality & preset flags**:
    - `libx265`: `-preset fast|fast|medium -crf 30|25|22 -tag:v hvc1 -threads 0`
    - `hevc_nvenc`: `-hwaccel auto` (before `-i`) + `-preset p4|p4|p5 -tune hq -rc vbr -cq 34|28|24 -b:v 0 -multipass qres -spatial-aq 1 -temporal-aq 1 -tag:v hvc1`
    - `hevc_qsv`: `-preset faster|faster|medium -global_quality 34|28|24 -tag:v hvc1`
    - `hevc_amf`: `-quality speed|speed|balanced -qp_i 34|28|24 -qp_p 34|28|24 -tag:v hvc1`
  - **Common audio/container flags**: `-c:a copy` when `can_passthrough_audio` detects an existing AAC stream with `1..=2` channels and `bit_rate <= 135_000` bps ($\le \sim 128\text{ kbps}$); otherwise `-ac 2 -c:a aac -b:a 128k`. Always includes `-map_metadata 0 -pix_fmt yuv420p -movflags +faststart -progress pipe:2 -y`.

### Windows Long Paths (`> 260` characters)
- `normalize_path()` strips stray surrounding quotes, normalizes path separators, and prefixes paths longer than 240 characters on Windows with `\\?\` (extended-length path syntax).
- Directory traversal runs with the `\\?\` prefix so deeply nested OneDrive folders never fail with `FileNotFoundError`.
- Display and relative paths strip the `\\?\` prefix (`strip_long_prefix()` in Python, `dunce::simplified` in Rust).

### Parallel Multi-Format Scan, OneDrive Cloud-Only Protection & Low-Bitrate Detection
- Supported source extensions (`ALLOWED_VIDEO_EXTENSIONS`): `.mp4`, `.mov`, `.mkv`, `.avi`, `.webm` (excluding `*_compressed.mp4` and `*.tmp.mp4`).
- Two-phase scan (`scan_directory_with_progress` in `src-tauri/src/scanner.rs`):
  1. Fast `WalkDir` traversal collecting candidate video paths, NTFS file sizes, and Windows file attributes.
  2. Bounded thread-pool (`MAX_SCAN_WORKERS = 6` via `std::thread::scope`) running `ffprobe` in parallel, emitting `scan://progress` (`{ current, total, current_file }`) after each file, and checking `state.scan_cancelled` (`cancel_scan` command).
- **Scan folder exclusions**: Settings stores `scanExcludedDirectories` in localStorage. An absent preference defaults to `$Recycle.Bin`, matching the exact directory name case-insensitively on every drive; an explicitly empty list disables all exclusions. Users can add absolute folder paths and remove or restore the default. `scan_videos` receives `excludedDirectories` and prunes excluded paths, including a selected root, before candidate collection and `ffprobe`. Windows path matching handles component boundaries and long/UNC prefixes without resolving alternate paths through junctions or aliases. Changes apply to the next scan.
- **OneDrive Cloud-only detection (`is_cloud_only_attributes`)**: Inspects Windows NTFS attributes `FILE_ATTRIBUTE_OFFLINE` (`0x00001000`), `FILE_ATTRIBUTE_RECALL_ON_OPEN` (`0x00040000`), and `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (`0x00400000`). Cloud-only files skip `ffprobe` during scan so OneDrive never auto-downloads them, display a `☁️ OneDrive (En ligne uniquement)` badge, and are unchecked by default.
- **Low-bitrate detection (`is_low_bitrate_video`)**: Videos with bitrate `< 1.5 Mbps` (`< 800 kbps` if width $\le 640$) are flagged with `⚠️ Déjà optimisé (bitrate bas)` and unchecked by default.

### Real-Time Progress, Speed, ETA, Smart Skip, Atomic Temp Files & Sleep Prevention
- Compression writes to `<stem>_compressed.tmp.mp4` in the same directory as the source video and always outputs `<stem>_compressed.mp4`.
- Total duration is read beforehand via `ffprobe` (`format.duration`).
- While `ffmpeg` runs with `-progress pipe:2`, `stderr` is parsed for `out_time_ms=(\d+)` (microseconds) and `speed=\s*([\d.]+)x`. Progress updates (`progress`, `current_time`, `speed`, `eta_seconds`) are emitted whenever progress advances by $\ge 0.5\%$.
- **Windows Sleep Prevention (`set_prevent_sleep`)**: Calls `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` while at least one FFmpeg process is active in `state.active_processes`, and restores `SetThreadExecutionState(ES_CONTINUOUS)` as soon as `active_processes` becomes empty.
- **Smart Skip Anti-Inflation (`should_skip_inflated_output`)**: When `ffmpeg` exits with code `0`, if `<stem>_compressed.tmp.mp4` is $\ge$ the original file size in bytes, the temporary file is deleted immediately, the original file is kept untouched, and `status: "skipped_no_gain"` is emitted.
- Otherwise, `<stem>_compressed.tmp.mp4` is atomically renamed to `<stem>_compressed.mp4`, and `preserve_file_timestamps` copies the source file's modification (`mtime`) and Windows creation (`created`) dates onto `<stem>_compressed.mp4` so chronological sorting in Windows Explorer and OneDrive is preserved.
- **Windows Taskbar Progress & Notifications**: The frontend updates the Windows taskbar icon progress (`getCurrentWindow().setProgressBar`, `core:window:allow-set-progress-bar`) during single and batch compression, resets it (`ProgressBarStatus.None`) when finished or cancelled, and alerts the user at the end of a batch via `requestUserAttention` (`core:window:allow-request-user-attention`) and the desktop `Notification` API.
- **Cumulative Lifetime Compression History (`lifetimeCompressionStats`)**: Persisted in `localStorage` across sessions and displayed in `#statsCard` (`#lifetimeStatsBadge`) and `#aboutModal` (`#resetLifetimeStatsBtn`).
- If `ffmpeg` fails, is stopped by the user, or the app closes, the active child process is terminated and `<stem>_compressed.tmp.mp4` is deleted immediately so partial files are never mistaken for completed compressions.

### Native Menu & About / Changelog Screens
- The native Windows Tauri menu (`Menu / Aide`) emits `menu://action` (`about`, `changelog`, `probe_gpu`) and the frontend navigates to the matching screen (`probe_gpu` → Paramètres + detection). The former top UI bar and modals are replaced by left-menu screens:
  - **À propos**: version, description, stack, GitHub link, cumulative savings (GB, videos, % reduction).
  - **Changelog** screen (labelled **What's new** / **Nouveautés**): consumer-facing, jargon-free, bilingual release notes rendered by `changelog.js` from `src/js/whatsNew.js` (one entry per published version, `{ version, date, title{en,fr}, items[{icon,en,fr}] }`, newest first; checked by `tests/whatsNew.test.mjs`). The release workflow selects the entry matching `tauri.conf.json` and publishes it to GitHub and `latest.json`; it fails if the entry is missing. **Add an entry there for every release.** `CHANGELOG.md` stays the developer-only technical log and is no longer displayed in the UI (still embedded in `get_app_info.changelog_markdown`, unused by the frontend).

### Safe Deletion via Windows Recycle Bin & Optional Original Filename Replacement
- Single deletion and batch deletion strictly validate (`validate_video_for_deletion`) that:
  1. The path is non-empty and exists on disk.
  2. The file extension belongs to the allowed video formats (`.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`, case-insensitive).
- Files are never permanently unlinked; they are sent to the **Windows Recycle Bin** (`trash::delete` in Rust).
- When `rename_compressed` is enabled (`true`), after `trash::delete` succeeds on the original video, `<stem>_compressed.mp4` is automatically renamed to `<stem>.mp4` (`rename_compressed_to_original` in `src-tauri/src/files.rs`) so directory filenames and shortcuts remain clean and consistent with the `.mp4` container.
- In the frontend UI, the **"🗑️ Supprimer l'original"** row button and the **"♻️ Supprimer les originaux (n)"** batch button always open a confirmation `<dialog>` (`deleteDialog.js`) listing every file (name, full path, size), total GB, an ignored-files notice, and the rename checkbox. Initial focus is on **Annuler**. No code path calls `delete_file`/`delete_batch` without it. Only originals whose `_compressed.mp4` exists (status `done`) are eligible.
- `rename_compressed_to_original` never overwrites: if `<stem>.mp4` already exists (e.g. `foo.mkv` + `foo.mp4`), the rename is skipped with a French warning appended to the response `message` (`renamed_to: null`) and the deletion stays `success`.
- `start_compression` refuses (French error + `status:"error"`) when `<stem>_compressed.mp4` already exists and another video of the same folder shares the same base name (`check_output_collision`).

### Frontend v3 Layout (left menu, sticky zones, compact table)
- Shell: left `<nav>` (**Compresser mes vidéos** → **Couper une vidéo** [badge Nouveau] → **Paramètres** → **Vérifier les mises à jour** [badge when an update exists] → separator → **Changelog** → **À propos**), central `<main>` showing one screen at a time (`router.js`), right log panel **collapsed by default** (`#logPanel`, width persisted under `logPanelWidth`). Bootstrap and the old top menu bar / About / Changelog / Batch-Delete modals were removed. The native menu (`menu://action`) now navigates to screens.
- Screen *Compresser mes vidéos*: sticky zone 1 (directory + Parcourir + recents + **Scanner à nouveau**, min size, format chips `.mp4 .mkv .mov .avi .webm` with counts, "critères modifiés" hint), sticky zone 2 (videos found, total size, ~50 % potential saving), one-line list toolbar (select all / deselect / "☑ À compresser" / search / status filter / sort), compact `<table>` (Fichier · Taille · Statut · Actions; 8 states: todo, progress, done, warn, cloud, skipped, error, deleted) and a sticky bottom batch bar (**Profil** select + ⚙️, **Compresser la sélection (n)**, **Supprimer les originaux (n)**). Below 700 px height the sticky zones scroll with the page; below 1100 px widths rows/buttons compact.
- RGAA / WCAG 2.1 AA: palette tokens in `style.css` (all text ≥ 4.5:1, controls ≥ 3:1), no information by colour alone (icon + text), visible 3 px focus, skip link, `aria-current`, labelled fields, `<table>` with caption/`th scope`, `role="status"`/`aria-live` counters, icon buttons with file-specific `aria-label`.
- Scans are refused while a compression is running (video indexes would shift).

### Compression Profiles (replace the old Rapide/Équilibré/Lent + codec selector)
- Profiles are user-managed in **Paramètres** (no built-in/frozen profile). Stored in `localStorage`: `compressionProfiles` (`{version:1, profiles:[…]}`), `defaultProfileId`, `lastUsedProfileId`, `scanFormats`. First launch seeds *Rapide* (h264/480/CRF 28/fast), *Équilibré* (h264/1280/23/fast, default) and *Lent* (h264/origin/20/medium) as ordinary profiles (+ *Équilibré HEVC* if legacy `selectedVideoCodec` was `hevc`). The default profile and the last remaining profile cannot be deleted; names are unique (case-insensitive, ≤ 40 chars).
- `CompressionProfile` (camelCase): `id`, `name`, `codec` (`h264|hevc`), `maxWidth` (`0|480|1280|1920`), `crf` (18–34), `preset` (`fast|medium|slow`), `audio` (`auto|aac128|aac192`), `encoder` (`auto|cpu`), `extraArgs` (≤ 500 chars). Validated strictly in Rust (`profile.rs`) — never trust the frontend.
- FFmpeg mapping (`build_ffmpeg_args_from_profile`): `-vf scale='min(W,iw)':-2,format=yuv420p` (never upscales; `0` → `format=yuv420p`); software encoders use `-crf`, hardware encoders use `crf + 3` (NVENC `-cq`, QSV `-global_quality`, AMF `-qp_i/-qp_p`); presets fast/medium/slow → libx26x `fast/medium/slow`, NVENC `p4/p5/p6`, QSV `faster/medium/slow`, AMF `speed/balanced/quality`; HEVC adds `-tag:v hvc1`; `-hwaccel auto` only for NVENC; audio `auto` = `-c:a copy` when passthrough is possible else AAC 128k; `encoder: cpu` forces `libx264/libx265`; in `auto` mode a detected encoder that does not match the profile codec falls back to CPU. Always `-map_metadata 0 -pix_fmt yuv420p -movflags +faststart -progress pipe:2 -y`.
- `extraArgs` (free arguments, v1 decision): tokenised with quotes **without any shell**, appended after generated args and before the output path. Rejected: input/output/process options (`-i -y -n -f -map -progress -filter_complex -passlogfile -report -protocol_whitelist…`), options already driven by the profile (`-vf -c:v -crf -preset -b:v -cq -tag:v -c:a -b:a -pix_fmt -movflags -hwaccel…`), tokens that look like paths/URLs/schemes/file names, control characters, orphan values.
- **Same profile for the whole batch**: the selected profile is frozen when the batch starts (changing the selector mid-batch does not affect it). The legacy `build_ffmpeg_args_with_options` is kept for tests only (legacy +4/+3/+2 mapping, unbounded scale).
- Cancellation: `start_compression` registers its entry in `active_processes` (with a `run_id`) before ffprobe, so `stop_compression` succeeds during the ffprobe phase and prevents ffmpeg from spawning; a stale run can no longer remove a newer run's entry.

### GPU State & Updates Screen
- `AppState.hardware` is a `RwLock<HardwareInfo>`; `probe_hardware` ("Détecter GPU RTX" in Paramètres) now updates it so subsequent compressions use the re-detected encoder (never hold the lock during encoding).
- `get_latest_release_info` reads `https://github.com/lghio/lgo-video-shrinker/releases/latest/download/latest.json` (same endpoint as the updater) because `check()` returns `null` when up to date. The *Mises à jour* screen shows installed vs latest version, publication date, repo link, and Install & relaunch; the startup auto-check remains.

### Automatic Updates (Tauri v2 Target)
- Configured via `tauri-plugin-updater` checking GitHub Releases (`latest.json`).
- Update artifacts are cryptographically signed with a Minisign keypair (`pubkey` in `src-tauri/tauri.conf.json`, `TAURI_SIGNING_PRIVATE_KEY` in GitHub Secrets).
- On startup, the app checks for updates in the background; the result appears as a badge on the **Vérifier les mises à jour** menu entry and a toast, with one-click download, install, and relaunch from that screen (`@tauri-apps/plugin-process`).

### Lossless Video Cut (screen "Couper une vidéo")
- Backend `src-tauri/src/cutter.rs`. FFmpeg args (`build_cut_args`): `-ss <start>` **before** `-i` (fast seek), `-t <end-start>`, `-map 0:v -map 0:a?` (+ `-map 0:s?` for mkv/webm), `-c copy -map_metadata 0 -avoid_negative_ts make_zero`, `-movflags +faststart` for mp4/mov, `-progress pipe:2`. No re-encoding: the start snaps back to the previous keyframe (`snap_to_keyframe` reads packets with `ffprobe -read_intervals` over the 60 s before the start and reports the real start in the UI); the end is packet-accurate.
- Output: same folder (or chosen folder) and same extension, `<stem>_cut.<ext>` → `_cut (2)`… (`unique_cut_path`, never overwrites; recomputed right before the final rename since Windows `rename` would overwrite). Written as `<name>_cut.tmp.<ext>` first; removed on cancel/error/app close (`cancel_active_cut` called from the window-close hook). One cut at a time (static `ACTIVE` guard, not part of `AppState`).
- Minimum kept duration 0.5 s (`MIN_KEPT_SECONDS` in `cutMath.js`, checked again in `start_cut`).
- Preview uses the Tauri asset protocol (`protocol-asset` feature + `app.security.assetProtocol.enable`, empty static scope): `probe_cut_video` allows only the opened file via `asset_protocol_scope().allow_file`. If WebView2 cannot decode the file (mkv/avi/HEVC…), the screen shows a notice and stays usable through the time fields.
- Live scrubbing (VLC-like): `bindDrag` in `cut.js` is used on the track and on both handles (pointer capture, `s.scrubbing` flag, video paused while dragging and resumed on release if it was playing). Dragging a handle also moves the playhead to it. `requestSeek` keeps a single seek in flight (`seekPending` replayed on `seeked`); `timeupdate` is ignored while scrubbing/seeking so the playhead does not jump back. The playhead (`.cut-playhead`, black triangle + line with white outline, z-index above handles) extends above the track; handle labels sit higher (`.cut-handle-lbl`).
- Still-frame fallback: when `<video>` cannot decode the file (HEVC without the Windows HEVC extension, mkv/avi…), `cut.js` `setFrameMode(true)` hides the player and shows `#cutFrame`; `requestSeek` then calls `extract_preview_frame` (one request in flight, last requested time replayed). Triggers: HEVC + `canPlayType` empty, `<video>` `error`, `videoWidth === 0`, or not loaded after 6 s. Play / "Preview the cut" are disabled in this mode.
- "Send original to Recycle Bin" is optional (unchecked by default) and reuses `delete_file` after a successful cut.

### Systematic Non-Regression Testing (TNR Gates)
- `npm test` (`npm run test:tnr` in `package.json`) chains the Vite frontend build (`npm run build`), the JS tests (`npm run test:js`, `node --test tests/`, 30 tests, all passing) and the full Rust library unit & E2E test suite (`cargo test --manifest-path src-tauri/Cargo.toml --lib`, 88 tests covering lossless cut (args, keyframe parsing, non-overwriting names, E2E), Windows long paths, `*_compressed.mp4` exclusion, multi-format scanning & extension filter, parallel `ffprobe` & cancellation, OneDrive Cloud-only detection, low-bitrate & Smart Skip anti-inflation, Smart Audio Passthrough, timestamp & `-map_metadata 0` preservation, profile → FFmpeg mapping (codec × encoder × preset), profile & `extraArgs` validation, command preview, speed/ETA parsing, sleep prevention, GPU/RTX probing & re-detection, cancellation during ffprobe, output collision & non-overwriting rename, `latest.json` parsing, synthetic video E2E compression on `libx264`, `h264_nvenc`, `hevc_nvenc` (`hvc1`), and Recycle Bin deletion/renaming).
- `scripts/release.ps1` enforces a clean Git working tree, verifies the target tag does not exist, and executes the full TNR gate before modifying any version files or creating a release tag.
- `.github/workflows/release.yml` runs the full TNR suite on `windows-latest` right after downloading the static `ffmpeg`/`ffprobe` sidecars and before building/publishing the NSIS installer and `latest.json`.

## API & IPC Mapping Reference

| Feature | Tauri v2 Command / Event (`src-tauri/`) |
|---|---|
| App, GPU & Changelog info | `invoke('get_app_info')` $\rightarrow$ `{ version, hw_encoder, hw_encoder_hevc, gpu_name, is_rtx, default_directory, changelog_markdown }` |
| Re-probe GPU & HW encoders | `invoke('probe_hardware')` $\rightarrow$ `AppInfoResponse` (also updates `AppState.hardware`) |
| Latest published release | `invoke('get_latest_release_info')` $\rightarrow$ `{ version, pub_date, notes }` |
| Choose folder | `invoke('browse_directory')` / `@tauri-apps/plugin-dialog` `open({ directory: true })` |
| Scan directory (parallel) | `invoke('scan_videos', { directory, minSizeGb, extensions, excludedDirectories })` + `listen('scan://progress')` (videos carry `extension`) |
| Cancel active scan | `invoke('cancel_scan')` |
| Start compression | `invoke('start_compression', { videoIndex, inputPath, profile })` + `listen('compression://event')` |
| Preview FFmpeg command | `invoke('preview_ffmpeg_command', { profile })` $\rightarrow$ `string` (also validates `extraArgs`) |
| Stop compression | `invoke('stop_compression', { videoIndex })` |
| Cleanup all compressions | `invoke('cleanup_all_compressions')` |
| Delete single original | `invoke('delete_file', { filePath, renameCompressed })` |
| Delete batch originals | `invoke('delete_batch', { filePaths, renameCompressed })` |
| Reveal in Explorer | `invoke('open_folder', { filePath })` |
| Play in default player | `invoke('play_video', { filePath })` |
| Probe a video for cutting | `invoke('probe_cut_video', { filePath })` $\rightarrow$ `{ path, file_name, extension, duration, width, height, fps, video_codec, audio_codec, size_bytes, default_output }` |
| Real start of a cut (keyframe) | `invoke('snap_to_keyframe', { filePath, time })` $\rightarrow$ `number` (seconds) |
| Preview frame (non-playable formats) | `invoke('extract_preview_frame', { filePath, time })` $\rightarrow$ `string` (`data:image/jpeg;base64,…`) |
| Output path for a folder | `invoke('suggest_cut_output', { filePath, outputDir })` $\rightarrow$ `string` |
| Lossless cut | `invoke('start_cut', { filePath, start, end, outputDir })` $\rightarrow$ `{ status, output_path, output_size_bytes, output_duration, elapsed_seconds }` + `listen('cut://event')` (`started` \| `progress` \| `done` \| `cancelled` \| `error`) |
| Cancel cut | `invoke('cancel_cut')` |
| Native menu language | `invoke('set_menu_language', { language })` (`"en"` \| `"fr"`; rebuilds the native menu) |
| Real-time logs | `listen('server://log')` |
| Native menu actions | `listen('menu://action')` (`"about"` \| `"changelog"` \| `"probe_gpu"`) |

## Common commands

```powershell
# Start Vite + Tauri in development mode with hot reload
npm run tauri dev

# Build frontend bundle only
npm run build

# Run full TNR suite (Vite frontend build + JS tests + Rust unit & E2E tests)
npm test

# JS tests only / Rust backend only
npm run test:js
cargo check --manifest-path src-tauri/Cargo.toml
npm run test:rust

# Build production Windows NSIS installer and signed updater artifacts locally
npm run tauri build

# Generate Tauri updater Minisign keypair and configure GitHub Secret
npm run setup:keys

# Bump SemVer version, commit, tag vX.Y.Z, push to GitHub, and watch the release workflow
npm run release -- -Version 1.0.1 -Watch
```

## Current capabilities

- Recursive multi-format video directory scanning (`.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`) with parallel `ffprobe` worker pool (`MAX_SCAN_WORKERS = 6`), live progress bar (`scan://progress`), scan cancellation (`cancel_scan`), minimum size filtering (`Toutes les vidéos`, `≥ 100 MB`, `≥ 500 MB`, `≥ 1 GB`, `≥ 2 GB`, `≥ 5 GB`), and descending size sort.
- Configurable, persisted scan-folder exclusions, including the Windows Recycle Bin on every drive by default.
- Detection of OneDrive Cloud-only placeholders (`FILE_ATTRIBUTE_OFFLINE`, `FILE_ATTRIBUTE_RECALL_ON_OPEN`, `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`) without triggering forced cloud downloads during scan, plus low-bitrate warning badges (`⚠️ Déjà optimisé (bitrate bas)`).
- Instant client-side search, status filter (`Toutes`, `À compresser uniquement`, `Déjà compressées`), and multi-criteria sorting (`Taille`, `Durée`, `Bitrate`, `Nom`).
- Persistence of the last scanned directory, up to 5 recent folders (quick-select chips + `<datalist>`), minimum size filter, selected scan formats, and compression profiles in `localStorage`, plus smart default directory fallback (`%USERPROFILE%\Videos`) and folder/video Drag & Drop onto the window.
- Automatic exclusion of `*_compressed.mp4` and `*.tmp.mp4` artifacts from standalone scan results, with automatic detection of existing `<stem>_compressed.mp4` counterparts (pre-unchecks already compressed videos and displays existing compressed size in GB and `%` reduction).
- Video metadata extraction via `ffprobe` (file size in GB, duration, resolution `WxH`, bitrate in Mbps).
- Hardware-accelerated H.264 (`h264_nvenc`, `h264_qsv`, `h264_amf`, or CPU `libx264`) and H.265/HEVC (`hevc_nvenc`, `hevc_qsv`, `hevc_amf`, or CPU `libx265` with `-tag:v hvc1`) compression driven by **user-defined compression profiles** (Paramètres), with one profile applied to the whole batch via the **Profil** selector in the batch bar.
- Single-video and sequential batch compression with real-time progress bars, Windows taskbar progress indicator (`getCurrentWindow().setProgressBar`) & batch completion notification (`requestUserAttention` + desktop `Notification`), encoding speed (`x2.4`), per-video & batch ETA, Smart Audio Passthrough, container metadata (`-map_metadata 0`) & original file timestamp preservation, Smart Skip anti-inflation protection (`skipped_no_gain`), Windows sleep prevention (`SetThreadExecutionState`), consolidated end-of-batch summary banner, cumulative lifetime space savings counter (`localStorage`), and cancellation support (including during ffprobe).
- Row actions to play the original or compressed video in the default player and reveal the file in Windows Explorer.
- Single and batch deletion of original videos to the Windows Recycle Bin **only through the confirmation popup** listing the files, with skipped-file protection for uncompressed videos and optional non-overwriting renaming of `<stem>_compressed.mp4` to `<stem>.mp4`.
- **Lossless cut** of a video (start/end on a timeline, no re-encoding, `_cut` output, optional Recycle Bin for the original).
- Resizable, collapsible (collapsed by default) real-time server/FFmpeg log panel.

## Planned / next features

- **Roadmap v3 ([PLAN/V3.md](./PLAN/V3.md)) — implemented and released since `3.0.0`**: left-menu UI, RGAA palette, compact table, sticky zones, compression profiles, deletion confirmation popup, format filter, updates/Changelog/About screens, GPU re-detection fix. Manual validation remains to be completed for real Recycle Bin, native menu, drag & drop, taskbar, update installation and NVDA/keyboard accessibility.
- **Roadmap v2 ([PLAN/v2.md](./PLAN/v2.md)) — 100% Completed (18/18 tasks)**:
  - **Phase 1 (`v1.1.0`) — Completed**: Exclude `*_compressed.mp4` from scan & show existing compressed size/savings (#4), persist last/recent scan directories & min size filter + Drag & Drop (#1), global batch quality selector (#2), and optional rename of `_compressed.mp4` to original filename after Recycle Bin deletion (#9).
  - **Phase 2 (`v1.2.0`) — Completed**: Client-side search/filter/sort (#3), encoding speed & ETA (#8), end-of-batch summary (#12), and Windows sleep prevention (#13).
  - **Phase 3 (`v1.3.0`) — Completed**: Parallel `ffprobe` scan with progress bar & cancellation (#5), OneDrive Cloud-only placeholder detection (#11), and Smart Skip anti-inflation + low-bitrate badge (#7).
  - **Phase 4 (`v2.0.0`) — Completed**: Hardware & CPU HEVC/H.265 support (#6), multi-container support (`.mov`, `.mkv`, `.avi`, `.webm`) (#10), and automated Git/TNR pre-checks in `scripts/release.ps1` (#14).
  - **Phase 5 (`v2.0.0`) — Completed**: Preserve container metadata (`-map_metadata 0`) & original file timestamps (`mtime`/creation) (#15), Windows taskbar progress bar & batch completion notification (#16), Smart Audio Passthrough (`-c:a copy` for AAC stereo $\le 128\text{ kbps}$) (#17), and cumulative lifetime compression savings history in `#statsCard` & `#aboutModal` (#18).

## Conventions techniques

- **UI Language (i18n)**: English is the default, French is selectable in Settings → Language (`localStorage` key `uiLanguage`, applied live without reload). Never hard-code user-facing text in JS: add a key `[EN, FR]` in `src/js/messages.js` and use `t()` / `tn()`; static HTML uses `data-i18n` (text), `data-i18n-html` (trusted HTML) and `data-i18n-attr="attr:key;…"`. Dynamic renderers register `onLanguageChange(...)` to re-render. Numbers/dates/percents go through `formatNumber` / `formatDate` / `formatPercent` (`utils.js`, locale-aware). Cancellation is detected via `error.cancelled`, never by message text. `tests/i18n.test.mjs` fails if a used key is missing or EN/FR placeholders differ. Not yet translated: messages produced by the Rust backend (still French) and the `CHANGELOG.md` content (developer-only, not shown in the UI).
- **Process Spawning on Windows**: Every `ffmpeg` or `ffprobe` subprocess must use `CREATE_NO_WINDOW` (`0x08000000`) on Windows so console windows never pop up over the GUI.
- **File Safety**: Never use permanent file deletion (`os.remove` / `std::fs::remove_file`) on user source videos—always use the Windows Recycle Bin (`send2trash` / `trash::delete`). Temporary `.tmp.mp4` artifacts created by the app are the only files that may be directly removed on failure/cancellation.
- **Secrets & Keys**: Never commit `.env` files, code-signing certificates, or Tauri updater private keys (`TAURI_SIGNING_PRIVATE_KEY`, `*.key`). Only the public updater key (`pubkey`) belongs in `tauri.conf.json`.
