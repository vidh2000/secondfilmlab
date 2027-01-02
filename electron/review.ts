import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Clip, EditReport, Finding, Project, ReviewPass, ReviewRequest, Workspace } from '../project'
import { end, lengthFrames } from '../timeline'
import { EditPlan } from './editPlan'
import { inspectImages, measure, proofPath, sheet, type Evidence, type Report } from './evidence'
import { writeJson } from './projects'

// Cover the whole edit, both sides of changes and the interior of moving layers.
function sampleFrames(project: Project) {
  const frames = new Set<number>()
  const total = lengthFrames(project.tracks)
  const fps = project.format.fps
  const add = (f: number) => { if (f >= 0 && f < total) frames.add(f) }
  for (let f = 0; f < total; f += fps) add(f)
  add(total - 1)
  for (const row of project.tracks) for (const c of row.clips) {
    const kind = project.assets.find(a => a.id === c.assetId)?.kind
    if (row.hidden || kind === 'audio') continue
    for (const at of [c.start, end(c)]) { add(at - 1); add(at) }
    add(c.start + Math.floor(c.duration / 2))
    if (c.animation && c.animation !== 'none') {
      const enter = Math.min(c.duration, c.enter || 10)
      add(c.start + Math.floor(enter / 2))
      add(c.start + enter - 1)
    }
    if (kind === 'video' && row.name !== 'Main') {
      for (let f = c.start; f < end(c); f += Math.max(1, Math.round(fps / 4))) add(f)
    }
  }
  return [...frames].sort((a,b) => a - b)
}

function checks(project: Project, evidence: Evidence) {
  const { fps, width, height } = project.format
  const total = lengthFrames(project.tracks)
  const { audio } = evidence
  const results: Finding[] = []
  const flag = (frame: number, reason: string, clipId = '') => results.push({ frame, reason, clipId })
  if (audio.clipped) flag(0, 'Decoded audio reaches full scale. Check peaks.')
  if (audio.duration && Math.abs(audio.duration - total / fps) > 2 / fps) flag(0, 'Audio and picture durations differ.')
  for (const [i, f] of evidence.blank.entries()) {
    if (i === 0 || f - evidence.blank[i-1] > fps) flag(f, 'Black frame in draft.')
  }
  const visible = project.tracks.filter(t => !t.hidden).flatMap(t => t.clips)
    .filter(c => !project.assets.some(a => a.id === c.assetId && a.kind === 'audio')).sort((a,b) => a.start - b.start)
  let cursor = 0
  const main = project.tracks.find(t => t.name === 'Main')?.clips ?? []
  const boxes: { clip: Clip; w: number; h: number }[] = []
  for (const c of visible) {
    if (c.start > cursor) flag(cursor, 'Gap in picture.')
    cursor = Math.max(cursor, end(c))
    const warn = (reason: string) => flag(c.start, reason, c.id)
    if (c.animation && c.animation !== 'none' && (c.enter ?? 10) > c.duration) warn('Entrance runs past the cut.')
    if (c.title && c.duration < fps * .32) warn('Very short text. Check reading time.')
    // These boxes are estimates. Leave full-screen backgrounds and grouped
    // diagrams to the visual review of the actual rendered frames.
    const overlay = !c.title && !main.includes(c) && c.scale < 100
    if (overlay || (c.title && (!c.shape || c.shape === 'text'))) {
      const size = (c.title?.size ?? 0) * c.scale / 100
      const w = c.title ? Math.min(.92 * c.scale, size * .54 * c.title.text.length * 100 / width) : c.scale
      const h = c.title ? size * 1.15 * 100 / height : c.height ?? c.scale
      if (c.x - w/2 < 2 || c.x + w/2 > 98 || c.y - h/2 < 2 || c.y + h/2 > 98) warn('Check spacing near the frame edge.')
      for (const other of boxes) {
        if (end(other.clip) > c.start && Math.abs(other.clip.x - c.x) < (other.w + w)/2 &&
          Math.abs(other.clip.y - c.y) < (other.h + h)/2) warn('Possible overlap with ' + (other.clip.title?.text || 'another overlay'))
      }
      boxes.push({ clip: c, w, h })
      if (overlay && project.style?.mode === 'Talking head') {
        const base = main.find(b => b.start <= c.start && end(b) > c.start)
        const at = base && (c.start - base.start + base.offset) / fps
        const scene = project.auto?.analyses.find(a => a.assetId === base?.assetId)?.scenes
          .find(s => at != null && s.start <= at && at < s.end)
        const top = scene?.manualTop ?? scene?.safeTop
        if (top != null && c.y + h/2 > top) warn('Check whether the overlay covers the speaker.')
      }
    }
    if (c.captionOf) {
      const source = visible.find(v => v.id === c.captionOf)
      const words = project.auto?.analyses.find(a => a.assetId === source?.assetId)?.words
      if (source && words?.length && !words.some(w => {
        const offset = source.start - source.offset
        return offset + w.start * fps < end(c) && offset + w.end * fps > c.start
      })) warn('Caption outside detected speech.')
    }
    const analysis = project.auto?.analyses.find(a => a.assetId === c.assetId)
    if (analysis && c.volume && analysis.speech?.some(([a,b]) => {
      const from = Math.max(c.start, c.start + a*fps - c.offset)
      const to = Math.min(end(c), c.start + b*fps - c.offset)
      return to - from > fps * .3 && audio.levels.slice(Math.floor(from*10/fps), Math.ceil(to*10/fps)).every(v => v < -60)
    })) warn('Near-silence where speech was expected.')
  }
  if (cursor < total) flag(cursor, 'Audio outlasts picture or a picture layer is missing.')
  return results
}

