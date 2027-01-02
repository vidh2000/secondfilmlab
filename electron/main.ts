import { app, BrowserWindow, clipboard, dialog, ipcMain, net, protocol, shell } from 'electron'
import { createReadStream } from 'node:fs'
import { lstat, open, type FileHandle } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Asset, AutoRequest, ChatRequest, ChatResult, Crop, Details, EditReport, Progress, Settings, Sound, Track, VisualQuery, Writing } from '../project'
import { speechTimes } from '../video/audio'
import { Visuals } from './visuals'
import { exportFormat, type ExportOptions, type Grade, type ModelChoice, type Preference, type ReviewRequest, type Style } from '../project'
import { prepareGuide, referenceFiles, rememberPreference, saveObservations, withGuide } from './guide'
import { analyseStyle, book, linkReferences, publicBook, saveBook, styleRoot } from './styles'
import { proofPath } from './evidence'
import { review } from './review'
import { autoEdit, editSteps, sample } from './analysis'
import { cleanVoice, insertSound } from './audioEdit'
import { importSound, library, renameSound, soundFile } from './sounds'
import { Codex, draftPost, generateStill } from './codex'
import { lengthFrames, newClip, place } from '../timeline'
import { extensions, finishTake, importFile, makePreview, poster, previewPath } from './media'
import { extractSource, readSource } from './sources'
import { readSettings, Session, writeJson } from './projects'

// Chromium's hardware encoder can drop the first seconds of a cold webcam take
// on this laptop. The separate FFmpeg export path still uses NVENC.
app.commandLine.appendSwitch('disable-accelerated-video-encode')

protocol.registerSchemesAsPrivileged([{
  scheme: 'lab', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
}])

let active: Session | undefined
let draftAssets: Asset[] | undefined
let visuals: Visuals | undefined
let job: AbortController | undefined
let busy = false

function current() {
  if (!active) throw new Error('Open a project first.')
  return active
}

const mime: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', mp3: 'audio/mpeg', wav: 'audio/wav',
  flac: 'audio/flac', aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg',
}

// Electron's file fetch omits byte ranges and length. Chromium needs both to seek.
function streamFile(file: string, size: number, range: string | null) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? 'bytes=0-')
  const start = Number(match?.[1])
  const end = Math.min(size - 1, Number(match?.[2] || size - 1))
  if (!match || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
  }
  const headers = new Headers({
    'Accept-Ranges': 'bytes', 'Content-Type': mime[extname(file).slice(1)],
    'Content-Length': String(end - start + 1), 'Cache-Control': 'no-store',
  })
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  const stream = createReadStream(file, { start, end })
  return new Response(Readable.toWeb(stream) as ReadableStream, { headers, status: range ? 206 : 200 })
}

async function evidence(kind: string, id: string) {
  const reference = kind === 'reference'
  const item = reference ? (await book()).references.find(r => r.id === id)
    : current().project.review?.passes.find(p => p.id === id)
  if (!item) throw new Error('Unknown evidence.')
  const folder = proofPath(reference ? styleRoot : current().directory, id)
  if (!(await lstat(dirname(folder))).isDirectory() || (await lstat(folder).catch(() => null))?.isSymbolicLink()) {
    throw new Error('Invalid evidence directory.')
  }
  return { folder, sheets: item.sheets ?? 0 }
}

