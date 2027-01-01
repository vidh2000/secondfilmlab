import type { Analysis, Asset, Clip, Track } from '../project'
import { end } from '../timeline'

type Range = [number, number]
export type Speech = Record<string, Range[]>

// Keep transcript text out of the renderer. Silence and "not yet analysed" differ.
export function speechTimes(analyses: Analysis[] = []): Speech {
  return Object.fromEntries(analyses.map(a => [a.assetId, a.words.length
    ? a.words.map(w => [w.start, w.end]) : a.speech ?? []]))
}

export function envelope(c: Clip, frame: number) {
  const attack = c.fadeIn ? frame / c.fadeIn : 1
  const release = c.fadeOut ? (c.duration - 1 - frame) / c.fadeOut : 1
  return Math.max(0, Math.min(1, attack, release))
}

// One gain curve for both Remotion playback and export. Rebuild only on edits.
export function mix(tracks: Track[], media: Map<string, Asset>, speech: Speech, fps: number) {
  const solo = tracks.some(t => t.solo)
  const events: [number, number][] = []
  const voices: Range[] = []
  const audible = new Set<string>()
  for (const row of tracks) {
    if (row.muted || (solo && !row.solo)) continue
    for (const c of row.clips) {
      const asset = c.assetId && media.get(c.assetId)
      if (!asset || !asset.audioCodec || !c.volume) continue
      audible.add(c.id)
      events.push([c.start, c.volume], [end(c), -c.volume])
      if (asset.sound || c.duck != null) continue
      const spans = speech[asset.id]
      if (!spans) {
        if (row.name === 'Main' || c.voiceId) voices.push([c.start, end(c)])
        continue
      }
      // Skip source words outside this cut, including removed takes.
      const from = c.offset / fps, to = (c.offset + c.duration) / fps
      for (const [start, stop] of spans) {
        if (start >= to) break
        if (stop <= from) continue
        voices.push([c.start + Math.max(0, start * fps - c.offset), Math.min(end(c), c.start + stop * fps - c.offset)])
      }
    }
  }
  let sum = 0, peak = 100
  for (const [, delta] of events.sort(([a,x],[b,y]) => a - b || x - y)) {
    sum += delta
    peak = Math.max(peak, sum)
  }
  // Anticipate a word by 120 ms and release over 420 ms. Merge short gaps.
  const merged: Range[] = []
  for (const span of voices.sort(([a], [b]) => a - b)) {
    const prev = merged.at(-1)
    if (prev && span[0] - prev[1] < fps * .32) prev[1] = Math.max(prev[1], span[1])
    else merged.push(span)
  }
  function speechAt(frame: number) {
    let depth = 0
    for (const [start, stop] of merged) {
      if (start > frame + fps * .12) break
      depth = Math.max(depth, Math.min(1, 1 + (frame - start) / (fps * .12), 1 + (stop - frame) / (fps * .42)))
    }
    return depth
  }
  function volume(c: Clip, frame: number) {
    const gain = c.duck ? 1 - c.duck / 100 * speechAt(c.start + frame) : 1
    return .9 * c.volume / peak * gain * envelope(c, frame)
  }
  return { audible, volume }
}
