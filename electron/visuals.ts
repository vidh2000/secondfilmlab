import { BrowserWindow, nativeImage } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Asset, Candidate, Crop, VisualQuery, Workspace } from '../project'
import { importFile, silentVideo } from './media'
import { checkCrop } from '../timeline'
import { python } from './python'

type Result = Candidate & { download?: string; file?: string }
type Download = { name: string; source: string; url?: string; ext: string; html?: boolean; video?: boolean }

// URLs and project paths are separate inputs. The worker never gets a user-supplied output path.
function fetchPublic<T>(job: object, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ['-I', '-B', '-X', 'utf8', join(__dirname, '../../python/visual.py')],
      { windowsHide: true, timeout: 60000, signal })
    let output = '', error = ''
    proc.stdout.setEncoding('utf8').on('data', part => { output += part })
    proc.stderr.setEncoding('utf8').on('data', part => { error += part })
    proc.on('error', reject)
    proc.stdin.on('error', () => {})
    proc.on('close', code => {
      if (code !== 0) return reject(new Error(error.trim() || 'Visual retrieval stopped.'))
      try { resolve(JSON.parse(output)) } catch { reject(new Error('Invalid response from visual worker.')) }
    })
    proc.stdin.end(JSON.stringify(job))
  })
}

// Render a static copy in a separate, offline browser context without a preload or scripts.
async function screenshot(path: string, section: number, signal: AbortSignal) {
  const html = await readFile(path)
  const height = section * 900
  const win = new BrowserWindow({ show: false, width: 1440, height, useContentSize: true, frame: false,
    enableLargerThanScreen: true, webPreferences: { partition: randomUUID(), sandbox: true, offscreen: true,
      contextIsolation: true, nodeIntegration: false, javascript: false, backgroundThrottling: false } })
  const contents = win.webContents
  const close = () => { if (!win.isDestroyed()) win.destroy() }
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.session.setPermissionRequestHandler((_, __, done) => done(false))
    contents.session.webRequest.onBeforeRequest((details, done) =>
      done({ cancel: !details.url.startsWith('data:') && details.url !== 'lab://page/' }))
    contents.session.protocol.handle('lab', () => new Response(html, { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' data:; img-src data:; sandbox",
    } }))
    await win.loadURL('lab://page/')
    // A hidden Windows surface can finish loading before the compositor has painted.
    const image = await new Promise<Electron.NativeImage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Web capture timed out.')), 8000)
      contents.on('paint', (_, __, frame) => {
        if (frame.isEmpty()) return
        // Copy while the paint buffer is valid, at the monitor's native DPI.
        const bytes = frame.toPNG({ scaleFactor: frame.getScaleFactors()[0] })
        if (!bytes.length) return
        clearTimeout(timer)
        resolve(nativeImage.createFromBuffer(bytes))
      })
      contents.invalidate()
    })
    const size = image.getSize()
    const top = Math.round(size.height * (section - 1) / section)
    await writeFile(path, image.crop({ x: 0, y: top, width: size.width, height: size.height - top }).toPNG())
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}

function thumbnail(file: string) {
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) throw new Error('Cannot decode this image.')
  return 'data:image/jpeg;base64,' + image.resize({ width: Math.min(image.getSize().width, 800) }).toJPEG(82).toString('base64')
}

// Keep candidates private to one library search or Codex turn. Only chosen assets enter media/.
export class Visuals {
  private results = new Map<string, Result>()
  private folder: string

  constructor(readonly workspace: Workspace) {
    this.folder = join(workspace.directory, 'cache', randomUUID())
  }

