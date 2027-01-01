import type { Analysis, Asset, AutoRequest, Clip, Project, Scene, Track, Word } from '../project'
import { end, fits, newClip, track } from '../timeline'

// A new project can go straight from import to Auto Edit. On an existing timeline
// keep the user's sequence, source offsets and other layers.
export function targets(project: Project, request: AutoRequest) {
  const { scope, clipId, from, to } = request
  const { tracks, assets, format: { fps } } = project
  let row = scope === 'clip' ? tracks.find(t => t.clips.some(c => c.id === clipId)) : tracks.find(t => t.name === 'Main')
  if (!row) throw new Error('Select a media clip first.')
  if (scope !== 'clip' && !row.clips.length) {
    const existing = tracks.find(t => t.clips.some(c => c.assetId && !assets.find(a => a.id === c.assetId)?.sound))
    if (existing) row = existing
    else {
      let start = 0
      // Previously acquired overlays should not become the next main recording.
      const footage = assets.filter(a => !a.sound && !a.cleaned)
      const originals = footage.filter(a => !a.credit)
      const pool = originals.length ? originals : footage
      const videos = pool.filter(a => a.kind === 'video')
      const sources = videos.length ? videos : pool
      if (sources.every(a => a.kind === 'audio')) row = tracks.find(t => t.name === 'Audio')!
      const clips = sources.map(asset => {
        const clip = newClip(asset, fps, start, false)
        start = end(clip)
        return clip
      })
      row = { ...row, clips }
    }
  }
  if (scope === 'range' && (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from)) {
    throw new Error('Choose a non-empty time range.')
  }
  const clips = row.clips.filter(c => c.assetId && !assets.find(a => a.id === c.assetId)?.sound && (scope === 'clip' ? c.id === clipId :
    scope === 'range' ? end(c) > from && c.start < to : true))
  if (!clips.length) throw new Error('Import footage or choose a scope containing media.')
  const files = assets.filter(a => clips.some(c => c.assetId === a.id))
  return { row, clips, files }
}

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

// Require a repeated opening and evidence of a restart. A script that calls
// for both repetitions takes priority over the heuristic.
function restarts(words: Word[], script: string) {
  const text = words.map(w => normal(w.text))
  const written = script.split(/\s+/).map(normal).join(' ')
  const skip = new Set<number>()
  for (let i = 0; i < words.length - 4; i++) {
    if (skip.has(i) || !text[i]) continue
    for (let j = i + 3; j < Math.min(i + 36, words.length - 2); j++) {
      if (text[i] !== text[j]) continue
      let same = 0
      while (i + same < j && j + same < words.length && text[i + same] === text[j + same]) same++
      if (same < 3 || same < j - i - 2) continue
      const phrase = text.slice(i, i + same).join(' ')
      const scripted = written.includes(phrase)
      if (scripted && written.split(phrase).length > 2) continue
      const pause = words[j].start - words[j - 1].end
      if (!scripted && (pause < 0.22 || same < 5)) continue
      const confidence = words.slice(j, j + same).reduce((sum, w) => sum + w.confidence, 0) / same
      if (confidence < 0.65) continue
      for (let k = i; k < j; k++) skip.add(k)
      break
    }
  }
  return skip
}

type Span = { start: number; end: number }