const string = { type: 'string' }
const schema = { type: 'object', additionalProperties: false, required: ['issues'], properties: {
  issues: { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['frame', 'clipId', 'reason', 'fix'],
    properties: { frame: { type: 'integer' }, clipId: string, reason: string, fix: string } } },
} }
type Proposal = Finding & { fix: string }

async function critique(ws: Workspace, directory: string, request: ReviewRequest, folder: string,
  pass: ReviewPass, signal: AbortSignal, report: Report) {
  const plan = new EditPlan(ws, { frame: 0, text: '', model: '' })
  const context = plan.call('read_project', {})
  const proposals: Proposal[] = []
  for (let i = 0; i < pass.sheets; i += 8) {
    const images = []
    for (let j = i; j < Math.min(pass.sheets, i + 8); j++) images.push(await sheet(folder, j))
    const frames = pass.frames.slice(i * 12, (i + images.length) * 12)
    const prompt = `Review the attached ACTUAL rendered draft frames ${frames[0]} through ${frames.at(-1)}.
Each tile shows project frame and seconds. Check picture, story, relevance to timed speech, readable
figures, accuracy against supplied evidence, caption timing, cropped text, collisions, faces, transitions,
colour, cuts and style. Distinguish intentional backgrounds and grouped diagrams from overlaps.
Check available audio measurements and cue placement. You cannot hear playback. Flag uncertainty.
Only return specific issues visible in this batch or supported by measurements. Empty issues is valid.
Use absolute frame and exact affected clipId. reason should explain the evidence and proposed fix.
For a clear correction, fix is a JSON string of changed fields for that clip, e.g. {"y":72,"size":56}.
Allowed fields include x,y,scale,height,opacity,text,size,colour,start,duration,offset,enter,animation,
volume,fadeIn,fadeOut,punch,exposure,contrast,saturation,warmth,shadows,highlights,intensity.
For an irrelevant overlay use {"action":"replace","assetId":"existing visual ID"} or {"action":"remove"}
only for an automatic irrelevant overlay. Preserve narration, facts, deliberate composition and unrelated
manual work. Never invent source claims. Leave fix empty for uncertain issues, reviewLocked tracks,
or clips outside [${request.from},${request.to}). Do not override disabled Auto Edit features.
Direction: ${request.brief}. Editing settings: ${JSON.stringify(request.options)}.
Audio: ${pass.audio}. Local flags (verify visually): ${JSON.stringify(pass.checks)}
Project: ${JSON.stringify(context)}`
    const fps = ws.project.format.fps
    const range = `${(frames[0] / fps).toFixed(1)}–${(frames.at(-1)! / fps).toFixed(1)}s`
    const name = `Batch ${Math.floor(i / 8) + 1} of ${Math.ceil(pass.sheets / 8)} · ${range}`
    const batch = (stage: string, note?: string) => report({ stage, note, name, index: 0, total: 0 })
    batch('Checking rendered frames', `Checking ${frames.length} frames at ${range} for timing, readability and visual overlaps.`)
    const { model, data } = await inspectImages(ws, directory, request, prompt, images, schema, signal,
      p => batch(p.stage === 'Codex · Thinking' || p.stage === 'Codex · Working' ? 'Checking rendered frames' : p.stage))
    pass.status = 'Reviewed rendered frames with ' + model
    for (const p of data.issues as Proposal[]) {
      if (p.frame >= frames[0] && p.frame <= frames.at(-1)! && !proposals.some(q => q.clipId === p.clipId && q.reason === p.reason)) proposals.push(p)
    }
  }
  return proposals
}