  async search({ kind, query, page = 1 }: VisualQuery, signal: AbortSignal, generated?: Buffer) {
    if (!query.trim()) throw new Error('Enter a topic, source or URL.')
    if (!Number.isInteger(page) || page < 1 || (kind === 'url' && page > 6)) throw new Error('Invalid page or section.')
    let hits: Result[]
    if (kind === 'image' || kind === 'video') {
      hits = await fetchPublic<Result[]>({ kind, query }, signal)
      for (const hit of hits) {
        if (!hit.preview) continue
        const image = nativeImage.createFromDataURL(hit.preview)
        hit.preview = image.isEmpty() ? '' : image.resize({ width: 420 }).toDataURL()
      }
    } else {
      const source = this.workspace.project.writing?.sources?.find(s => s.id === query)
      const pdf = source?.pages ? join(this.workspace.directory, 'sources', source.id + '.pdf') : undefined
      if (pdf && (!/^[a-f0-9-]{36}$/.test(query) || !(await lstat(pdf)).isFile())) throw new Error('Missing PDF.')
      const permitted = !!source?.permitted || !!generated
      const dest = await this.temp()
      let info: Download
      if (generated) {
        const image = nativeImage.createFromBuffer(generated)
        if (image.isEmpty()) throw new Error('Codex did not return a readable image.')
        await writeFile(dest, image.toPNG())
        info = { name: query.slice(0, 100), source: 'Codex image generation', ext: 'png' }
      } else {
        info = await fetchPublic<Download>({ kind, query: source?.url || query, page, pdf, dest }, signal)
        if (info.html) {
          await screenshot(dest, page, signal)
          info.ext = 'png'
        }
      }
      const file = dest + '.' + info.ext
      await rename(dest, file)
      const name = (source?.title || info.name) + (kind === 'page' ? ' · p. ' + page : '')
      hits = [{ id: '', name, file: info.video ? await silentVideo(file, signal) : file, video: info.video,
        preview: info.video ? '' : thumbnail(file), source: info.source, url: info.url ?? source?.url,
        page: info.html || kind === 'page' ? page : undefined, needsPermission: !permitted,
        licence: generated ? 'AI-generated' : permitted ? 'User authorised' : 'Check usage rights' }]
    }
    return hits.map(hit => {
      hit.id = randomUUID()
      this.results.set(hit.id, hit)
      const { download, file, ...result } = hit
      return result
    })
  }

  private async temp() {
    await mkdir(this.folder, { recursive: true })
    return join(this.folder, randomUUID())
  }

  async prepare(id: string, signal: AbortSignal) {
    const item = this.results.get(id)
    if (!item) throw new Error('Search again to refresh this result.')
    if (!item.file) {
      const dest = await this.temp()
      const info = await fetchPublic<Download>({ kind: 'download', query: item.download, dest }, signal)
      if (!!info.video !== !!item.video) throw new Error('Unexpected media type.')
      const file = dest + '.' + info.ext
      await rename(dest, file)
      item.file = item.video ? await silentVideo(file, signal) : file
    }
    return item.file
  }

  video(id: string) {
    const hit = this.results.get(id)
    return hit?.video ? hit.file : undefined
  }

  async acquire(id: string, assets: Asset[], signal: AbortSignal, crop?: Crop, authorised = false) {
    const hit = this.results.get(id)
    if (!hit) throw new Error('Unknown visual result.')
    if (hit.needsPermission && !authorised) throw new Error('Usage unresolved. Authorise this source or choose an open alternative.')
    const { source, url, page, author, licenceUrl } = hit
    const licence = hit.needsPermission ? 'User authorised' : hit.licence
    const credit = { source, url, author, licence, licenceUrl, page, crop }
    const existing = assets.find(a => url && a.credit?.url === url && a.credit.page === page
      && JSON.stringify(a.credit.crop) === JSON.stringify(crop) && !this.workspace.missing.includes(a.id))
    if (existing) return existing
    let file = await this.prepare(id, signal)
    if (crop) {
      if (hit.video) throw new Error('Crop moving footage on its timeline clip.')
      checkCrop(crop)
      const image = nativeImage.createFromPath(file)
      const { width, height } = image.getSize()
      const cropped = image.crop({ x: Math.floor(crop.left * width / 100), y: Math.floor(crop.top * height / 100),
        width: Math.floor(crop.width * width / 100), height: Math.floor(crop.height * height / 100) })
      file = await this.temp() + '.png'
      await writeFile(file, cropped.toPNG())
    }
    const asset = await importFile(this.workspace.directory, file, signal, () => {})
    return { ...asset, name: hit.name, credit }
  }

  close() {
    return rm(this.folder, { recursive: true, force: true, maxRetries: 3 })
  }
}
