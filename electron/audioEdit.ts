import { randomUUID } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Asset, AutoRequest, Clip, EditReport, Project, Sound, Workspace } from '../project'
import { end, fits, newClip, place, sourceFrames, track } from '../timeline'
import { run } from './media'
import { library, projectSound } from './sounds'

// Render the full source once. All its cuts use the same file and the same source offsets.
export async function cleanVoice(workspace: Workspace, project: Project, ids: string[], strength: number,
  room: boolean, signal: AbortSignal, automatic = false) {
  const clips = project.tracks.flatMap(t => t.clips).filter(c => ids.includes(c.id))
  if (!clips.length || !Number.isInteger(strength) || strength < 0 || strength > 100) throw new Error('Invalid voice settings.')
  const assets = [...project.assets]
  const voices = new Map<string, string>()
  for (const id of new Set(clips.map(c => c.assetId))) {
    const source = assets.find(a => a.id === id)
    if (!source?.audioCodec || source.sound || source.cleaned || !source.duration) throw new Error('Select an original recording with speech.')
    if (!strength) continue
    if (workspace.missing.includes(source.id)) throw new Error('Missing recording: ' + source.name)
    const existing = assets.find(a => a.cleaned?.source === source.id && a.cleaned.strength === strength
      && a.cleaned.room === room && !workspace.missing.includes(a.id))
    if (existing) { voices.set(source.id, existing.id); continue }

    const key = randomUUID()
    const path = 'media/' + key + '.wav'
    const dest = join(workspace.directory, path)
    const amount = strength / 100
    const filters = [
      'aresample=48000:async=1:first_pts=0', 'aformat=channel_layouts=mono',
      'highpass=f=' + Math.round(55 + amount * 45),
      // Flush the FFT filter and remove its 25 ms analysis delay.
      'apad=pad_dur=0.025', 'afftdn=nr=' + (3 + 13 * amount) + ':nf=-45:tn=1',
      'atrim=start=0.025', 'asetpts=PTS-STARTPTS',
      ...(room ? ['agate=threshold=0.018:ratio=2:range=0.4:attack=5:release=180'] : []),
      'acompressor=threshold=0.12:ratio=' + (1.2 + 2 * amount) + ':attack=12:release=170',
      'loudnorm=I=-16:TP=-2:LRA=9', 'aresample=48000', 'alimiter=limit=0.8:level=0:latency=1',
      'apad', 'atrim=duration=' + source.duration,
    ]
    try {
      await run('ffmpeg', ['-nostdin', '-copyts', '-start_at_zero', '-i', join(workspace.directory, source.path),
        '-map', '0:a:0', '-af', filters.join(','), '-c:a', 'pcm_s16le', dest], signal)
      const bytes = (await stat(dest)).size
      assets.push({ id: key, path, bytes, kind: 'audio', name: source.name + ' · Voice', duration: source.duration,
        sampleRate: 48000, audioCodec: 'pcm_s16le', cleaned: { source: source.id, strength, room } })
      voices.set(source.id, key)
    } catch (error) {
      await rm(dest, { force: true })
      throw error
    }
  }
  const tracks = project.tracks.map(t => ({ ...t, clips: t.clips.map(c => ids.includes(c.id)
    ? { ...c, voiceId: voices.get(c.assetId!), dry: false, autoVoice: automatic || undefined } : c) }))
  return { ...project, tracks, assets }
}

type Placement = {
  start: number; duration?: number; offset?: number; volume?: number; duck?: number
  fadeIn?: number; fadeOut?: number
}

