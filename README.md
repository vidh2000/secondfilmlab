# secondfilmlab

Local Windows video editor with project folders, multitrack editing and offline MP4 export.

## Run on Windows

Use 64-bit Windows 11, Node.js 24 with npm and an installed Chrome or Edge for export. From this checkout in PowerShell, run

```powershell
npm.cmd ci
npm.cmd run setup:ffmpeg
npm.cmd run dev
```

The FFmpeg setup command verifies the SHA-256 of the [Gyan Windows essentials build](https://www.gyan.dev/ffmpeg/builds/) linked by [FFmpeg](https://ffmpeg.org/download.html) and extracts FFmpeg and ffprobe into the ignored `.tools` directory. Skip it if both are already on PATH. No system changes are needed. Electron downloads its runtime on first launch. After setup the app works offline.

`npm.cmd run dev` builds and launches the app. Use `npm.cmd start` to reopen an existing build. Run `npm.cmd run typecheck` or `npm.cmd run build` for checks.

## Use

- Choose a title, vertical or landscape canvas and 25 or 30 fps. **Change** selects a storage root for new projects. The default is `%USERPROFILE%\Documents\secondfilmlab-projects`. Keep projects outside the checkout.
- Create a project and drop media into the window or use **Import media** (Ctrl+I). Click a thumbnail for source playback. **Build fast preview** creates a smaller cached video for scrubbing. If decoding fails, use **Build compatible preview**. Exports always read the originals.
- Drag a thumbnail onto a track, double-click to insert at the playhead, or **Append** to the default track. Overlapping inserts get a separate layer. Video overlays start muted. Higher tracks appear in front. The eye hides visuals, M mutes audio and S solos audio.
- Select a clip and drag its body to move or its edges to trim. Hold Alt to bypass snapping. Drag the selected visual in the paused preview or edit its properties. **Text** inserts an editable title. **Colour / Lighting** affects only the selected video. **View original** temporarily bypasses the grade in the monitor.
- Scrub the ruler, use Space to play/pause, arrows to step a frame (Shift for one second), Home/End to jump, S to split, Ctrl+C/V to copy/paste and Ctrl+D to duplicate. Delete leaves a gap. Timecode is minutes, seconds and frames. Source in is measured in project frames.
- **Export MP4** saves the timeline in the project format to a chosen location. Cancel leaves an existing output untouched. Use **Show in folder** to locate the result.
- Click the resolution in the toolbar to edit project settings. Changes and imports save automatically. Ctrl+S saves explicitly. Ctrl+Z and Ctrl+Y undo and redo within the session. Undoing an import leaves its files on disk.
- Return to **Projects** for recent projects. To move a project, close it and move the entire folder. Use **Open project** (Ctrl+O) to select its `project.json`. Restore missing files at the paths shown in the preview.

## Implementation progress

- [x] M01 — Electron, React, TypeScript, local projects and media library. Windows smoke checks used synthetic MP4, rotated MOV, WAV, PNG, SVG, JPEG and AVI. Tested playback and seeking, preview conversion, settings, undo/redo, and reopening a moved project without its original sources.
- [x] M02 — Manual multitrack editing, shared Remotion player and renderer, per-clip colour, H.264/AAC export. Synthetic Windows checks covered vertical 1080×1920 at 30 fps and landscape 1920×1080 at 25 fps, cut/trim, undo, reopen, simultaneous motion, timed audio, colour isolation, cancellation and output playback. One 60-frame layered render took 26 seconds with NVENC. Profile longer renders and test real phone footage during polish.
- [ ] M03 — Next after review and commit. Verify authenticated Codex app-server access, streaming chat and project-scoped editing. Follow [the plan](secondfilmlab_development_plan.md#8-implementation-milestones-deliver-real-vertical-slices) for M04–M09.

Electron main owns the project, history, atomic JSON writes, FFmpeg jobs and settings in `app.getPath('userData')`. The sandboxed React UI uses a small preload bridge and requests assets by ID. `project.ts` defines the shared format. Originals are copied into `media/` with relative paths. Derived previews and thumbnails live in `cache/`.

`timeline.ts` holds frame-based edits. `video/Film.tsx` is shared by the player and a prebuilt render bundle. Export uses Remotion's bundled NVENC encoder with a software fallback. Only the current render's media are served on a temporary loopback address. Remotion checks ports on multiple interfaces, which can trigger Windows Firewall. Decline inbound network access. The editor needs no firewall exception. [Remotion licensing](https://www.remotion.dev/docs/license/pricing) covers individual use and teams of up to three under the free licence.

Setup check on this laptop found Windows 11 Pro, i7-12700H, 32 GB RAM, RTX 3050 Ti Laptop (4 GB), Node 24.15, Python 3.11 via `py -3.11`, and Codex CLI 0.150.1 signed in with ChatGPT via `codex.cmd login status`. M01 uses no AI services. Verify app-server access in M03. Test actual Faster-Whisper GPU support and CPU fallback in M05. The driver reports CUDA 12.7 support.
