import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Asset, ChatRequest, ChatResult, Details, Progress, Settings, Track } from '../project'
import { Codex } from './codex'
import { lengthFrames } from '../timeline'
import { extensions, importFile, makePreview, poster, previewPath } from './media'
import { readSettings, Session, writeJson } from './projects'

protocol.registerSchemesAsPrivileged([{
  scheme: 'lab', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
}])

let active: Session | undefined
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

// The renderer can request an asset by ID only.
async function serve(request: Request) {
  const { hostname, pathname } = new URL(request.url)
  const session = current()
  const asset = session.project.assets.find(a => a.id === pathname.slice(1))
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

async function importMedia(window: BrowserWindow, paths?: string[]) {
  const session = current()
  const files = paths ?? (await dialog.showOpenDialog(window, {
    title: 'Import media', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Media', extensions }],
  })).filePaths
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
    if (active !== session) disconnect()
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
  handle('create', async (details: Details) => remember(await Session.create(settings.root, details)))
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
  handle('edit', (tracks: Track[], script?: string) =>
    current().edit(tracks, script === undefined ? undefined : { script }))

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
      const { text, draft } = await client.ask(before, request)
      if (draft.project === before.project) return { text }
      if (busy || codex !== client || session !== active || session.project !== before.project) {
        throw new Error('Project changed during the turn. No Codex edits saved. Ask again on the current timeline.')
      }
      busy = true
      try {
        const { tracks, script } = draft.project
        await session.edit(tracks, script === undefined ? undefined : { script })
        return { text, workspace: session.state(), clipId: draft.clipId }
      } finally {
        busy = false
      }
    } finally {
      chatting = false
    }
  })
  ipcMain.on('chat-cancel', () => codex?.cancel())
  ipcMain.on('disconnect', disconnect)
  let lastExport: string | undefined
  handle('export', async () => {
    const { directory, project } = current()
    if (!lengthFrames(project.tracks)) throw new Error('Add a clip before exporting.')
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
      const { exportFilm } = await import('./export.js')
      await exportFilm(directory, project, filePath, job.signal, report)
      lastExport = filePath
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
  protocol.handle('lab', serve)
  const window = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 650,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#191a1d', symbolColor: '#e9eaec', height: 46 },
    backgroundColor: '#121315', autoHideMenuBar: true, show: false,
    webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.removeMenu()
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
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