// Only allow changes to existing clips wholly within the user's range. Never
// silently ripple other clips, insert a track on conflict or edit a locked row.
export function repair(project: Project, request: ReviewRequest, proposal: Proposal) {
  const row = project.tracks.find(t => t.clips.some(c => c.id === proposal.clipId))
  const c = row?.clips.find(c => c.id === proposal.clipId)
  if (!row || !c || row.reviewLocked || c.start < request.from || end(c) > request.to) return
  const patch = JSON.parse(proposal.fix)
  const action = patch.action ?? 'update'
  const overlay = row.name !== 'Main' && !c.captionOf && !project.assets.some(a => a.id === c.assetId && a.kind === 'audio')
  if (action !== 'update' && !(overlay && (action === 'replace' || (action === 'remove' && c.automatic)))) return
  if (patch.trackId || patch.duck != null || (action !== 'replace' && patch.assetId)) return
  const options = request.options
  if (options) {
    if ((!options.punch && patch.punch != null) || (c.captionOf && !options.captions)) return
    if (!options.transitions && (patch.animation || patch.enter != null)) return
    if ((c.autoSound === 'music' && !options.music) || (c.autoSound === 'effect' && !options.effects)) return
    if (action === 'replace') {
      const asset = project.assets.find(a => a.id === patch.assetId)
      if (!(asset?.kind === 'video' ? options.footage : asset?.credit?.page ? options.screenshots : options.photos)) return
    }
  }
  if (!overlay && !c.captionOf && (patch.duration != null || patch.start != null || patch.offset != null)
    && project.assets.some(a => a.id === c.assetId && a.kind === 'video')) return
  const plan = new EditPlan({ project, directory: '', missing: [], canUndo: false, canRedo: false },
    { frame: proposal.frame, text: '', model: '' })
  plan.call('edit_project', { edits: [{ ...patch, action, clipId: c.id }] })
  const next = plan.project
  if (next.tracks.length !== project.tracks.length || lengthFrames(next.tracks) !== lengthFrames(project.tracks)) return
  const changed = next.tracks.find(t => t.id === row.id)?.clips.find(v => v.id === c.id)
  if (changed) {
    if (options && !options.colour && JSON.stringify(changed.grade) !== JSON.stringify(c.grade)) return
    if (changed.start < request.from || end(changed) > request.to) return
    changed.automatic = c.automatic
    changed.autoSound = c.autoSound
    if (JSON.stringify(changed) === JSON.stringify(c)) return
  }
  return next
}