// The renderer can request an asset by ID only.
async function serve(request: Request) {
  const { hostname, pathname } = new URL(request.url)
  const session = current()
  if (hostname === 'reference' || hostname === 'review') {
    const [, id, index] = pathname.split('/')
    const { folder, sheets } = await evidence(hostname, id)
    const file = hostname === 'reference' && index === undefined ? poster(styleRoot, id)
      : /^\d+$/.test(index) && +index < sheets ? join(folder, index + '.jpg') : undefined
    if (!file || !(await lstat(file).catch(() => null))?.isFile()) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  }
  if (hostname === 'sound') {
    const id = pathname.slice(1)
    if (!(await library()).some(s => s.id === id)) return new Response(null, { status: 404 })
    const file = soundFile(id)
    const info = await lstat(file).catch(() => null)
    if (!info?.isFile()) return new Response(null, { status: 404 })
    return streamFile(file, info.size, request.headers.get('range'))
  }
  if (hostname === 'candidate') {
    const file = visuals?.video(pathname.slice(1))
    if (!file || session.directory !== visuals?.workspace.directory) return new Response(null, { status: 404 })
    return streamFile(file, (await lstat(file)).size, request.headers.get('range'))
  }
  if (hostname === 'sample') {
    const [, id, index] = pathname.split('/')
    const analysis = session.project.auto?.analyses.find(a => a.assetId === id)
    if (!analysis?.scenes[Number(index)]) return new Response(null, { status: 404 })
    const file = sample(session.directory, id, Number(index))
    if (!(await lstat(file).catch(() => null))?.isFile()) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  }
  const asset = (draftAssets ?? session.project.assets).find(a => a.id === pathname.slice(1))
  if (!asset || !['media', 'poster'].includes(hostname)) return new Response(null, { status: 404 })
  const proxy = previewPath(session.directory, asset)
  let file = join(session.directory, asset.path)
  if (hostname === 'poster') file = poster(session.directory, asset.id)
  else if (asset.kind !== 'image' && (await lstat(proxy).catch(() => null))?.isFile()) file = proxy
  const info = await lstat(file).catch(() => null)
  if (!info?.isFile()) return new Response(null, { status: 404 })
  if (hostname === 'media' && asset.kind !== 'image') return streamFile(file, info.size, request.headers.get('range'))
  return net.fetch(pathToFileURL(file).href)
}

async function pickMedia(window: BrowserWindow) {
  return (await dialog.showOpenDialog(window, {
    title: 'Import media', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Media', extensions }],
  })).filePaths
}

async function importMedia(window: BrowserWindow, paths?: string[]) {
  const session = current()
  const files = paths ?? await pickMedia(window)
  const errors: string[] = []
  const assets: Asset[] = []
  job = new AbortController()
  try {
    for (const [i, file] of files.entries()) {
      const name = basename(file)
      const report = (stage: string) => window.webContents.send('progress',
        { stage, name, index: i + 1, total: files.length })
      try {
        assets.push(await importFile(session.directory, file, job.signal, report))
      } catch (error) {
        if (job.signal.aborted) break
        errors.push(name + ' — ' + (error as Error).message)
      }
      if (job.signal.aborted) break
    }
    if (assets.length) await session.addAssets(assets)
    return { workspace: session.state(), errors }
  } finally {
    job = undefined
  }
}

