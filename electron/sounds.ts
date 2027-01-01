import { randomUUID } from 'node:crypto'
import { addBeats, analyse, beatVersion } from './beats'
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Asset, Sound, Workspace } from '../project'
import { importFile, inspect, run } from './media'
import { writeJson } from './projects'

const root = join(process.env.LOCALAPPDATA!, 'secondfilmlab', 'audio')
const index = join(root, 'library.json')
const rate = 48000

export function soundFile(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid sound ID.')
  return join(root, id + '.wav')
}

// Short, original non-musical transients. Generate once on first library access.
function effect(name: string, seconds: number) {
  const count = Math.round(rate * seconds)
  const wav = Buffer.alloc(44 + count * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(count * 2, 40)
  let air = 0
  const taps = [0, .072, .165, .221, .345]
  for (let i = 0; i < count; i++) {
    const t = i / rate
    const noise = Math.random() * 2 - 1
    const p = t / seconds
    air += (noise - air) * (.015 + .33 * p)
    let sample = 0
    if (name === 'Whoosh') sample = air * 1.8 * Math.sin(Math.PI * p) ** 2
    if (name === 'Impact') sample = (.92 * Math.sin(2 * Math.PI * (94 - 65 * t) * t) + air) * Math.exp(-10 * t)
    if (name === 'Pop') sample = Math.sin(2 * Math.PI * (810 - 2300 * t) * t) * Math.exp(-32 * t)
    if (name === 'Click') sample = (noise + Math.sin(11600 * t)) * Math.exp(-140 * t)
    if (name === 'Typing') {
      for (const tap of taps) if (t >= tap) {
        sample += (noise + .6 * Math.sin((t - tap) * 3200)) * Math.exp(-110 * (t - tap))
      }
    }
    const edge = Math.min(1, i / 24, (count - i) / 240)
    wav.writeInt16LE(Math.round(Math.tanh(sample) * edge * 26000), 44 + i * 2)
  }
  return wav
}

let initial: Promise<Sound[]> | undefined
async function load() {
  await mkdir(root, { recursive: true })
  const saved = await readFile(index, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (saved !== undefined) {
    const sounds: Sound[] = JSON.parse(saved, (key, value) => key === 'onsets' ? undefined : value)
    let changed = false
    for (const sound of sounds) {
      if (sound.type !== 'music' || sound.beats?.version === beatVersion) continue
      const path = soundFile(sound.id)
      if (!(await lstat(path).catch(() => null))?.isFile()) continue
      if (await addBeats(path, sound)) changed = true
    }
    if (changed) await writeJson(index, sounds)
    return sounds
  }
  const sounds: Sound[] = []
  for (const [name, duration] of Object.entries({ Click: .08, Typing: .43, Pop: .16, Whoosh: .42, Impact: .58 })) {
    const id = randomUUID()
    await writeFile(soundFile(id), effect(name, duration), { flag: 'wx' })
    sounds.push({ id, name, duration, type: 'effect', tags: name.toLowerCase() + ', original',
      energy: name === 'Impact' ? 'High' : name === 'Click' ? 'Low' : 'Medium', levels: [] })
  }
  await writeJson(index, sounds)
  return sounds
}

export function library() {
  return initial ??= load().catch(error => { initial = undefined; throw error })
}

async function save(sounds: Sound[]) {
  await writeJson(index, sounds)
  initial = Promise.resolve(sounds)
  return sounds
}

export async function renameSound(id: string, name: string, tags: string, energy: Sound['energy'], bpm?: number) {
  const sounds = await library()
  if (!name.trim() || !sounds.some(s => s.id === id)) throw new Error('Select a sound and enter a name.')
  if (bpm != null && (!Number.isFinite(bpm) || bpm < 1 || bpm > 400)) throw new Error('Invalid tempo.')
  return save(sounds.map(s => s.id === id ? { ...s, name: name.trim(), tags: tags.trim(), bpm, energy } : s))
}

export async function importSound(path: string, type: Sound['type'], tags: string, signal: AbortSignal) {
  const sounds = await library()
  const id = randomUUID()
  const file = soundFile(id)
  const info = await inspect(path, signal)
  if (info.kind !== 'audio') throw new Error('Choose an authorised audio file.')
  try {
    await run('ffmpeg', ['-nostdin', '-i', path, '-vn', '-map_metadata', '-1', '-bitexact',
      '-ac', '2', '-ar', String(rate), '-c:a', 'pcm_s16le', file], signal)
    const metrics = await analyse(file, type === 'music')
    signal.throwIfAborted()
    const duration = ((await lstat(file)).size - 44) / (rate * 4)
    const sound = { id, name: basename(path, extname(path)), type, tags, duration, ...metrics }
    await save([...sounds, sound])
    return sound
  } catch (error) {
    await rm(file, { force: true })
    throw error
  }
}

export async function projectSound(workspace: Workspace, assets: Asset[], sound: Sound, signal: AbortSignal) {
  const existing = assets.find(a => a.sound?.id === sound.id && !workspace.missing.includes(a.id))
  if (existing) return existing
  const path = soundFile(sound.id)
  if (!(await lstat(path).catch(() => null))?.isFile()) throw new Error('Library file unavailable: ' + sound.name)
  const { id, type, tags, energy, bpm, name, beats } = sound
  const asset = await importFile(workspace.directory, path, signal, () => {})
  return { ...asset, name, sound: { id, name, type, tags, energy, bpm, beats } }
}
