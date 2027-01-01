# secondfilmlab

Local Windows video production app. The first milestone covers projects, media import and source playback.

## Run on Windows

Use 64-bit Windows 11 and Node.js 24 with npm. From this checkout in PowerShell, run

```powershell
npm.cmd ci
npm.cmd run setup:ffmpeg
npm.cmd run dev
```

The FFmpeg setup command verifies the SHA-256 of the [Gyan Windows essentials build](https://www.gyan.dev/ffmpeg/builds/) linked by [FFmpeg](https://ffmpeg.org/download.html) and extracts FFmpeg and ffprobe into the ignored `.tools` directory. Skip it if both are already on PATH. No system changes are needed. Electron downloads its runtime on first launch. After setup the app works offline.

`npm.cmd run dev` builds and launches the app. Use `npm.cmd start` to reopen an existing build. Run `npm.cmd run typecheck` or `npm.cmd run build` for checks.

## Use

- Choose a title, vertical or landscape canvas and 25 or 30 fps. **Change** selects a storage root for new projects. The default is `%USERPROFILE%\Documents\secondfilmlab-projects`. Keep projects outside the checkout.
- Create a project and drop media into the window or use **Import media** (Ctrl+I). Select a thumbnail to preview. If a video or audio file cannot play, **Build compatible preview** creates a local cache copy.
- Click the resolution in the toolbar to edit project settings. Changes and imports save automatically. Ctrl+S saves explicitly. Ctrl+Z and Ctrl+Y undo and redo within the session. Undoing an import leaves its files on disk.
- Return to **Projects** for recent projects. To move a project, close it and move the entire folder. Use **Open project** (Ctrl+O) to select its `project.json`. Restore missing files at the paths shown in the preview.

## Implementation progress

- [x] M01 — Electron, React, TypeScript, local projects and media library. Windows smoke checks used synthetic MP4, rotated MOV, WAV, PNG, SVG, JPEG and AVI. Tested playback and seeking, preview conversion, settings, undo/redo, and reopening a moved project without its original sources.
- [ ] M02 — Next after review and commit. Prove manual multitrack editing, shared Remotion preview/render, colour controls and H.264/AAC MP4 export in both orientations. Check current Remotion eligibility first.
- [ ] M03–M09 — Follow [the development plan](secondfilmlab_development_plan.md#8-implementation-milestones-deliver-real-vertical-slices) in order. Stop for review and a user commit after each milestone.

Electron main owns the project, history, atomic JSON writes, FFmpeg jobs and settings in `app.getPath('userData')`. The sandboxed React UI uses a small preload bridge and requests assets by ID. `project.ts` defines the shared format. Originals are copied into `media/` with relative paths. Derived previews and thumbnails live in `cache/`.

Setup check on this laptop found Windows 11 Pro, i7-12700H, 32 GB RAM, RTX 3050 Ti Laptop (4 GB), Node 24.15, Python 3.11 via `py -3.11`, and Codex CLI 0.150.1 signed in with ChatGPT via `codex.cmd login status`. M01 uses no AI services. Verify app-server access in M03. Test actual Faster-Whisper GPU support and CPU fallback in M05. The driver reports CUDA 12.7 support.
