import { randomUUID } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Asset, AutoRequest, Clip, Progress, Project, Sound, Workspace } from '../project'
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
    volume: input.volume ?? (music ? 32 : 40), duck: music ? input.duck ?? 72 : undefined,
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
  signal: AbortSignal, report: (data: Progress) => void) {
  if (!retained.length) return project
  const { options: o, scope } = request
  const { fps } = project.format
  const from = retained[0].start
  const to = end(retained.at(-1)!)
  const original = workspace.project.tracks.flatMap(t => t.clips).find(c => c.id === request.clipId)
  const until = scope === 'project' ? Infinity : scope === 'range' ? request.to : original ? end(original) : to
  project = { ...project, tracks: clearCues(project, scope === 'project' ? 0 : from, until) }
  const auto = project.auto!
  const stage = (stage: string, name = '') => report({ stage, name, index: 0, total: 0 })
  if (o.cleanup) {
    const spoken = retained.filter(c => {
      const a = auto.analyses.find(a => a.assetId === c.assetId)
      return c.volume && !c.voiceId && a?.speech?.some(([start, stop]) => start * fps < c.offset + c.duration && stop * fps > c.offset)
    })
    if (spoken.length) {
      stage('Cleaning recorded speech')
      project = await cleanVoice(workspace, project, spoken.map(c => c.id), o.strength, o.room, signal, true)
      auto.edits.push('Voice cleanup · ' + spoken.length + ' clips at ' + o.strength + '%')
    }
  }
  const assets = new Map(project.assets.map(a => [a.id, a]))
  const manual = project.tracks.flatMap(t => t.clips).filter(c => !c.autoSound && end(c) > from && c.start < to)
  const hasMusic = manual.some(c => assets.get(c.assetId!)?.sound?.type === 'music')
  const placed = manual.filter(c => assets.get(c.assetId!)?.sound?.type === 'effect')
  const music = o.music && !hasMusic && !/\b(no|without|remove) (background )?music\b/i.test(o.brief)
  const effects = o.effects && !/\b(no|without|remove) (sfx|sound effects)\b/i.test(o.brief)
  if (!music && !effects) return project
  const sounds = await library()
  const beats: number[] = []
  const energy = { Restrained: 'Low', Balanced: 'Medium', Fast: 'High' }[o.intensity]
  if (music) {
    const score = (s: Sound) => {
      const requested = [s.name, ...s.tags.split(',')].some(tag => tag.trim().length > 2 && o.brief.toLowerCase().includes(tag.trim().toLowerCase()))
      return (requested ? 10 : 0) + Number(s.energy === energy) * 2 + Number(s.duration * fps >= to - from)
        + Number(o.style === 'Talking head' && s.tags.includes('cinematic'))
    }
    const song = sounds.filter(s => s.type === 'music' && (!o.musicId || s.id === o.musicId))
      .sort((a, b) => score(b) - score(a))[0]
    if (!song || song.duration < 1) auto.summary += ' No suitable music found. Import or select a soundtrack in Audio.'
    else {
      stage('Placing music', song.name)
      let start = from
      // On short edits take the most energetic passage for a fast opening.
      while (start < to) {
        signal.throwIfAborted()
        const span = Math.round(song.duration * fps)
        const duration = Math.min(to - start, span)
        const high = song.levels.indexOf(Math.max(...song.levels))
        let offset = o.intensity === 'Fast' && high > 0
          ? Math.max(0, Math.min(span - duration, Math.round(span * high / song.levels.length) - fps)) : 0
        // Slip music to land an attack on the first cut without moving speech.
        const cut = retained.find(c => c.start > start && c.start < start + duration)
        if (cut) {
          const target = cut.start - start + offset
          const hit = song.onsets.find(s => Math.round(s * fps) >= target)
          if (hit != null && Math.round(hit * fps) - target <= fps) {
            offset = Math.min(span - duration, Math.round(hit * fps) - cut.start + start)
          }
        }
        const added = await insertSound(workspace, project, song,
          { start, duration, offset, volume: o.musicLevel, duck: o.duck }, signal, true)
        project = added.project
        for (const onset of song.onsets) {
          const at = start + Math.round(onset * fps) - offset
          if (at >= start && at < end(added.clip)) beats.push(at)
        }
        start = end(added.clip)
      }
      auto.edits.push('Music · ' + song.name + ' · ' + o.duck + '% speech ducking')
    }
  }
  if (!effects) return project

  // Prefer visible reveals over ordinary cuts. Captions never trigger a sound.
  const cues = new Map<number, string>()
  for (let i = 1; i < retained.length; i++) {
    const c = retained[i]
    if (c.punch !== retained[i - 1].punch) cues.set(c.start, c.punch ? 'Impact' : 'Whoosh')
    else if (o.intensity !== 'Restrained') cues.set(c.start, 'Click')
  }
  const shots = new Set(retained.map(c => c.id))
  for (const row of project.tracks) for (const c of row.clips) {
    if (row.hidden || c.captionOf || c.start < from || c.start >= to || shots.has(c.id)) continue
    const asset = c.assetId ? assets.get(c.assetId) : undefined
    if (c.autoSound || asset?.kind === 'audio') continue
    const cue = c.shape === 'counter' || c.shape === 'bar' ? 'Click'
      : c.animation === 'slide' || asset?.kind === 'video' ? 'Whoosh'
      : c.animation === 'pop' ? 'Pop' : c.title ? 'Typing' : 'Click'
    cues.set(c.start, cue)
  }
  stage('Timing effects')
  let last = -Infinity, total = 0
  const gap = { Restrained: 2.4, Balanced: 1.15, Fast: .55 }[o.intensity] * fps
  for (const [at, cue] of [...cues].sort(([a], [b]) => a - b)) {
    if (at - last < gap || placed.some(c => Math.abs(c.start - at) < gap)) continue
    const sound = sounds.filter(s => s.type === 'effect' && (s.name + ' ' + s.tags).toLowerCase().includes(cue.toLowerCase()))
      .sort((a, b) => Number(b.energy === energy) - Number(a.energy === energy))[0]
    if (!sound) continue
    const beat = beats.find(b => Math.abs(at - b) <= fps * .08)
    const start = Math.max(from, (beat ?? at) - (cue === 'Whoosh' ? Math.round(fps * .2) : 0))
    const added = await insertSound(workspace, project, sound, { start, duration: to - start, volume: o.effectsLevel }, signal, true)
    project = added.project
    last = at
    total++
  }
  auto.edits.push('Sound effects · ' + total + (total === 1 ? ' cue' : ' cues') + ', ' + beats.length + ' music onsets available')
  return project
}
