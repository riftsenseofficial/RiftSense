---
name: riftsense-engineering
description: Apply the RiftSense desktop, data ownership, design, and Windows verification standards when working in this repository.
---

# RiftSense engineering

- Use Tauri v2, Rust, React, TypeScript, Tailwind CSS, and local SQLite.
- Use a Windows x64 MSVC shell for Windows work. Initialize it with `VsDevCmd.bat -arch=x64 -host_arch=x64`, use the `x86_64-pc-windows-msvc` Rust toolchain, and call `npm.cmd` from Windows shells. Run `npm.cmd ci` followed by `npm.cmd run tauri dev` for local Windows development. Use the native platform commands for supplemental local checks.
- Keep `[profile.dev]` in `src-tauri/Cargo.toml` with `debug = 0` and `incremental = false` to limit disk usage on C:. Use Vite port `1420` with `strictPort: true`. Ignore `**/src-tauri/target/**` in the Vite watcher to avoid EBUSY errors.
- Verify the Windows build in `.github/workflows/ci.yml` on `windows-latest`. Initialize x64 MSVC in each command step and run `cargo test --manifest-path .\src-tauri\Cargo.toml` and `npm.cmd run build`. Report local and Windows outcomes independently.
- Follow Riot Developer Policy. Game data must come from permitted sources and be read-only. Keep client and game actions manual. Do not reveal hidden opponent identities or surface shaming or toxic metrics. Label synthetic scenarios and demonstration sessions, and make the absence of an active session explicit.
- Store application data in the Tauri app data directory. Run versioned migrations and seed data transactionally and preserve existing user edits. Keep the bridge typed, validate local writes, and propagate database errors to the UI.
- Use an original command-center layout with compact sidebar navigation, a status bar, and grouped analysis cards. Use `#060A12` for the background, `#0D1526` for cards, `#131E36` for raised panels, `#1E3256` for borders, and `#2563EB` and `#38BDF8` for accents.
- Keep Riot reads on HTTPS loopback. LCU uses `GET /lol-gameflow/v1/session` for phase and match ID and `GET /lol-champ-select/v1/session` for locked allied picks and visible assigned roles. Live Client Data uses `GET /liveclientdata/gamestats`, `/eventdata`, and `/playerlist` on port `2999`. Keep launcher credentials in memory and project only approved fields to the UI. Document these endpoints in the Riot Developer Portal when registering the product.

- Fetch public Data Dragon metadata and art separately from the loopback clients. Keep its catalog and images in a patch-specific local cache with a bundled fallback. Data Dragon publishes static game content. Ranked win and pick rates require a separate verified source, and Test Lab percentages must be labeled as samples. Build and rune presets save in SQLite for manual reference.
