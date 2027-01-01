import type { Asset, Clip, Crop, Grade, Project, Track } from './project'

export function checkCrop(c: Crop) {
  if (![c.left, c.top, c.width, c.height].every(Number.isFinite) || c.left < 0 || c.top < 0
    || c.width < 1 || c.height < 1 || c.left + c.width > 100 || c.top + c.height > 100) {
    throw new Error('Crop must fit inside the source in percentages.')
  }
}

export const animations = ['none', 'fade', 'pop', 'slide', 'reveal', 'emphasis']
export const shapes = ['text', 'card', 'bar', 'counter', 'arrow', 'highlight', 'outline']

export function replaceVisual(clip: Clip, asset: Asset, fps: number): Clip {
  if (asset.kind === 'audio' || clip.title) throw new Error('Choose a video or image clip.')
  return { ...clip, assetId: asset.id, offset: 0, duration: Math.min(clip.duration, sourceFrames(asset, fps)),
    crop: undefined, grade: undefined, volume: 0, automatic: false, voiceId: undefined, autoVoice: undefined, dry: undefined }
}

export const original: Grade = {
  exposure: 0, contrast: 0, saturation: 0, warmth: 0, shadows: 0, highlights: 0, intensity: 100,
}

export const presets: Record<string, Grade> = {
  Original: original,
  Natural: { ...original, exposure: 8, contrast: 5, saturation: 6, shadows: 6, highlights: -5 },
  Cinematic: { ...original, contrast: 15, saturation: -13, warmth: -6, shadows: 8, highlights: -12 },
  Warm: { ...original, warmth: 20, saturation: 5, exposure: 4 },
}

export function track(name: string): Track {
  return { id: crypto.randomUUID(), name, clips: [] }
}

export function emptyTimeline() {
  return ['Titles', 'Overlay', 'Main', 'Audio'].map(track)
}

export function end(clip: Clip) {
  return clip.start + clip.duration
}

// Markers move with the music. Trimming or splitting only changes the visible range.
export function musicBeats(tracks: Track[], assets: Asset[], fps: number) {
  const sources = new Map(assets.map(a => [a.id, a.sound?.beats?.[fps]]))
  const frames: Record<string, number[]> = {}
  for (const row of tracks) for (const c of row.clips) {
    const beats = c.assetId && sources.get(c.assetId)
    if (beats) frames[c.id] = beats.filter(f => f >= c.offset && f < c.offset + c.duration)
      .map(f => c.start + f - c.offset)
  }
  return frames
}

export function lengthFrames(tracks: Track[]) {
  return tracks.reduce((last, row) => row.clips.reduce((n, clip) => Math.max(n, end(clip)), last), 0)
}

export function sourceFrames(asset: Asset | undefined, fps: number) {
  return asset?.duration ? Math.max(1, Math.round(asset.duration * fps)) : Infinity
}

export function newClip(asset: Asset | undefined, fps: number, start: number, overlay: boolean): Clip {
  const moving = asset && asset.kind !== 'image'
  return {
    id: crypto.randomUUID(), start, offset: 0, duration: moving ? sourceFrames(asset, fps) : 3 * fps,
    assetId: asset?.id,
    title: asset ? undefined : {
      text: 'Title', font: 'Segoe UI', size: 86, bold: true, colour: '#ffffff', align: 'center',
    },
    x: 50, y: overlay ? 25 : 50, scale: overlay ? 42 : 100,
    opacity: 100, rotation: 0, fit: 'contain',
    volume: overlay && asset?.kind === 'video' ? 0 : 100, fadeIn: 0, fadeOut: 0,
  }
}

export function fits(row: Track, clip: Clip) {
  return row.clips.every(c => c.id === clip.id || end(c) <= clip.start || c.start >= end(clip))
}

export function remove(tracks: Track[], id: string) {
  return tracks.map(row => ({ ...row, clips: row.clips.filter(c => c.id !== id) }))
}

// A clip has one owner. If an insertion would cover another clip, give it its own layer.
export function place(tracks: Track[], rowId: string, clip: Clip) {
  const next = remove(tracks, clip.id)
  const index = next.findIndex(t => t.id === rowId)
  if (index < 0) throw new Error('Track no longer exists.')
  if (!fits(next[index], clip)) next.splice(index, 0, track('Layer ' + (tracks.length + 1)))
  next[index].clips.push(clip)
  next[index].clips.sort((a, b) => a.start - b.start)
  return next
}

export function trim(clip: Clip, edge: 'left' | 'right', frame: number, limit: number): Clip {
  if (edge === 'right') {
    return { ...clip, autoSound: undefined, duration: Math.max(1, Math.min(limit - clip.offset, frame - clip.start)) }
  }
  const earliest = isFinite(limit) ? Math.max(0, clip.start - clip.offset) : 0
  const start = Math.max(earliest, Math.min(end(clip) - 1, frame))
  const offset = isFinite(limit) ? clip.offset + start - clip.start : 0
  return { ...clip, start, offset, duration: end(clip) - start, autoSound: undefined }
}

export function split(tracks: Track[], row: Track, clip: Clip, frame: number, limit: number) {
  if (frame <= clip.start || frame >= end(clip)) return tracks
  const left = { ...trim(clip, 'right', frame, limit), fadeOut: 0 }
  const right = { ...trim(clip, 'left', frame, limit), id: crypto.randomUUID(), fadeIn: 0 }
  return place(place(tracks, row.id, left), row.id, right)
}

// Round absolute boundaries together to preserve adjacent cuts when switching fps.
export function retime(project: Project, fps: number) {
  const convert = (f: number) => Math.round(f * fps / project.format.fps)
  return project.tracks.map(row => ({ ...row, clips: row.clips.map(c => {
    const start = convert(c.start)
    const duration = Math.max(1, convert(end(c)) - start)
    const asset = project.assets.find(a => a.id === c.assetId)
    const offset = Math.min(convert(c.offset), sourceFrames(asset, fps) - duration)
    return { ...c, start, duration, offset, enter: c.enter && convert(c.enter), fadeIn: convert(c.fadeIn), fadeOut: convert(c.fadeOut) }
  }) }))
}