async function setup(window: BrowserWindow) {
  const file = join(app.getPath('userData'), 'settings.json')
  let settings = await readSettings(file, join(app.getPath('home'), 'Documents', 'secondfilmlab-projects'))
  let codex: Codex | undefined
  let chatting = false

  function disconnect() {
    codex?.close()
    codex = undefined
  }
  window.on('closed', disconnect)
  window.webContents.on('render-process-gone', disconnect)
  window.webContents.on('did-start-loading', disconnect)

  async function update(next: Settings) {
    await writeJson(file, next)
    settings = next
    return settings
  }

  async function remember(session: Session) {
    const { directory, project: { title, format } } = session
    const recent = settings.recent.filter(item => item.directory !== directory)
    await update({ ...settings, recent: [{ directory, title, format }, ...recent].slice(0, 12) })
    if (active !== session) {
      disconnect()
      await visuals?.close()
      visuals = undefined
    }
    active = session
    return session.state()
  }

  // One writer for project files, including during native dialogs and imports.
  function handle<T extends unknown[]>(channel: string, action: (...args: T) => unknown) {
    ipcMain.handle(channel, async (event, ...args: T) => {
      if (event.senderFrame !== window.webContents.mainFrame) throw new Error('Unexpected frame')
      if (busy) throw new Error('Wait for the current operation to finish.')
      busy = true
      try { return await action(...args) } finally { busy = false }
    })
  }

  handle('settings', () => settings)
  handle('choose-root', async () => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: 'Choose project storage', properties: ['openDirectory', 'createDirectory'],
    })
    return filePaths.length ? update({ ...settings, root: filePaths[0] }) : settings
  })
  async function create(details: Details) {
    const data = await book()
    return remember(await Session.create(settings.root, details, data.styles.find(s => s.id === data.defaultId)))
  }
  handle('create', create)
  handle('create-from-media', async (details: Details) => {
    const files = await pickMedia(window)
    if (!files.length) return
    await create(details)
    return importMedia(window, files)
  })
  handle('styles', async () => publicBook(await book()))
  handle('style-save', async (style: Style, mode: 'project' | 'save' | 'default', observations?: string) => {
    const session = current()
    if (mode !== 'project') {
      const data = await book()
      data.styles = [...data.styles.filter(s => s.id !== style.id), style]
      if (mode === 'default') data.defaultId = style.id
      await saveBook(data)
      if (mode === 'default' && observations?.trim()) await saveObservations(settings.root, observations)
    }
    await session.edit(session.project.tracks, { style })
    return session.state()
  })
  handle('remember', async (preference: Preference) => rememberPreference(settings.root, preference))
  handle('grade-save', async (name: string, grade: Grade) => {
    const data = await book()
    data.grades = { ...data.grades, [name]: grade }
    await saveBook(data)
    return data.grades
  })
  handle('reference-remove', async (id: string) => {
    const data = await book()
    data.references = data.references.filter(r => r.id !== id)
    for (const s of data.styles) s.references = s.references.filter(r => r !== id)
    return saveBook(data)
  })
  const styleProgress = (data: Progress) => window.webContents.send('style-progress', data)
  handle('inspiration', async () => {
    const error = await shell.openPath(await prepareGuide(settings.root))
    if (error) throw new Error(error)
  })
  handle('reference-import', async (folder: boolean) => {
    const extensions = ['txt', 'md', 'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm']
    let files: string[]
    if (folder) {
      files = await referenceFiles(settings.root, extensions)
      if (!files.length) throw new Error('The guides load automatically. Add videos or other notes to Inspiration to import them.')
    } else {
      files = (await dialog.showOpenDialog(window, {
        title: 'Choose reference videos or style notes', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Videos and notes', extensions }],
      })).filePaths
      if (!files.length) return
    }
    job = new AbortController()
    try { return await linkReferences(files, job.signal, styleProgress) }
    finally { job = undefined }
  })
  handle('style-analyse', async (profile: Style, choice: ModelChoice & { codex: boolean }) => {
    job = new AbortController()
    const directory = join(app.getPath('userData'), 'codex', current().project.id)
    try { return await analyseStyle(current().state(), directory, profile, choice, job.signal, styleProgress) }
    finally { job = undefined }
  })
  handle('show-evidence', async (kind: string, id: string) => {
    const { folder } = await evidence(kind, id)
    if (!(await lstat(folder)).isDirectory()) throw new Error('Evidence folder missing.')
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  })
  handle('open', async (index?: number) => {
    if (index !== undefined) return remember(await Session.open(settings.recent[index].directory))
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: 'Open project.json', properties: ['openFile'], filters: [{ name: 'Projects', extensions: ['json'] }],
    })
    if (!filePaths.length) return
    if (basename(filePaths[0]) !== 'project.json') throw new Error('Select project.json.')
    return remember(await Session.open(dirname(filePaths[0])))
  })
  handle('save', async (input?: Details) => {
    await current().save(input)
    return remember(current())
  })
  handle('edit', (tracks: Track[], script?: string, writing?: Writing) => {
    const session = current()
    return session.edit(tracks, { script: script ?? session.project.script, writing: writing ?? session.project.writing })
  })
  // Source copies are immutable. Reading one need not wait for a draft autosave.
  ipcMain.handle('source', (event, id: string) => {
    if (event.senderFrame !== window.webContents.mainFrame) throw new Error('Unexpected frame')
    return readSource(current().state(), id)
  })
  handle('attach', async (url?: string) => {
    const session = current()
    const files = url ? [url] : (await dialog.showOpenDialog(window, {
      title: 'Attach PDFs', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })).filePaths
    const writing = session.project.writing
    const sources = [...writing?.sources ?? []]
    job = new AbortController()
    try {
      for (const [i, value] of files.entries()) {
        window.webContents.send('progress', { stage: 'Reading source', name: url || basename(value), index: i + 1, total: files.length })
        sources.push(await extractSource(session.directory, url ? 'url' : 'pdf', value, job.signal))
      }
      if (files.length) await session.edit(session.project.tracks, { writing: { ...writing, sources } })
      return session.state()
    } finally {
      job = undefined
    }
  })

  // Reserve the project writer until the last chunk has reached disk.
  let take: { id: string; file: FileHandle } | undefined
  ipcMain.handle('take-start', async event => {
    if (event.senderFrame !== window.webContents.mainFrame || busy || chatting) throw new Error('Finish the current operation first.')
    busy = true
    try {
      const id = randomUUID()
      take = { id, file: await open(join(current().directory, 'media', id + '.webm'), 'wx') }
    } catch (error) {
      busy = false
      throw error
    }
  })
  ipcMain.handle('take-write', (event, bytes: ArrayBuffer) => {
    if (event.senderFrame !== window.webContents.mainFrame || !take) throw new Error('No active recording.')
    return take.file.writeFile(new Uint8Array(bytes))
  })
  ipcMain.handle('take-finish', async event => {
    if (event.senderFrame !== window.webContents.mainFrame || !take) throw new Error('No active recording.')
    const { file, id } = take
    take = undefined
    try {
      await file.close()
      const session = current()
      await session.addAssets([await finishTake(session.directory, id)])
      return session.state()
    } catch (error) {
      throw new Error('Check media/' + id + '.webm in the project. ' + (error as Error).message)
    } finally {
      busy = false
    }
  })
  window.on('close', () => { if (take) window.webContents.send('take-stop') })
  window.webContents.on('render-process-gone', () => {
    if (take) {
      void take.file.close()
      take = undefined
      busy = false
    }
  })

  // Chat may take a while. Keep the editor usable and reserve the writer only
  // for committing the finished turn, provided the original snapshot still matches.
  ipcMain.handle('connect', async (event, fresh: boolean) => {
    if (event.senderFrame !== window.webContents.mainFrame || chatting) throw new Error('Cannot connect now.')
    disconnect()
    const directory = join(app.getPath('userData'), 'codex', current().project.id)
    const client = new Codex(directory, data => window.webContents.send('chat-event', data))
    codex = client
    try {
      return await client.connect(fresh)
    } catch (error) {
      if (codex === client) disconnect()
      throw error
    }
  })
  ipcMain.handle('chat', async (event, request: ChatRequest): Promise<ChatResult> => {
    if (event.senderFrame !== window.webContents.mainFrame || !codex) throw new Error('Reconnect to Codex.')
    if (chatting || busy) throw new Error('Wait for the current operation to finish.')
    const client = codex
    const session = current()
    const before = session.state()
    chatting = true
    try {
      const { text, draft, preference } = await client.ask(await withGuide(settings.root, before), request)
      if (draft.project === before.project) return { text, preference }
      if (busy || codex !== client || session !== active || session.project !== before.project) {
        throw new Error('Project changed during the turn. No Codex edits saved. Ask again on the current timeline.')
      }
      busy = true
      try {
        const { tracks, script, writing, assets } = draft.project
        await session.edit(tracks, { script, writing, assets })
        return { text, preference, workspace: session.state(), clipId: draft.clipId }
      } finally {
        busy = false
      }
    } finally {
      chatting = false
    }
  })
  ipcMain.on('chat-cancel', () => codex?.cancel())
  ipcMain.on('disconnect', disconnect)
  // Let the player resolve new media without touching the saved project or its undo history.
  function editReporter(signal: AbortSignal): EditReport {
    return (progress, draft) => {
      if (signal.aborted || job?.signal !== signal) return
      if (draft) {
        draftAssets = draft.assets
        progress = { ...progress, draft: {
          tracks: draft.tracks, assets: draft.assets, speech: speechTimes(draft.auto?.analyses),
        } }
      }
      window.webContents.send('progress', progress)
    }
  }

  handle('review', async (request: ReviewRequest) => {
    if (chatting) throw new Error('Finish the current Codex turn first.')
    const session = current()
    const directory = join(app.getPath('userData'), 'codex', session.project.id)
    job = new AbortController()
    const report = editReporter(job.signal)
    try {
      report({ steps: ['Review draft', 'Save'], stage: 'Preparing review', index: 0, total: 0, name: '' })
      const ws = request.codex ? await withGuide(settings.root, session.state()) : session.state()
      const next = await review(ws, request, directory, job.signal, report)
      job.signal.throwIfAborted()
      report({ step: 'Save', stage: 'Saving review', index: 0, total: 0, name: '' })
      await session.edit(next.tracks, { review: next.review })
      return session.state()
    } catch (error) {
      if (!job.signal.aborted) throw error
    } finally {
      draftAssets = undefined
      job = undefined
    }
  })
  handle('auto-edit', async (request: AutoRequest) => {
    if (chatting) throw new Error('Finish the current Codex turn first.')
    const session = current()
    const directory = join(app.getPath('userData'), 'codex', session.project.id)
    job = new AbortController()
    const report = editReporter(job.signal)
    try {
      report({ steps: editSteps(request), stage: 'Preparing footage', index: 0, total: 0, name: '' })
      await update({ ...settings, auto: { ...request.options, brief: '', musicId: '', duck: 0 } })
      const ws = request.options.codex ? await withGuide(settings.root, session.state()) : session.state()
      let cut = await autoEdit(ws, request, directory, job.signal, report)
      const length = lengthFrames(cut.tracks)
      if (!request.analyseOnly && length) {
        const clip = ws.project.tracks.flatMap(t => t.clips).find(c => c.id === request.clipId)
        const from = request.scope === 'clip' && clip ? clip.start : request.scope === 'range' ? request.from : 0
        const to = request.scope === 'clip' && clip ? clip.start + clip.duration : request.scope === 'range' ? request.to : length
        cut = await review({ ...ws, project: cut }, { ...request, from, to: Math.min(to, length),
          codex: request.options.codex, brief: request.options.brief }, directory, job.signal, report)
      }
      job.signal.throwIfAborted()
      report({ step: 'Save', stage: 'Saving project', index: 0, total: 0, name: '' })
      await session.edit(cut.tracks, { auto: cut.auto, assets: cut.assets, ...(request.analyseOnly ? {} : { review: cut.review }) })
      return session.state()
    } catch (error) {
      if (!job.signal.aborted) throw error
    } finally {
      draftAssets = undefined
      job = undefined
    }
  })
  handle('scene-note', async (id: string, index: number, note: string, manualTop?: number) => {
    const session = current()
    const auto = structuredClone(session.project.auto)
    const scene = auto?.analyses.find(a => a.assetId === id)?.scenes[index]
    if (!scene || typeof note !== 'string') throw new Error('Unknown scene.')
    scene.note = note
    if (manualTop !== undefined && (!Number.isFinite(manualTop) || manualTop < 0 || manualTop > 100)) {
      throw new Error('Choose a clearance between 0 and 100%.')
    }
    scene.manualTop = manualTop
    await session.edit(session.project.tracks, { auto })
    return session.state()
  })
  handle('sounds', library)
  handle('rename-sound', renameSound)
  handle('import-sounds', async (type: Sound['type'], tags: string) => {
    if (type !== 'music' && type !== 'effect') throw new Error('Choose music or effects.')
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: 'Import authorised ' + (type === 'music' ? 'music' : 'effects'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'm4a', 'aac', 'ogg'] }],
    })
    job = new AbortController()
    const errors: string[] = []
    try {
      for (const file of filePaths) {
        try { await importSound(file, type, tags, job.signal) }
        catch (error) {
          if (job.signal.aborted) break
          errors.push(basename(file) + ' · ' + (error as Error).message)
        }
      }
      return { sounds: await library(), errors }
    } finally { job = undefined }
  })
  handle('insert-sound', async (id: string, start: number) => {
    const session = current()
    const sound = (await library()).find(s => s.id === id)
    if (!sound) throw new Error('Choose a sound first.')
    job = new AbortController()
    try {
      const { project, clip } = await insertSound(session.state(), session.project, sound, { start }, job.signal)
      job.signal.throwIfAborted()
      await session.edit(project.tracks, { assets: project.assets })
      return { workspace: session.state(), clip }
    } finally { job = undefined }
  })
  handle('clean-voice', async (id: string, strength: number, room: boolean, all: boolean) => {
    const session = current()
    const clips = session.project.tracks.flatMap(t => t.clips)
    const chosen = clips.find(c => c.id === id)
    if (!chosen?.assetId) throw new Error('Choose a recording first.')
    const ids = all ? clips.filter(c => c.assetId === chosen.assetId).map(c => c.id) : [id]
    job = new AbortController()
    try {
      window.webContents.send('progress', { stage: 'Preparing speech', index: 0, total: 0, name: '' })
      const project = await cleanVoice(session.state(), session.project, ids, strength, room, job.signal)
      job.signal.throwIfAborted()
      await session.edit(project.tracks, { assets: project.assets })
      return session.state()
    } finally { job = undefined }
  })
  handle('visual-search', async (query: VisualQuery) => {
    const session = current()
    await visuals?.close()
    visuals = new Visuals(session.state())
    const controller = job = new AbortController()
    try {
      const image = query.kind === 'generate' ? await generateStill(join(app.getPath('userData'), 'codex', session.project.id),
        session.state(), query.query, controller.signal, query.model) : undefined
      return await visuals.search(query, controller.signal, image)
    } finally {
      job = undefined
    }
  })
  handle('visual-preview', async (id: string) => {
    job = new AbortController()
    try { await visuals?.prepare(id, job.signal) } finally { job = undefined }
  })
  handle('visual-import', async (id: string, crop: Crop | undefined, permission: boolean, frame?: number) => {
    const session = current()
    if (!visuals || visuals.workspace.directory !== session.directory) throw new Error('Search again.')
    job = new AbortController()
    try {
      const { assets, tracks, format } = session.project
      const asset = await visuals.acquire(id, assets, job.signal, crop, permission)
      job.signal.throwIfAborted()
      const clip = frame == null ? undefined : newClip(asset, format.fps, frame, true)
      const next = clip ? place(tracks, tracks.find(t => t.name === 'Overlay')!.id, clip) : tracks
      if (clip || !assets.includes(asset)) await session.edit(next, { assets: assets.includes(asset) ? assets : [...assets, asset] })
      return { workspace: session.state(), asset, clip }
    } finally { job = undefined }
  })
  handle('visual-link', async (value: string) => {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid source URL.')
    await shell.openExternal(url.href)
  })
  handle('visual-close', async () => {
    await visuals?.close()
    visuals = undefined
  })
  let lastExport: string | undefined
  handle('copy-text', (text: string) => clipboard.writeText(text))
  handle('suggest-post', async (choice: ModelChoice) => {
    const ws = await withGuide(settings.root, current().state())
    const directory = join(app.getPath('userData'), 'codex', ws.project.id)
    job = new AbortController()
    try { return await draftPost(ws, directory, choice, job.signal) }
    finally { job = undefined }
  })
  handle('export', async (options: ExportOptions) => {
    const { directory, project } = current()
    const length = lengthFrames(project.tracks)
    if (!length) throw new Error('Add a clip before exporting.')
    if (options.cover != null && (!Number.isInteger(options.cover) || options.cover < 0 || options.cover >= length)) {
      throw new Error('Choose a cover frame inside the video.')
    }
    const { filePath } = await dialog.showSaveDialog(window, {
      title: 'Export H.264 / AAC', filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      defaultPath: join(directory, 'exports', basename(directory) + '.mp4'),
    })
    if (!filePath) return
    if (extname(filePath).toLowerCase() !== '.mp4' ||
      project.assets.some(a => join(directory, a.path).toLowerCase() === filePath.toLowerCase())) {
      throw new Error('Choose an MP4 destination outside the source media.')
    }
    job = new AbortController()
    const report = (data: Progress) => window.webContents.send('progress', data)
    report({ stage: 'Preparing export', name: basename(filePath), index: 0, total: 100 })
    try {
      const { exportFilm, saveExtras } = await import('./export.js')
      const format = exportFormat(options.vertical, project.format.fps)
      await exportFilm(directory, { ...project, format }, filePath, job.signal, report)
      lastExport = filePath
      if (options.cover != null || options.description) {
        report({ stage: 'Saving export extras', name: basename(filePath), index: 0, total: 0 })
        try { await saveExtras(filePath, options, format.fps, job.signal) }
        catch (error) { throw new Error('MP4 saved to ' + filePath + '. Extras incomplete. ' + (error as Error).message) }
      }
      return filePath
    } catch (error) {
      if (!job.signal.aborted) throw error
    } finally {
      job = undefined
    }
  })
  handle('show-export', () => { if (lastExport) shell.showItemInFolder(lastExport) })
  handle('history', async (direction: 'undo' | 'redo') => {
    await current().history(direction)
    return remember(current())
  })
  handle('reveal', () => shell.showItemInFolder(join(current().directory, 'project.json')))
  handle('preview', async (id: string) => {
    const { directory, project, missing } = current()
    const asset = project.assets.find(item => item.id === id)
    if (!asset || missing.includes(id) || asset.kind === 'image') throw new Error('Invalid media')
    job = new AbortController()
    window.webContents.send('progress', { stage: 'Building preview', name: asset.name, index: 1, total: 1 })
    try {
      await makePreview(directory, asset, job.signal)
    } finally {
      job = undefined
    }
  })
  handle('import', (paths?: string[]) => importMedia(window, paths))
  ipcMain.on('cancel', () => job?.abort())
}

