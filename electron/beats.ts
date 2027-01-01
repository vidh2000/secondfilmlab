import { createReadStream } from 'node:fs'
import type { Asset, Sound } from '../project'

type Attack = { frame: number; strength: number }
export const beatVersion = 2
const tolerance = 2 // whole project frames

// Find the leading edge of a rise, even over sustained background music.
function attacks(rms: number[], average: number) {
  const hits: Attack[] = []
  const rise = rms.map((level, i) => level - (rms[i - 1] ?? 0))
  for (let i = 0; i < rise.length; i++) {
    if (rise[i] < average * .23 || rise[i] < (rise[i + 1] ?? 0)) continue
    let frame = i
    while (frame > 0 && i - frame < 2 && rise[frame - 1] > rise[i] * .18) frame--
    const strength = Math.min(2, (rms[i] - (rms[frame - 1] ?? 0)) / average)
    const last = hits.at(-1)
    if (last && frame - last.frame < 3) {
      if (last.strength >= strength) continue
      hits.pop()
    }
    hits.push({ frame, strength })
  }
  return hits
}

// Compare each rise with the same pulse so timing errors don't accumulate.
function fit(hits: Attack[], period: number, length: number) {
  let score = 0
  let frames: number[] = []
  const expected = 1 + length / period
  for (const start of hits) {
    const matches: number[] = []
    let weight = 0, lastBeat = -Infinity, lastWeight = 0
    for (const hit of hits) {
      const distance = hit.frame - start.frame
      const beat = Math.round(distance / period)
      const error = Math.abs(distance - beat * period)
      if (error > tolerance) continue
      // Only one marker per beat. Prefer strong rises near the expected time.
      const value = (1 + hit.strength) * (1 - error / (tolerance + 1))
      if (beat === lastBeat) {
        if (value <= lastWeight) continue
        matches.pop()
        weight -= lastWeight
      }
      matches.push(hit.frame)
      weight += value
      lastBeat = beat
      lastWeight = value
    }
    // A track may have several offbeat notes between actual beats.
    if (matches.length < 4 || matches.length < .55 * expected) continue
    // Reward both total evidence and accuracy per beat. A faster grid can
    // otherwise win by collecting many weak hits at the edge of the window.
    const value = weight * (weight / expected)
    if (value > score) { score = value; frames = matches }
  }
  return { score, frames }
}

// Compare short sections so small tempo changes don't accumulate across a song.
// Both supported frame rates vote for the same tempo. Never invent missing hits.
export function rhythm(levels: Record<number, number[]>, average: number) {
  const beats: NonNullable<Sound['beats']> = { version: beatVersion, 25: [], 30: [] }
  const sections = [25, 30].flatMap(fps => {
    const hits = attacks(levels[fps], average)
    // Even sections avoid losing the last few beats to a short final window.
    const duration = levels[fps].length / fps
    const size = Math.ceil(levels[fps].length / Math.max(1, Math.round(duration / 10)))
    const result = []
    for (let from = 0, i = 0; from < levels[fps].length; from += size) {
      const start = i
      while (i < hits.length && hits[i].frame < from + size) i++
      if (i - start < 4) continue
      // Silence before the first note or after the last isn't a missed beat.
      const length = hits[i - 1].frame - hits[start].frame
      result.push({ fps, hits: hits.slice(start, i), length })
    }
    return result
  })
  let best = 0, bpm: number | undefined
  for (let tempo = 60; tempo <= 160; tempo++) {
    let score = 0
    for (const s of sections) score += fit(s.hits, 60 * s.fps / tempo, s.length).score
    if (score > best) { best = score; bpm = tempo }
  }
  if (bpm) for (const { fps, hits, length } of sections) {
    const period = 60 * fps / bpm
    for (const frame of fit(hits, period, length).frames) {
      const last = beats[fps].at(-1)
      if (last == null || frame - last >= period - tolerance) beats[fps].push(frame)
    }
  }
  return { beats, bpm }
}

// Library WAVs are 48 kHz stereo PCM16. Sum common blocks of 320 sample
// pairs, then measure energy in whole frames at each supported frame rate.
export async function analyse(path: string, music: boolean) {
  const power: number[] = []
  let sum = 0, samples = 0
  for await (const data of createReadStream(path, { start: 44 })) {
    for (let i = 0; i < data.length; i += 2) {
      sum += (data.readInt16LE(i) / 32768) ** 2
      if (++samples === 640) {
        power.push(sum / samples)
        sum = samples = 0
      }
    }
  }
  if (samples) power.push(sum / samples)
  function frames(size: number) {
    const rms: number[] = []
    for (let i = 0; i < power.length; i += size) {
      let value = 0
      for (let j = i; j < Math.min(power.length, i + size); j++) value += power[j]
      rms.push(Math.sqrt(value / size))
    }
    return rms
  }
  const rms = frames(5)
  const average = rms.reduce((sum, v) => sum + v, 0) / rms.length
  if (!average) throw new Error('No audible samples in this sound.')
  const levels: number[] = []
  for (let i = 0; i < 96; i++) {
    const from = Math.floor(i * rms.length / 96)
    const to = Math.max(from + 1, Math.floor((i + 1) * rms.length / 96))
    let peak = 0
    for (let j = from; j < to; j++) peak = Math.max(peak, rms[j])
    levels.push(Math.min(100, Math.round(peak * 300)))
  }
  const density = attacks(rms, average).length * 30 / rms.length
  const energy: Sound['energy'] = density > 3.4 ? 'High' : density > 1.6 ? 'Medium' : 'Low'
  return { levels, energy, ...(music && rhythm({ 25: frames(6), 30: rms }, average)) }
}

// Older projects have their own library WAVs, even on another computer.
// A missing or damaged file must not prevent opening the rest of the library.
export async function addBeats(path: string, sound: NonNullable<Asset['sound']>) {
  try {
    const { beats, bpm } = await analyse(path, true)
    Object.assign(sound, { beats, bpm })
    return true
  } catch (error) {
    console.warn('Cannot detect beats for ' + sound.name, error)
    return false
  }
}
