import { createReadStream, existsSync } from 'node:fs'
import { lstat, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import { extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { makeCancelSignal, openBrowser, renderMedia, selectComposition } from '@remotion/renderer'
import type { ExportOptions, Project, Progress } from '../project'
import { run } from './media'
import type { FilmProps } from '../video/Film'
import { speechTimes } from '../video/audio'

const images: Record<string, string> = {
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
}

function localBrowser() {
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
    if (!root) continue
    for (const path of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']) {
      if (existsSync(join(root, path))) return join(root, path)
    }
  }
  throw new Error('Export needs a local installation of Chrome or Edge.')
}

// Sidecars are optional. Never overwrite a separately edited cover or caption.
export async function saveExtras(output: string, options: ExportOptions, fps: number, signal: AbortSignal) {
  const base = output.slice(0, -4)
  async function destination(suffix: string) {
    const name = base + suffix
    return (await lstat(name).catch(() => null)) ? base + '-' + randomUUID().slice(0, 8) + suffix : name
  }
  if (options.cover != null) {
    // Seek just before the frame boundary to avoid rounding into the next frame.
    const seconds = Math.max(0, options.cover - 0.1) / fps
    await run('ffmpeg', ['-nostdin', '-n', '-ss', String(seconds), '-i', output,
      '-frames:v', '1', '-q:v', '2', await destination('-cover.jpg')], signal)
  }
  if (options.description?.trim()) {
    await writeFile(await destination('-instagram.txt'), options.description.trim() + '\n', { flag: 'wx', signal })
  }
}

export async function exportFilm(directory: string, project: Project, output: string,
  signal: AbortSignal, report: (progress: Progress) => void, draft = false) {
  const browserExecutable = localBrowser()
  const ids = new Set(project.tracks.flatMap(row => row.clips.flatMap(c => [c.assetId, c.dry ? undefined : c.voiceId])))
  const assets = project.assets.filter(asset => ids.has(asset.id))
  const token = '/' + randomUUID() + '/'
  const files = new Map<string, string>()
  for (const asset of assets) {
    const file = join(directory, asset.path)
    if (!(await lstat(file).catch(() => null))?.isFile()) throw new Error('Missing media: ' + asset.name)
    files.set(token + asset.id, file)
  }

  // Headless Chrome cannot use Electron's lab: scheme. Expose only this render's
  // originals on a temporary loopback port, never the project folder or its proxies.
  const server = createServer((req, res) => {
    const file = files.get(req.url ?? '')
    if (!file) return res.writeHead(404).end()
    res.setHeader('Content-Type', images[extname(file)] ?? 'application/octet-stream')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    const stream = createReadStream(file)
    res.on('close', () => stream.destroy())
    stream.on('error', () => res.destroy()).pipe(res)
  })
  const temp = output + '.' + randomUUID() + '.mp4'
  const { cancel, cancelSignal } = makeCancelSignal()
  signal.addEventListener('abort', cancel)
  let browser
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Cannot open local render port.')
    const inputProps: FilmProps = {
      format: project.format, tracks: project.tracks, assets, speech: speechTimes(project.auto?.analyses),
      base: 'http://127.0.0.1:' + address.port + token,
    }
    signal.throwIfAborted()
    browser = await openBrowser('chrome', { browserExecutable, chromeMode: 'chrome-for-testing' })
    const options = { serveUrl: join(__dirname, '../render'), inputProps, puppeteerInstance: browser, cancelSignal }
    signal.throwIfAborted()
    const composition = await selectComposition({ ...options, id: 'Film' })
    async function render(gpu: boolean) {
      signal.throwIfAborted()
      let last = -1
      await renderMedia({
        ...options, composition, outputLocation: temp,
        codec: 'h264', audioCodec: 'aac', audioBitrate: '192K', enforceAudioTrack: true,
        scale: draft ? 1 / 3 : 1, jpegQuality: draft ? 82 : 94,
        concurrency: Math.min(6, Math.max(1, Math.floor(availableParallelism() / 2))),
        ...(gpu ? { hardwareAcceleration: 'required', videoBitrate: '16M' } as const
          : { x264Preset: 'veryfast', crf: 18 } as const),
        onProgress: ({ progress, stitchStage }) => {
          const index = Math.floor(progress * 100)
          if (last === index) return
          last = index
          report({ stage: draft ? 'Rendering review copy' : stitchStage === 'muxing' ? 'Finishing' : 'Rendering',
            name: gpu ? 'H.264 · NVENC' : 'H.264 · CPU', index, total: 100 })
        },
      })
    }
    try {
      await render(!draft)
    } catch (error) {
      if (draft || signal.aborted || !/nvenc|nvidia|hardware.accelerat|opening encoder/i.test(String(error))) throw error
      await rm(temp, { force: true })
      await render(false)
    }
    signal.throwIfAborted()
    await rename(temp, output)
  } finally {
    signal.removeEventListener('abort', cancel)
    server.close()
    server.closeAllConnections()
    await browser?.close({ silent: true })
    await rm(temp, { force: true, maxRetries: 3 })
  }
}
