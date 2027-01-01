import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { Asset } from '../project'

const execute = promisify(execFile)
const images = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg']
export const extensions = [...images, 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg']
const formats = 'mov,matroska,avi,mp3,wav,flac,aac,ogg,image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,gif'

// Restrict input to single local media files. Never follow playlists or remote URLs.
export async function run(tool: 'ffprobe' | 'ffmpeg', args: string[], signal: AbortSignal) {
  const local = join(__dirname, '../../.tools', tool + '.exe')
  const binary = existsSync(local) ? local : tool + '.exe'
  try {
    const result = await execute(binary, ['-v', 'error', '-protocol_whitelist', 'file',
      '-format_whitelist', formats, ...args], { windowsHide: true, signal })
    return result.stdout
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string }
    if (failure.code === 'ENOENT') {
      throw new Error(tool + ' missing. Run npm.cmd run setup:ffmpeg and try again.')
    }
    if (failure.stderr) throw new Error(failure.stderr.trim().split('\n').at(-1))
    throw error
  }
}

type Stream = {
  codec_type: string
  codec_name: string
  disposition?: { attached_pic: number }
  width: number
  height: number
  avg_frame_rate: string
  nb_read_packets?: string
  sample_rate: string
  side_data_list?: { rotation?: number }[]
  tags?: { rotate?: string }
}

export async function inspect(file: string, signal: AbortSignal) {
  // Chromium's variable-rate WebM may report the 1000 Hz time base as its frame rate.
  const count = extname(file) === '.webm' ? ['-count_packets'] : []
  const json = await run('ffprobe', [...count, '-show_streams', '-show_format', '-of', 'json', file], signal)
  const { streams, format }: { streams: Stream[]; format: { duration: string } } = JSON.parse(json)
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find(s => s.codec_type === 'audio')
  const image = images.includes(extname(file).slice(1))
  if (!video && (!audio || image)) throw new Error('No readable media stream')
  const kind = image ? 'image' : video ? 'video' : 'audio'
  const duration = image ? undefined : Number(format.duration)
  if (!image && (!duration || !Number.isFinite(duration))) throw new Error('Unknown media duration')
  const rotation = video?.side_data_list?.find(d => d.rotation != null)?.rotation ?? Number(video?.tags?.rotate ?? 0)
  const rotated = Math.abs(rotation) % 180 === 90
  const [n, d] = video?.avg_frame_rate.split('/').map(Number) ?? []
  const packets = Number(video?.nb_read_packets)
  const fps = duration && packets ? packets / duration : d ? n / d : undefined
  return {
    kind, duration, rotation,
    width: rotated ? video?.height : video?.width,
    height: rotated ? video?.width : video?.height,
    fps: image ? undefined : fps,
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    sampleRate: audio ? Number(audio.sample_rate) : undefined,
  } satisfies Partial<Asset>
}

export function poster(directory: string, id: string) {
  return join(directory, 'cache', id + '.png')
}

// Accept only silent online video. Normalise Ogg/Theora and WebM for the player.
export async function silentVideo(file: string, signal: AbortSignal) {
  const info = await inspect(file, signal)
  if (info.kind !== 'video' || info.audioCodec) throw new Error('Online clips must contain video and no audio track.')
  if (info.duration! > 180) throw new Error('Choose a clip under three minutes.')
  if (info.videoCodec === 'h264' && file.endsWith('.mp4')) return file
  const target = file + '.mp4'
  await run('ffmpeg', ['-nostdin', '-i', file, '-an', '-vf',
    "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', target], signal)
  return target
}

export function previewPath(directory: string, asset: Asset) {
  return join(directory, 'cache', asset.id + (asset.kind === 'audio' ? '.m4a' : '.mp4'))
}

// MediaRecorder streams WebM without a final duration or seek index.
// Remux locally without re-encoding. Keep the captured file if finishing fails.
export async function finishTake(directory: string, id: string): Promise<Asset> {
  const path = 'media/' + id + '.webm'
  const file = join(directory, path)
  const temp = file + '.' + randomUUID() + '.webm'
  const signal = new AbortController().signal
  if ((await stat(file)).size < 2) throw new Error('The camera supplied no frames. Wait for the live preview and try again.')
  try {
    await run('ffmpeg', ['-nostdin', '-i', file, '-c', 'copy', temp], signal)
    const metadata = await inspect(temp, signal)
    await run('ffmpeg', ['-nostdin', '-i', temp, '-frames:v', '1', '-vf',
      'scale=400:260:force_original_aspect_ratio=decrease', poster(directory, id)], signal)
    await rename(temp, file)
    return { id, path, name: 'Take ' + new Date().toLocaleString(), bytes: (await stat(file)).size, ...metadata }
  } finally {
    await rm(temp, { force: true })
  }
}

// Generate only on decoder failure. The original stays the canonical source.
export async function makePreview(directory: string, asset: Asset, signal: AbortSignal) {
  const target = previewPath(directory, asset)
  const tmp = target + '.' + randomUUID() + extname(target)
  const video = asset.kind === 'audio' ? ['-vn'] : [
    '-vf', "scale='min(iw,1280)':'min(ih,1280)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-pix_fmt', 'yuv420p',
  ]
  try {
    await run('ffmpeg', ['-nostdin', '-i', join(directory, asset.path), ...video,
      '-c:a', 'aac', '-movflags', '+faststart', tmp], signal)
    await rename(tmp, target)
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function importFile(directory: string, source: string, signal: AbortSignal,
  report: (stage: string) => void): Promise<Asset> {
  const ext = extname(source).slice(1).toLowerCase()
  if (!extensions.includes(ext)) throw new Error('Unsupported file type')
  const info = await stat(source)
  if (!info.isFile() || !info.size) throw new Error('Expected a non-empty file')
  const id = randomUUID()
  const path = 'media/' + id + '.' + ext
  const file = join(directory, path)
  const thumbnail = poster(directory, id)
  try {
    report('Copying')
    await pipeline(createReadStream(source), createWriteStream(file, { flags: 'wx' }), { signal })
    const asset = { id, path, name: basename(source), bytes: info.size }
    // Chromium displays SVGs only in an isolated image context. FFmpeg lacks an SVG decoder.
    if (ext === 'svg') return { ...asset, kind: 'image', videoCodec: 'svg' }
    report('Reading metadata')
    const metadata = await inspect(file, signal)
    if (metadata.kind !== 'image') {
      report(metadata.kind === 'audio' ? 'Generating waveform' : 'Generating thumbnail')
      const input = metadata.kind === 'audio'
        ? ['-i', file, '-filter_complex', 'showwavespic=s=400x160:colors=0x76dbc8']
        : ['-ss', String(Math.min(1, metadata.duration! / 4)), '-i', file, '-vf', 'scale=400:260:force_original_aspect_ratio=decrease']
      await run('ffmpeg', ['-nostdin', ...input, '-frames:v', '1', thumbnail], signal)
    }
    return { ...asset, ...metadata }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      await Promise.all([file, thumbnail].map(path => rm(path, { force: true })))
    }
    throw error
  }
}