function speechCuts(words: Word[], span: Span, script: string, request: AutoRequest, fps: number, edits: string[]) {
  const { pauses, retakes, intensity } = request.options
  const gap = { Restrained: 0.95, Balanced: 0.62, Fast: 0.39 }[intensity]
  const pad = Math.round(fps * gap * 0.2)
  const skip = retakes ? restarts(words, script) : new Set<number>()
  const cuts: Span[] = []
  let last = span.start
  let restart = false
  for (const [index, w] of words.entries()) {
    if (skip.has(index)) { restart = true; continue }
    const next = Math.round(w.start * fps)
    if (restart || (pauses && next - last > gap * fps)) {
      const start = last === span.start ? last : last + pad
      const end = next - pad
      if (end > start) {
        cuts.push({ start, end })
        edits.push((restart ? 'Retake' : 'Pause') + ' · ' + (start / fps).toFixed(2) + '–' + (end / fps).toFixed(2) + 's')
      }
    }
    last = Math.max(last, Math.ceil(w.end * fps))
    restart = false
  }
  if (pauses && span.end - last > gap * fps) {
    cuts.push({ start: last + pad, end: span.end })
    edits.push('Trailing pause · ' + ((span.end - last - pad) / fps).toFixed(2) + 's')
  }
  const kept: Span[] = []
  let cursor = span.start
  for (const cut of cuts) {
    if (cut.start > cursor) kept.push({ start: cursor, end: cut.start })
    cursor = Math.max(cursor, cut.end)
  }
  if (cursor < span.end) kept.push({ start: cursor, end: span.end })
  return kept
}

function visualCuts(scenes: Scene[], span: Span, fps: number, edits: string[]) {
  // Keep audible material, including music and speech the recogniser missed.
  const kept = scenes.filter(s => s.db > -42 || (s.keep ?? !(s.contrast < 5 && (s.brightness < 14 || s.brightness > 245) && s.motion < 4)))
  if (!kept.length) return [span]
  if (kept.length !== scenes.length) edits.push('Omitted ' + (scenes.length - kept.length) + ' visual intervals')
  return kept.map(s => ({
    start: Math.max(span.start, Math.round(s.start * fps)), end: Math.min(span.end, Math.round(s.end * fps)),
  })).filter(r => r.end > r.start)
}

// Map through each retained piece. Never copy raw speech timestamps onto a cut timeline.
export function captions(clip: Clip, words: Word[], fps: number, talking: boolean) {
  const result: Clip[] = []
  const phrase: Word[] = []
  const frame = (seconds: number) => clip.start + Math.round(seconds * fps) - clip.offset

  function flush() {
    for (let i = 0; i < phrase.length;) {
      // Split four words into two pairs so the last word never flashes alone.
      const remaining = phrase.length - i
      const group = phrase.slice(i, i + (remaining === 4 ? 2 : 3))
      const start = frame(group[0].start)
      const until = Math.min(end(clip), frame(group.at(-1)!.end))
      const caption = newClip(undefined, fps, start, false)
      caption.title = { ...caption.title!, text: group.map(w => w.text).join(' '), size: talking ? 72 : 60 }
      caption.y = talking ? 71 : 79
      result.push({ ...caption, captionOf: clip.id, duration: Math.max(1, until - start) })
      i += group.length
    }
    phrase.length = 0
  }
  for (const w of words) {
    const at = frame(w.start)
    if (at < clip.start || at >= end(clip)) continue
    const previous = phrase.at(-1)
    if (previous && w.start - previous.end > 0.3) flush()
    phrase.push(w)
    if (/[.!?]$/.test(w.text)) flush()
  }
  flush()
  return result
}

function treatment(clip: Clip, scene: Scene | undefined, asset: Asset, request: AutoRequest, index: number) {
  if (asset.kind !== 'video' || !scene) return
  const { colour, punch, intensity, style } = request.options
  if (punch) {
    const zoom = scene.punch ?? (index % (style === 'Talking head' ? 2 : 3) === 1 && scene.motion < 25)
    clip.punch = zoom ? { Restrained: 5, Balanced: 10, Fast: 16 }[intensity] : 0
  }
  if (colour && !clip.grade) {
    const exposure = Math.max(-12, Math.min(14, Math.round((115 - scene.brightness) / 4)))
    clip.grade = { exposure, contrast: scene.contrast < 44 ? 8 : 0, saturation: 3,
      warmth: 0, shadows: exposure > 0 ? 5 : 0, highlights: exposure < 0 ? -5 : 0, intensity: 75 }
  }
}