async function start() {
  app.setAppUserModelId('com.secondailab.secondfilmlab')
  protocol.handle('lab', serve)
  const window = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 650,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#191a1d', symbolColor: '#e9eaec', height: 46 },
    backgroundColor: '#121315', autoHideMenuBar: true, show: false,
    webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.removeMenu()
  window.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url !== 'about:blank' || frameName !== 'prompter') return { action: 'deny' }
    return { action: 'allow', overrideBrowserWindowOptions: {
      alwaysOnTop: true, autoHideMenuBar: true, minWidth: 420, minHeight: 260, backgroundColor: '#101114',
    } }
  })
  let reader: Electron.WebContents | undefined
  window.webContents.on('did-create-window', child => {
    reader = child.webContents
    child.on('closed', () => { reader = undefined })
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.webContents.on('will-navigate', event => event.preventDefault())
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  const allowed = (contents: Electron.WebContents | null, permission: string) =>
    (contents === window.webContents && (permission === 'media' || permission === 'fullscreen'))
    || (contents === reader && permission === 'fullscreen')
  window.webContents.session.setPermissionCheckHandler(allowed)
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(allowed(contents, permission) && details.isMainFrame))
  window.on('close', event => {
    if (busy) { event.preventDefault(); job?.abort() }
  })
  await setup(window)
  await window.loadFile(join(__dirname, '../ui/index.html'))
  window.show()
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus())
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('Cannot start secondfilmlab', error.message)
    app.quit()
  })
  app.on('window-all-closed', () => app.quit())
} else app.quit()