export async function review(workspace: Workspace, request: ReviewRequest, directory: string,
  signal: AbortSignal, report: EditReport) {
  let project = workspace.project
  const length = lengthFrames(project.tracks)
  if (!length || request.from < 0 || request.from >= request.to || request.to > length) throw new Error('Choose a non-empty review range.')
  const passes: ReviewPass[] = []
  let rendered = project
  const seen = new Set([JSON.stringify(project.tracks)])
  const { exportFilm } = await import('./export.js')
  for (let i = 0; i <= 2; i++) {
    signal.throwIfAborted()
    const id = randomUUID()
    const folder = proofPath(workspace.directory, id)
    const pass: ReviewPass = { id, frames: sampleFrames(project), sheets: 0, audio: '', status: '',
      issues: [], checks: [], changes: [] }
    passes.push(pass)
    const update: EditReport = (p, draft) => report({ ...p, step: 'Review draft', stage: 'Pass ' + (i + 1) + ' · ' + p.stage }, draft)
    const log = (stage: string, note: string, draft?: Project) => update({ stage, note, index: 0, total: 0, name: '' }, draft)
    // Send the corrections together before the next render, even for a pass with hundreds of fixes.
    log('Preparing render', `Review ${i + 1} · ` + (i ? 'Rendering again to verify corrections.' : 'Rendering a draft to check picture and sound.'), project)
    const missing = project.tracks.flatMap(t => t.clips.filter(c => workspace.missing.includes(c.assetId!)
      || (!c.dry && workspace.missing.includes(c.voiceId!))))
    if (missing.length) {
      pass.status = 'Incomplete. Missing media prevents rendering.'
      log('Review incomplete', pass.status)
      pass.checks = missing.map(c => ({ clipId: c.id, frame: c.start, reason: 'Missing media' }))
      break
    }
    const file = join(folder, 'draft.mp4')
    try {
      await mkdir(folder, { recursive: true })
      await writeJson(join(folder, 'timeline.json'), { format: project.format, tracks: project.tracks, frames: pass.frames })
      await exportFilm(workspace.directory, project, file, signal, update, true)
      const result = await measure(file, folder, length/project.format.fps, signal, update, pass.frames, project.format.fps)
      rendered = project
      pass.sheets = result.sheets
      pass.checks = checks(project, result)
      const a = result.audio
      pass.audio = 'Peak ' + a.peak + ' dBFS · RMS ' + a.rms + ' dBFS · ' + a.clipped + ' full-scale samples'
      log('Checking the draft', `${pass.checks.length} local flags · ${pass.audio}`)
      await writeJson(join(folder, 'measurements.json'), { audio: a, checks: pass.checks })
      pass.status = 'Local checks only. Visual AI review incomplete.'
      if (!request.codex) break
      const proposals = await critique({ ...workspace, project }, directory, request, folder, pass, signal, update)
      for (const p of proposals) {
        const finding = { frame: p.frame, clipId: p.clipId, reason: p.reason }
        pass.issues.push(finding)
        if (i === 2 || !p.fix || pass.changes.some(f => f.clipId === p.clipId)) continue
        try {
          const next = repair(project, request, p)
          if (!next || seen.has(JSON.stringify(next.tracks))) continue
          project = next
          seen.add(JSON.stringify(next.tracks))
          pass.changes.push(finding)
          log('Applying corrections', `Staged correction at ${(p.frame / project.format.fps).toFixed(2)}s · ${p.reason}`)
        } catch { /* Invalid proposals stay visible as unresolved issues. */ }
      }
      log('Review complete', `Pass ${i + 1} · ${pass.issues.length} findings · ${pass.changes.length} corrections`)
      if (!pass.changes.length) break
    } catch (error) {
      signal.throwIfAborted()
      pass.status = 'Review incomplete. ' + (error as Error).message
      if (project !== rendered) {
        project = rendered
        passes[i - 1].changes = []
        pass.status += ' Reverted to the last rendered edit.'
      }
      log('Review incomplete', pass.status, project)
      break
    } finally {
      // Keep labelled sheets and measurements for inspection, not duplicate movies.
      await rm(file, { force: true })
    }
  }
  return { ...project, review: { passes, from: request.from, to: request.to } }
}
