# secondfilmlab

Local Windows video editor with project folders, multitrack editing and offline MP4 export.

## Install on Windows

Run `release\secondfilmlab-Setup-0.1.0.exe` and choose the install location. The installer defaults to your Windows account under `%LOCALAPPDATA%\Programs\secondfilmlab`. Start **secondfilmlab** from the Start menu or desktop. The local build is unsigned. Windows may show an unknown publisher notice.

The installer includes Electron, the Codex CLI, FFmpeg, FFprobe and a private Python runtime for transcription, research and review. Keep Chrome or Edge installed for rendering. Your existing Codex sign-in, settings, downloaded models and projects stay separate from the program files. On another PC the first transcription downloads the chosen speech model.

## Develop on Windows

Use 64-bit Windows 11, Node.js 24 with npm, 64-bit Python 3.11 with the Windows `py` launcher and Chrome or Edge. From this checkout in PowerShell, run

```powershell
npm.cmd ci
npm.cmd run setup:ffmpeg
npm.cmd run setup:analysis
npm.cmd run dev
```

The FFmpeg setup command verifies the SHA-256 of the [Gyan Windows essentials build](https://www.gyan.dev/ffmpeg/builds/) linked by [FFmpeg](https://ffmpeg.org/download.html) and extracts FFmpeg and ffprobe into the ignored `.tools` directory. Skip it if both are already on PATH. No system changes are needed. Electron downloads its runtime on first launch. After setup the app works offline.

`npm.cmd run dev` builds and launches the app. Use `npm.cmd start` to reopen an existing build. Run `npm.cmd run typecheck` or `npm.cmd run build` for checks.

Run `npm.cmd run installer` to build the x64 Windows installer in `release\`. Run both setup commands above before packaging, including FFmpeg even if you already have it on PATH. The installer includes the GPU libraries present in the local analysis environment. Run the new installer to update the installed app after source changes.

## Use

- Choose a title, vertical or landscape canvas and 25 or 30 fps. Start with **Import footage**, **Blank timeline**, **Research**, **Topic & ideas**, **My script** or **Record**. **Change** selects a storage root for new projects. The default is `%USERPROFILE%\Documents\secondfilmlab-projects`. Keep projects outside the checkout.
- Create a project and drop media into the window or use **Import media** (Ctrl+I). Click a thumbnail for source playback. **Build fast preview** creates a smaller cached video for scrubbing. If decoding fails, use **Build compatible preview**. Exports always read the originals.
- Drag a thumbnail onto a track, double-click to insert at the playhead, or **Append** to the default track. Overlapping inserts get a separate layer. Manually inserted videos start at 100% volume on every track. Auto Edit mutes its visual overlays. Higher tracks appear in front. The eye hides visuals, M mutes audio and S solos audio.
- Select a clip and drag its body to move or its edges to trim. Hold Alt to bypass snapping. Drag the selected visual in the paused preview or edit its properties. **Text** inserts an editable title. **Colour / Lighting** affects only the selected video. **View original** temporarily bypasses the grade in the monitor.
- Scrub the ruler, use Space to play/pause, arrows to step a frame (Shift for one second), Home/End to jump, S to split, Ctrl+C/V to copy/paste and Ctrl+D to duplicate. Delete leaves a gap. Timecode is minutes, seconds and frames. Source in is measured in project frames.
- **Export MP4** (Ctrl+E) starts with your project format. Choose **Instagram Reels** (1080×1920) or **Landscape** (1920×1080) at the project frame rate. Preview the framing before switching aspect ratios. The project canvas stays unchanged.
- Scrub the preview or step a frame at a time and enable **Save frame as JPEG** to extract a cover from the finished video. Enable **Instagram description** for an editable draft from your captions or script. **Draft with Codex** sends project context through your existing account. You can copy the text or export it beside the MP4 as a UTF-8 file. Nothing is posted.
- **Choose location & export** opens the Windows save dialog. Cancel during rendering leaves an existing output untouched. Use **Show in folder** to locate the result. Optional files end in `-cover.jpg` and `-instagram.txt`. Existing extras are preserved.
- Click the resolution in the toolbar to edit project settings. Changes and imports save automatically. Ctrl+S saves explicitly. Ctrl+Z and Ctrl+Y undo and redo within the session. Undoing an import leaves its files on disk.
- Return to **Projects** for recent projects. To move a project, close it and move the entire folder. Use **Open project** (Ctrl+O) to select its `project.json`. Restore missing files at the paths shown in the preview.

## Write and record

Choose a starting point on **New project**, then switch between **Write**, **Record** and **Edit** at any time. Imported footage and manual scripts work without research or Codex.

- **Research** accepts public article links, arXiv links, DOIs and PDFs up to 64 MB each. Read the extracted text, add notes or paste a summary. Text and PDF copies stay in `sources/`. Removing a source from the list keeps its files. For restricted or script-rendered pages, attach an authorised PDF or paste notes. Scanned pages need a text layer.
- Source extraction uses PyMuPDF and Beautiful Soup from the same private Python environment as analysis. Check PyMuPDF licensing before distribution.
- **Topic & ideas** accepts a brief and audience. **Generate ideas** uses Codex. Choose a hook, edit the angle and use **Generate script & plan**. The script, outline and storyboard are editable. For current claims, supply sources. Check the original evidence and citations before publishing.
- Select script text, enter a direction and choose **Rewrite selection**. Without a selection, revise the active document. The words-per-minute slider estimates speaking time. **Approve script** saves a separate recording copy. Further edits and Codex turns leave it unchanged.
- **Record** offers rehearsal with a draft, a separately approved script or no script. Float the reader near a lens, mirror it for a physical prompter or use full screen. Space plays or pauses, R resets, ↑/↓ adjust speed. Drag the progress slider to resume at a passage.
- Record on your phone and choose **Import recording**, or choose **Preview camera** for local webcam access. Select the camera and microphone, preview again after changing inputs, then **Start recording**. Stop to save the WebM take in the project media library. The recording includes the prompter countdown for trimming. **Camera off** or leaving Record releases the devices.

## Style Library

Open **Project settings → Style Library** or use the same button inside **Auto Edit**.

1. **Open folder** opens `Inspiration` under your project storage root. Write your preferences in `STYLE.md`. Codex reads this and `reference_analysis.md` on each new chat request, Auto Edit run and standalone AI review, including in existing projects. Changing the files leaves existing timeline edits intact.
2. Put videos in `Inspiration\references` or directly in `Inspiration`. **Load folder** links these videos and imports other UTF-8 text and Markdown files as notes. **Add files** also works for individual files elsewhere.
3. Choose **Analyse selected references**. The app estimates cuts, motion and audio levels locally. With Codex enabled it sends one representative frame sheet per video, measurements and the profile for editable suggestions. Codex can request additional sheets from the profile's analysed references during chat and creative editing.
4. **Save, apply & make default** sets the profile for new projects. When you have fresh Codex observations, this also replaces `reference_analysis.md` with the reviewed text. It leaves `STYLE.md` alone. Use **Use in this project only** for exceptions.

### Teaching Codex your preferences

Give feedback in chat. Codex can suggest a reusable preference or a revision to an earlier one. Edit or dismiss the suggestion, or use the bookmark beside your own message. **This project** adds a note to the project's style. **All projects** adds a bullet to `STYLE.md`. A proposed replacement shows the old bullet first. You can also edit the file directly. Choose **New chat** to enable the new tools in an older conversation.

The current brief takes priority over reusable preferences. Project notes can override the shared guide, and the guide takes priority over inferred observations. These are directions for Codex. Local controls such as the pause threshold and caption size still use the selected settings. Turn Codex off for local Auto Edit and review.

Profiles, linked video paths and colour presets live in `%LOCALAPPDATA%\secondfilmlab\styles\library.json`. Removing a link leaves the video and existing projects intact. Save a personal preset from **Clip → Colour / Lighting** and select it in a style, or leave correction on automatic.

## Auto Edit

During Auto Edit and Review & Improve, the **Codex** panel shows the current step, upcoming work and a scrollable activity log. When Codex analyses source frames for an edit, it proposes a plan. The log shows staged edits in timeline seconds, review passes and corrections. Scroll up to read earlier entries and return to the bottom to follow updates. **Latest draft activity** keeps the last run available in Codex until you close the project.

**Live draft** appears when the first draft is ready. The timeline updates after cuts, audio changes, accepted batches of Codex edits and each round of review corrections. Press Space to play or pause, drag across the ruler or clips to scrub, or use the arrow keys to step through the draft. Manual editing stays locked. Cancel before saving to restore the original timeline and playhead. A completed edit can be undone with Ctrl+Z.

On a fresh checkout, install Python 3.11 with the Windows `py` launcher. Run `npm.cmd run setup:analysis` once to install [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper) in `.tools/analysis` and download the multilingual Small model. Setup detects NVIDIA hardware and installs CUDA libraries inside that environment. Use `npm.cmd run setup:analysis -- --cpu` to skip them. Models are cached under `%LOCALAPPDATA%\secondfilmlab\models`. Switching to Tiny, Base or Medium requires a one-time download.

- Import footage, open **Edit → Auto Edit** and choose **Start Auto Edit**. An empty timeline starts with imported videos, or the other media if there are no videos. **Entire project** edits the main sequence and leaves other layers in place. **Selected clip** and **Time range** keep later material in place, so shortening the selection can leave a gap.
- Choose a style and intensity and enable the operations you want. The app remembers these settings. **Analyse only** saves the transcript and sampled frames without changing the timeline. Reuse cached analysis or choose **Reanalyse cached footage** after changing a recording.
- Transcription runs locally on the GPU with CPU fallback. The approved script or draft helps identify repeated takes. **Codex creative editing** sends up to 24 source frames for scene analysis, plus speech text, scene notes, the style and brief. It can also read project context, source text and sound metadata. Rendered review sends additional frame sheets and measurements. Turn Codex off for local processing.
- The brief stays with this project. For example, “Zoom in slightly on the main finding. Start Curious Strings at the chart and add one pop when the number appears.” Codex chooses the timing and amount of each punch-in, usually 5–15%. Choose **Time range** to enforce exact boundaries. The app checks those boundaries independently of the prompt.
- Captions show two or three words at a time, timed to the retained speech. A single word can stand alone at a cut, pause or sentence boundary. Correct individual captions on the timeline or apply one caption’s style and position to all.
- Open **Analysis** to read cut notes, seek from retained words or frames, add scene notes or adjust the clear area at the top of a frame. Punch-ins and colour remain editable. Ctrl+Z undoes the batch.

### Review & Improve

Auto Edit renders and checks its draft before returning the timeline. Run **Review & Improve** separately on a manual edit or restrict corrections to a time range. A track's lock protects it from review corrections. The whole draft is sampled for context. Only clips fully inside the range can change.

Codex can propose corrections to existing clips. Each round of changes triggers another render, up to two rounds. **Review** shows timecoded findings, changes and sampled frames. Click a finding to seek or use ↑ and ↓ to jump between edits. Ctrl+Z undoes the batch. With Codex off or unavailable, check the status and inspect the labelled sheets and measurements in the project cache yourself.

## Visuals

- **Edit → Find visuals** searches [Openverse](https://api.openverse.org/v1/) for stills and [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia) for silent clips and additional stills. Try a topic such as `Earth` for video. Results depend on repository coverage and availability. Check the original page, attribution and any other permissions before publication. The app keeps credits in the project. Add required credits to the video or publication yourself.
- For **PDF figures**, choose an attached source or enter a public PDF URL or arXiv ID and page number. **Webpage or media URL** captures a section of a public page or fetches a direct JPEG, PNG, WebP or silent video. It renders static HTML with a limited number of stylesheets and images in an isolated window. Scripts, logins and private network access are disabled. Use a local capture for interactive demos.
- Drag across an image preview to crop a figure or part of the page. Preview video before saving it. Online imports are limited to 64 MB and videos to three minutes with no audio stream. Use **Import file** for your own media. Save to the library or insert an independent overlay at the playhead. **Source** and **Clip** show saved provenance. Replace a visual in **Clip** or Shift-drop another item onto its timeline clip.
- **Graphics** inserts editable elements at the playhead. Choose a flow diagram or comparison to start with multiple layers. Select a clip and change its text, value, colours, animation, entrance length, position and timing. For a montage, select two or more library images in order. Project JSON stores each element. Captured and imported files live under `media/`.
- **Generate** explicitly requests a still from the CLI’s [built-in image generator](https://learn.chatgpt.com/docs/image-generation) using the signed-in ChatGPT allowance. This can consume more of your quota than chat. If no image is returned, import a file. No image API key is used.
- For Auto Edit, enable **Codex creative editing**, select visual types and describe preferences in the brief. For example, “Use a photo each time I introduce a new planet.” The second pass uses retained word times and scene intervals after cuts. It can search, inspect previews, import and place visuals. Check **Analysis → Cut notes** for unresolved items. To allow automatic reuse of a specific attached source, confirm permission in **Research**. Direct URLs with uncertain permissions require manual review.
- For follow-up edits use Codex chat, for example “Find a silent clip of Earth, place it above me when I first mention Earth and fade it in.” New visual searches can send public search terms to the repositories. Codex can receive result previews and project information. Once acquired, visuals work locally without a network connection.

## Audio

- Open **Edit → Audio** to audition music or effects. Search names or tags and filter by energy, approximate BPM or maximum duration in seconds. Import authorised audio into the current category. Edit the name, tags, energy or tempo and choose **Save details**.
- The shared library lives in `%LOCALAPPDATA%\secondfilmlab\audio`. First use creates Click, Typing, Pop, Whoosh and Impact. This laptop also has two original instrumentals, **Orbital Pulse** and **Curious Strings**. Music stays outside Git. On another computer, copy the library or import your own tracks. Auto Edit works without music.
- **Insert at playhead** copies the sound into the project and creates an editable Music or SFX clip. Trim or move it on the timeline, mute or solo its track, and adjust volume, ducking and fades in **Clip**. Each project keeps the files it uses for offline playback and export.
- Gold marks on the ruler and music waveform show detected beats. Click a ruler mark to seek. With **Snap** enabled, drag or trim clips to a beat. Hold Alt to bypass snapping. Codex sees the same frames, so you can ask “Start the diagram on the next beat after I say Mars.”
- Music analysis looks for repeating rises at 60–160 BPM. Each beat accepts one rise within two project frames of the expected pulse. Missing hits stay blank. Editing the BPM label changes search metadata only.
- New music keeps the same level during speech by default. To enable ducking, raise **Lower under speech** in Auto Edit or **Duck %** on a clip. Existing mixes keep their settings.
- **Auto Edit → Editing options → Audio selection & mix** lets you pick a track or ask Codex to choose. Codex can select the source passage, place effects and use beat markers when planning visuals. Existing music takes precedence. The project remembers its soundtrack and mix. With Codex off, select a specific track to cover the edited footage. Local editing leaves creative zooms and effect placement to you.
- For original recordings, **Clip → Voice cleanup** filters rumble and noise, compresses and normalises speech. **Reduce quiet room tails** applies a gentle gate in quiet passages. It cannot remove echo underneath speech. Apply to one clip or all cuts of the recording. Switch between **Original** and **Cleaned** or choose **Disable**. The processed WAV keeps the original source timing.
- In Codex, try “Add a Pop when the diagram appears and lower the music during the explanation.” Codex can read sound names and metadata. Audio processing runs locally.

## Codex

Open **Codex** in the editor sidebar and choose **Connect Codex**. The project pins its own [Codex CLI](https://learn.chatgpt.com/docs/app-server) through npm. Electron starts `codex.exe app-server --stdio` over private pipes. The CLI reuses your [ChatGPT login](https://learn.chatgpt.com/docs/auth). If signed out, run `.\node_modules\.bin\codex.cmd login` in the project folder and choose ChatGPT. The app rejects API-key accounts and checks the reported usage limits before sending each turn. Hover over **ChatGPT connected** to see the CLI's plan code.

The picker loads the signed-in CLI's selectable models on connection. Refresh to reload the list. The default is the highest numbered Astra, then Sol, then Luna. Use the **Reasoning** slider to choose among the selected model's supported levels. It starts at High where available. Lower levels can speed up simple requests. Codex shows elapsed time, tool activity and any reasoning summaries the model supplies. A listed model can still reject a request. The app shows the failure without retrying on a different model.

Send with Enter, or use Shift+Enter for a newline. Codex can read project metadata, the draft script, tracks, playhead and selection. It can edit clips, titles, colour, audio settings and the script. Open **Script** to view or edit the draft manually. A completed turn saves as one undo step. Cancellation, failed turns and changes to the project during a turn discard staged edits.

Chat and generation actions use your online ChatGPT allowance. Project tools can send script text, extracted source passages, URLs, notes, transcripts, scene data and metadata including filenames. AI editing can also share style guides, selected reference sheets, source frames and rendered samples. Chat and visual planning enable cached web search. Shell access, external MCP servers and plugins are disabled. The CLI keeps conversation history. The app stores a thread ID per project in Windows app data. Reopen the project and reconnect to resume.

## Implementation progress

- [x] M01 — Electron, React, TypeScript, local projects and media library. Windows smoke checks used synthetic MP4, rotated MOV, WAV, PNG, SVG, JPEG and AVI. Tested playback and seeking, preview conversion, settings, undo/redo, and reopening a moved project without its original sources.
- [x] M02 — Manual multitrack editing, shared Remotion player and renderer, per-clip colour, H.264/AAC export. Synthetic Windows checks covered vertical 1080×1920 at 30 fps and landscape 1920×1080 at 25 fps, cut/trim, undo, reopen, simultaneous motion, timed audio, colour isolation, cancellation and output playback. One 60-frame layered render took 26 seconds with NVENC. Profile longer renders and test real phone footage during polish.
- [x] M03 — Verified ChatGPT login, streaming, thread resume, follow-up edits and cancellation with Luna on CLI 0.150.1. Pinned CLI 0.180.0 returned nine models on the same account. Verified model switching, the reasoning slider, an Astra 6.3 High script and title edit, and grouped undo/redo in Electron. The test returned tool activity without a reasoning summary. Image understanding, web acquisition and render review remain unverified.
- [x] M04 — Verified public arXiv, DOI, HTML and local PDF extraction, topic ideas, source-based script, outline and storyboard generation, selected rewrites, approval and reopening. Exercised the mirrored floating and full-screen reader and synthetic webcam/mic capture. Imported the take into a footage-only project and decoded its vertical 1080×1920 H.264/AAC export. Capture prefers 720p and software VP8 to reduce startup delay. Windows reports a USB webcam and Realtek microphone. Physical capture remains untested.
- [x] M05 — Local transcription, visual analysis and Auto Edit. Tested Small on the RTX 3050 Ti and CPU, including fallback. A synthetic spoken take produced two clips and four captions after removing a retake and pause. Checked caption timing against retained words and exported 4.5 s of 1080×1920 H.264/AAC. Astra inspected four silent shots, kept the two with content and removed blank ends. Verified undo/redo.
- [x] M06 — Visual search, capture, editable graphics and speech-timed overlays. Tested Astra placing a Moon image at the spoken word (frame 66), chat acquiring a Mars photo and building a timed diagram, a cropped local PDF figure and half of a public webpage. Edited a diagram label and reveal length, reopened, checked undo/redo and played two local videos with external player requests blocked. Verified a 4.72 s H.264/AAC export with rotating public-domain Earth footage, animated diagram, stills and captions. The CLI reports image generation support. Actual generation remains untested.
- [x] M07 — Shared audio library, music and effect placement, speech ducking and reversible voice cleanup. Verified on Windows with a synthetic spoken take, retake and pause removal, library audition, preview, undo/redo, reopen and a 4.52 s H.264/AAC export. Measured less than 1 ms of speech timing shift in both retained clips. Verified a signed-in Astra chat inserted an effect at the requested frame and volume.
- M07 follow-up — Frame-based beat detection and snapping, optional ducking and prompt-directed zooms, music and effects. Verified Astra placed a 9% zoom, a selected music passage and two effects three frames apart in a selected range. Checked project reopening and local editing without generated zooms or effects.
- [x] M08 — Style Library, rendered review and corrections, colour presets and editor shortcuts. Verified the Windows build, folder import and default inheritance in Electron. Astra analysed two synthetic references, moved a heading off captions, removed a four-frame unrelated title and checked the revised render. Verified review locks and ranges, undo, redo, reopen and H.264/AAC exports of a 6.32 s vertical speech example and a 2 s landscape silent example.
- M08 feedback — Verified Astra inspected a requested sheet, identified the coloured shapes and suggested a preference. Checked that approval made it available in a project without a profile, that replacing it removed the old wording and that the test left the real guide untouched.
- [x] M09 — Built and installed the Windows x64 app with desktop and Start menu shortcuts. In the installed app, imported a synthetic clip, added a title and reopened the vertical project. Generated a Codex description, verified edited text saved beside the export and decoded the selected JPEG cover and 1920×1080 H.264/AAC MP4 at 25 fps. The installed Python runtime detected the NVIDIA GPU.
- [ ] Deferred until after M09 — Calibrate against the user's references and phone recordings. Produce and assess a real research reel and an ordinary video when footage is available.

Electron main owns the project, history, atomic JSON writes, FFmpeg jobs and settings in `app.getPath('userData')`. The sandboxed React UI uses a small preload bridge and requests assets by ID. `project.ts` defines the shared format. Originals are copied into `media/` with relative paths. Derived previews and thumbnails live in `cache/`.

`timeline.ts` holds frame-based edits. `video/Film.tsx` is shared by the player and a prebuilt render bundle. Export uses Remotion's bundled NVENC encoder with a software fallback. Only the current render's media are served on a temporary loopback address. Remotion checks ports on multiple interfaces, which can trigger Windows Firewall. Decline inbound network access. The editor needs no firewall exception. [Remotion licensing](https://www.remotion.dev/docs/license/pricing) covers individual use and teams of up to three under the free licence.

Setup check on this laptop found Windows 11 Pro, i7-12700H, 32 GB RAM, RTX 3050 Ti Laptop (4 GB), Node 24.15, Python 3.11 via `py -3.11`, and Codex CLI 0.150.1 signed in with ChatGPT via `codex.cmd login status`. The driver reports CUDA 12.7 support.
