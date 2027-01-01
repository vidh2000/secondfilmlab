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

## Write and record

Choose a starting point on **New project**, then switch between **Write**, **Record** and **Edit** at any time. Imported footage and manual scripts work without research or Codex.

- **Research** accepts public article links, arXiv links, DOIs and PDFs up to 64 MB each. Read the extracted text, add notes or paste a summary. Text and PDF copies stay in `sources/`. Removing a source from the list keeps its files. For restricted or script-rendered pages, attach an authorised PDF or paste notes. Scanned pages need a text layer.
- Source extraction uses Python 3.11 with PyMuPDF and Beautiful Soup. Both were already installed here. For a fresh machine use `py -3.11 -m pip install PyMuPDF==1.28.2 beautifulsoup4==4.12.2` in the Python installation visible to `py -3.11 -I`. Check PyMuPDF licensing before distribution.
- **Topic & ideas** accepts a brief and audience. **Generate ideas** uses Codex. Choose a hook, edit the angle and use **Generate script & plan**. The script, outline and storyboard are editable. For current claims, supply sources. Check the original evidence and citations before publishing.
- Select script text, enter a direction and choose **Rewrite selection**. Without a selection, revise the active document. The words-per-minute slider estimates speaking time. **Approve script** saves a separate recording copy. Further edits and Codex turns leave it unchanged.
- **Record** offers rehearsal with a draft, a separately approved script or no script. Float the reader near a lens, mirror it for a physical prompter or use full screen. Space plays or pauses, R resets, ↑/↓ adjust speed. Drag the progress slider to resume at a passage.
- Record on your phone and choose **Import recording**, or choose **Preview camera** for local webcam access. Select the camera and microphone, preview again after changing inputs, then **Start recording**. Stop to save the WebM take in the project media library. The recording includes the prompter countdown for trimming. **Camera off** or leaving Record releases the devices.

## Codex

Open **Codex** in the editor sidebar and choose **Connect Codex**. The project pins its own [Codex CLI](https://learn.chatgpt.com/docs/app-server) through npm. Electron starts `codex.exe app-server --stdio` over private pipes. The CLI reuses your [ChatGPT login](https://learn.chatgpt.com/docs/auth). If signed out, run `.\node_modules\.bin\codex.cmd login` in the project folder and choose ChatGPT. The app rejects API-key accounts and checks the reported usage limits before sending each turn. Hover over **ChatGPT connected** to see the CLI's plan code.

The picker loads the signed-in CLI's selectable models on connection. Refresh to reload the list. The default is the highest numbered Astra, then Sol, then Luna. Use the **Reasoning** slider to choose among the selected model's supported levels. It starts at High where available. Lower levels can speed up simple requests. Codex shows elapsed time, tool activity and any reasoning summaries the model supplies. A listed model can still reject a request. The app shows the failure without retrying on a different model.

Send with Enter, or use Shift+Enter for a newline. Codex can read project metadata, the draft script, tracks, playhead and selection. It can edit clips, titles, colour, audio settings and the script. Open **Script** to view or edit the draft manually. A completed turn saves as one undo step. Cancellation, failed turns and changes to the project during a turn discard staged edits.

Chat and generation actions use your online ChatGPT allowance. Project tools can send script text, extracted source passages, URLs, notes and metadata including filenames. They omit media paths and footage. Shell access, external MCP servers, plugins and general web search are disabled. The CLI keeps conversation history. The app stores a thread ID per project in Windows app data. Reopen the project and reconnect to resume. Use **New chat** to activate the new writing and source tools on conversations created in M03.

## Implementation progress

- [x] M01 — Electron, React, TypeScript, local projects and media library. Windows smoke checks used synthetic MP4, rotated MOV, WAV, PNG, SVG, JPEG and AVI. Tested playback and seeking, preview conversion, settings, undo/redo, and reopening a moved project without its original sources.
- [x] M02 — Manual multitrack editing, shared Remotion player and renderer, per-clip colour, H.264/AAC export. Synthetic Windows checks covered vertical 1080×1920 at 30 fps and landscape 1920×1080 at 25 fps, cut/trim, undo, reopen, simultaneous motion, timed audio, colour isolation, cancellation and output playback. One 60-frame layered render took 26 seconds with NVENC. Profile longer renders and test real phone footage during polish.
- [x] M03 — Verified ChatGPT login, streaming, thread resume, follow-up edits and cancellation with Luna on CLI 0.150.1. Pinned CLI 0.180.0 returned nine models on the same account. Verified model switching, the reasoning slider, an Astra 6.3 High script and title edit, and grouped undo/redo in Electron. The test returned tool activity without a reasoning summary. Image understanding, web acquisition and render review remain unverified.
- [x] M04 — Verified public arXiv, DOI, HTML and local PDF extraction, topic ideas, source-based script, outline and storyboard generation, selected rewrites, approval and reopening. Exercised the mirrored floating and full-screen reader and synthetic webcam/mic capture. Imported the take into a footage-only project and decoded its vertical 1080×1920 H.264/AAC export. Capture prefers 720p and software VP8 to reduce startup delay. Windows reports a USB webcam and Realtek microphone. Physical capture remains untested.
- [ ] M05 — Transcription, visual analysis and Auto Edit after M04 review and commit. See [the plan](secondfilmlab_development_plan.md#8-implementation-milestones-deliver-real-vertical-slices).
- [ ] M06 — Include Codex selection and capture of relevant public webpage regions, such as half a page, alongside paper figures, image search and editable visual assets. M04 reads supplied text sources only.

Electron main owns the project, history, atomic JSON writes, FFmpeg jobs and settings in `app.getPath('userData')`. The sandboxed React UI uses a small preload bridge and requests assets by ID. `project.ts` defines the shared format. Originals are copied into `media/` with relative paths. Derived previews and thumbnails live in `cache/`.

`timeline.ts` holds frame-based edits. `video/Film.tsx` is shared by the player and a prebuilt render bundle. Export uses Remotion's bundled NVENC encoder with a software fallback. Only the current render's media are served on a temporary loopback address. Remotion checks ports on multiple interfaces, which can trigger Windows Firewall. Decline inbound network access. The editor needs no firewall exception. [Remotion licensing](https://www.remotion.dev/docs/license/pricing) covers individual use and teams of up to three under the free licence.

Setup check on this laptop found Windows 11 Pro, i7-12700H, 32 GB RAM, RTX 3050 Ti Laptop (4 GB), Node 24.15, Python 3.11 via `py -3.11`, and Codex CLI 0.150.1 signed in with ChatGPT via `codex.cmd login status`. Test actual Faster-Whisper GPU support and CPU fallback in M05. The driver reports CUDA 12.7 support.