export async function insertSound(workspace: Workspace, project: Project, sound: Sound, input: Placement,
  signal: AbortSignal, automatic = false) {
  const asset = await projectSound(workspace, project.assets, sound, signal)
  const music = sound.type === 'music'
  const fps = project.format.fps
  const offset = input.offset ?? 0
  const limit = sourceFrames(asset, fps) - offset
  const duration = Math.min(limit, input.duration ?? limit)
  if (!Number.isSafeInteger(duration) || duration < 1) throw new Error('Choose a range inside the sound.')
  const clip: Clip = {
    ...newClip(asset, fps, input.start, false), offset, duration,
    volume: input.volume ?? (music ? 32 : 40), duck: music ? input.duck : undefined,
    fadeIn: input.fadeIn ?? (music ? Math.min(Math.round(fps * .35), Math.floor(duration / 4)) : 0),
    fadeOut: input.fadeOut ?? (music ? Math.min(fps, Math.floor(duration / 3)) : 0),
    autoSound: automatic ? sound.type : undefined,
  }
  const name = music ? 'Music' : 'SFX'
  let tracks = project.tracks
  let row = tracks.find(t => t.name === name && fits(t, clip))
  if (!row) {
    row = track(name)
    tracks = [...tracks, row]
  }
  const assets = project.assets.includes(asset) ? project.assets : [...project.assets, asset]
  return { project: { ...project, assets, tracks: place(tracks, row.id, clip) }, clip }
}

// Replace only previous automatic cues in this selection. Preserve the outside
// portions of a music clip, including its playback position after the selection.
function clearCues(project: Project, from: number, to: number) {
  return project.tracks.map(t => ({ ...t, clips: t.clips.flatMap(c => {
    if (!c.autoSound || end(c) <= from || c.start >= to) return [c]
    const parts: Clip[] = []
    if (c.start < from) parts.push({ ...c, duration: from - c.start, fadeOut: 0 })
    if (end(c) > to) parts.push({ ...c, id: randomUUID(), start: to, duration: end(c) - to,
      offset: c.offset + to - c.start, fadeIn: 0 })
    return parts
  }) }))
}

export async function audioEdit(workspace: Workspace, project: Project, request: AutoRequest, retained: Clip[],
  signal: AbortSignal, report: EditReport) {
  if (!retained.length) return project
  const { options: o, scope } = request
  const { fps } = project.format
  const from = retained[0].start
  const to = end(retained.at(-1)!)
  const original = workspace.project.tracks.flatMap(t => t.clips).find(c => c.id === request.clipId)
  const until = scope === 'project' ? Infinity : scope === 'range' ? request.to : original ? end(original) : to
  project = { ...project, tracks: clearCues(project, scope === 'project' ? 0 : from, until) }
  const auto = project.auto!
  const preview = (stage: string) => report({ stage, name: '', index: 0, total: 0 }, project)
  preview('Preparing audio')
  if (o.cleanup) {
    const spoken = retained.filter(c => {
      const a = auto.analyses.find(a => a.assetId === c.assetId)
      return c.volume && !c.voiceId && a?.speech?.some(([start, stop]) => start * fps < c.offset + c.duration && stop * fps > c.offset)
    })
    if (spoken.length) {
      report({ stage: 'Cleaning recorded speech', name: '', index: 0, total: 0 })
      project = await cleanVoice(workspace, project, spoken.map(c => c.id), o.strength, o.room, signal, true)
      preview('Speech cleaned')
      auto.edits.push('Voice cleanup · ' + spoken.length + ' clips at ' + o.strength + '%')
    }
  }
  // Offline, only use a soundtrack the user explicitly selected.
  if (!o.codex && o.music && o.musicId) {
    const song = (await library()).find(s => s.id === o.musicId && s.type === 'music')
    if (!song) auto.edits.push('Selected soundtrack unavailable.')
    else if (!overlapsMusic(project, from, to)) {
      for (let start = from; start < to;) {
        signal.throwIfAborted()
        const added = await insertSound(workspace, project, song,
          { start, duration: to - start, volume: o.musicLevel, duck: o.duck }, signal, true)
        project = added.project
        start = end(added.clip)
      }
      auto.edits.push('Music · ' + song.name)
      preview('Soundtrack added')
    }
  }
  return project
}

export function overlapsMusic(project: Project, from: number, to: number) {
  return project.tracks.some(t => t.clips.some(c => c.start < to && end(c) > from
    && project.assets.some(a => a.id === c.assetId && a.sound?.type === 'music')))
}