export function cutProject(project: Project, request: AutoRequest, analyses: Analysis[], edits: string[], retained: Clip[] = []) {
  const { row, clips } = targets(project, request)
  const { options, scope } = request
  const { fps } = project.format
  const script = project.writing?.approved || project.script || ''
  const output: Clip[] = []
  const titles: Clip[] = []
  const replaced = new Set<string>()
  let ripple = 0
  let shot = 0
  for (const c of row.clips) {
    const start = c.start - ripple
    if (!clips.includes(c)) { output.push({ ...c, start }); continue }
    const asset = project.assets.find(a => a.id === c.assetId)!
    const analysis = analyses.find(a => a.assetId === asset.id)!
    const left = scope === 'range' ? Math.max(0, request.from - c.start) : 0
    const right = scope === 'range' ? Math.min(c.duration, request.to - c.start) : c.duration
    const span = { start: c.offset + left, end: c.offset + right }
    const words = analysis.words.filter(w => w.end * fps > span.start && w.start * fps < span.end)
    const scenes = analysis.scenes.filter(s => s.end * fps > span.start && s.start * fps < span.end)
    const speech = words.length > 0
    let kept = speech ? speechCuts(words, span, script, request, fps, edits) :
      options.scenes && scenes.length ? visualCuts(scenes, span, fps, edits) : [span]
    if (!kept.length) kept = [span]
    // On long unbroken sentences punch in at word boundaries, never in the middle of a word.
    if (options.punch && speech && asset.kind === 'video') {
      const interval = fps * { Restrained: 7, Balanced: 4, Fast: 2.5 }[options.intensity]
      kept = kept.flatMap(range => {
        const pieces: Span[] = []
        let begin = range.start
        for (const w of words) {
          const at = Math.round(w.start * fps)
          if (at - begin >= interval && at < range.end - fps) {
            pieces.push({ start: begin, end: at })
            begin = at
          }
        }
        return [...pieces, { start: begin, end: range.end }]
      })
    }
    let position = start + left
    let first = true
    function piece(offset: number, at: number, duration: number) {
      const next = { ...c, id: first ? c.id : crypto.randomUUID(), start: at, offset, duration }
      if (!first) next.fadeIn = 0
      next.fadeOut = 0
      first = false
      output.push(next)
      return next
    }
    if (left) piece(c.offset, start, left)
    for (const range of kept) {
      const next = piece(range.start, position, range.end - range.start)
      // Reapply automatic voice settings only inside the selected range.
      if (next.autoVoice) {
        delete next.autoVoice
        delete next.voiceId
        delete next.dry
      }
      retained.push(next)
      const midpoint = (range.start + range.end) / 2 / fps
      treatment(next, scenes.find(s => s.start <= midpoint && s.end > midpoint), asset, request, shot++)
      if (options.captions && speech) {
        replaced.add(c.id)
        titles.push(...captions(next, words, fps, options.style === 'Talking head'))
      }
      position = end(next)
    }
    if (right < c.duration) piece(span.end, start + right, c.duration - right)
    output.at(-1)!.fadeOut = c.fadeOut
    // Local edits keep everything after the selection anchored in place.
    if (scope === 'project') ripple = end(c) - position
  }
  const tracks = project.tracks.map(t => t.id === row.id ? { ...row, clips: output } : t)
  if (titles.length) {
    let index = tracks.findIndex(t => t.name === 'Captions')
    if (index < 0) { tracks.unshift(track('Captions')); index = 0 }
    const layer: Track = { ...tracks[index], clips: tracks[index].clips.filter(c =>
      !c.captionOf || !replaced.has(c.captionOf) || (scope === 'range' && (end(c) <= request.from || c.start >= request.to))) }
    for (const title of titles) {
      if (fits(layer, title)) layer.clips.push(title)
    }
    layer.clips.sort((a, b) => a.start - b.start)
    tracks[index] = layer
  }
  return tracks
}
