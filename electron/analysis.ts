import { execFile, spawn } from 'node:child_process'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Analysis, Asset, AutoRequest, Clip, Progress, Scene, Workspace } from '../project'
import { end } from '../timeline'
import { Codex } from './codex'
import { audioEdit } from './audioEdit'
import { cutProject, targets } from './cuts'

type Report = (data: Progress) => void

export function sample(directory: string, id: string, index: number) {
  return join(directory, 'cache', id + '-' + index + '.jpg')
}

export function worker<T = Analysis[]>(input: object, signal: AbortSignal, report: Report) {
  const root = join(__dirname, '../..')
  const child = spawn(join(root, '.tools/analysis/Scripts/python.exe'), [
    '-B', '-E', '-s', '-X', 'utf8', join(root, 'python/analyse.py'),
  ], { windowsHide: true })
  // On Windows the virtual environment launcher creates a second Python process.
  const cancel = () => {
    if (child.pid && child.exitCode == null) {
      execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
    }
  }
  signal.addEventListener('abort', cancel, { once: true })
  return new Promise<T>((resolve, reject) => {
    let failure = ''
    let result: T | undefined
    child.on('error', error => reject(new Error('Run npm.cmd run setup:analysis first. ' + error.message)))
    child.stderr.on('data', data => { failure = (failure + data).slice(-900) })
    child.stdin.on('error', () => {}) // Early worker failures are reported on close.
    createInterface({ input: child.stdout }).on('line', line => {
      if (!line.startsWith('{')) return
      try {
        const data = JSON.parse(line)
        if (data.results) result = data.results
        else report({ ...data, name: '' })
      } catch { failure = 'Invalid analysis output.' }
    })
    child.on('close', code => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) reject(signal.reason)
      else if (code === 0 && result) resolve(result)
      else reject(new Error(failure.trim() || 'Analysis stopped with code ' + code))
    })
    child.stdin.end(JSON.stringify(input))
    if (signal.aborted) cancel()
  })
}

const schema = {
  type: 'object', additionalProperties: false, required: ['frames'],
  properties: {
    frames: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['description', 'keep', 'safeTop'],
      properties: {
        description: { type: 'string' }, keep: { type: 'boolean' },
        safeTop: { type: 'integer' },
      },
    } },
  },
}

async function interpret(workspace: Workspace, request: AutoRequest, analyses: Analysis[], directory: string,
  signal: AbortSignal, report: Report) {
  const { clips } = targets(workspace.project, request)
  const { fps } = workspace.project.format
  const frames = analyses.flatMap(a => a.scenes.map((scene, index) => ({ scene, index, a })))
    .filter(({ scene, a }) => clips.some(c => {
      if (c.assetId !== a.assetId) return false
      const from = request.scope === 'range' ? Math.max(c.start, request.from) : c.start
      const to = request.scope === 'range' ? Math.min(c.start + c.duration, request.to) : c.start + c.duration
      const at = scene.at * fps - c.offset + c.start
      return at >= from && at < to
    }))
  if (!frames.length) return 'No representative frames in scope. Local timing only.'
  // Bound the online turn even for long recordings. Every local interval remains inspectable.
  const count = Math.min(24, frames.length)
  const selected = Array.from({ length: count }, (_, i) => frames[Math.round(i * (frames.length - 1) / Math.max(1, count - 1))])
  const progress = (stage: string) => report({ stage, name: count + ' frames', index: 0, total: 0 })
  const client = new Codex(directory, e => { if ('stage' in e) progress('Codex · ' + e.stage) }, 'analyse')
  const stop = () => client.close()
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    progress('Connecting to Codex')
    const session = await client.connect(false, true)
    const model = request.model || session.models[0]
    if (!session.models.includes(model)) throw new Error('Select a Codex model with image support.')
    const effort = request.effort ?? (session.efforts[model].includes('high') ? 'high' : session.efforts[model][0])
    const images = await Promise.all(selected.map(async ({ a, index }) => {
      const file = sample(workspace.directory, a.assetId, index)
      const info = await lstat(file)
      if (!info.isFile() || info.size > 2_000_000) throw new Error('Invalid frame cache. Reanalyse the footage.')
      return 'data:image/jpeg;base64,' + (await readFile(file)).toString('base64')
    }))
    const context = selected.map(({ a, scene: s }) => ({
      asset: a.assetId, time: s.at, start: s.start, end: s.end, motion: s.motion, audioDb: s.db, note: s.note, manualTop: s.manualTop,
      speech: a.words.filter(w => w.start >= s.start && w.start < s.end).map(w => w.text).join(' '),
    }))
    const { intensity, style, brief } = request.options
    const text = `Inspect these ${count} source frames in order. Return exactly one object per image, in order.
Describe visible subjects, action and composition in one short sentence. Set keep=false only for blank,
badly obscured, redundant or unsuitable silent shots. Preserve meaningful content and continuity.
Describe framing and whether a centred zoom would crop important details.
safeTop is the height of the empty top band suitable for an overlay as a percent (0 if occupied).
Respect human notes. Style: ${style}. Pace: ${intensity}. Brief: ${brief}.
Frame metadata in seconds: ${JSON.stringify(context)}`
    const result = await client.ask(workspace, { text, model, effort, frame: 0 }, { images, schema })
    const decisions: Scene[] = JSON.parse(result.text).frames
    if (decisions.length !== count || decisions.some(d => typeof d.description !== 'string'
      || typeof d.keep !== 'boolean' || !Number.isFinite(d.safeTop))) {
      throw new Error('Incomplete scene descriptions from Codex.')
    }
    decisions.forEach(({ keep, description, safeTop }, i) => {
      Object.assign(selected[i].scene, { keep, description, safeTop: Math.max(0, Math.min(100, safeTop!)) })
    })
    return model + ' inspected ' + count + ' of ' + frames.length + ' representative frames.'
  } finally {
    signal.removeEventListener('abort', stop)
    client.close()
  }
}

export async function autoEdit(workspace: Workspace, request: AutoRequest, directory: string, signal: AbortSignal, report: Report) {
  const { project } = workspace
  const { options } = request
  const { files } = targets(project, request)
  const previous = project.auto?.analyses ?? []
  const analyses: Analysis[] = []
  const needed: Asset[] = []
  const edits: string[] = []
  for (const asset of files) {
    if (workspace.missing.includes(asset.id)) throw new Error('Missing media: ' + asset.name)
    const cached = previous.find(a => a.assetId === asset.id)
    if (!request.refresh && cached?.speech && cached.model === options.model && cached.requestedLanguage === options.language
      && (cached.backend !== 'disabled') === options.transcribe && (options.device === 'auto' || cached.backend !== 'cuda')
      && (!cached.scenes.length || (await lstat(sample(workspace.directory, asset.id, 0)).catch(() => null))?.isFile())) {
      analyses.push(structuredClone(cached))
    } else needed.push(asset)
  }
  if (needed.length) {
    const input = {
      cache: join(workspace.directory, 'cache'), model: options.model, device: options.device,
      language: options.language.trim().toLowerCase(), transcribe: options.transcribe,
      items: needed.map(a => ({
        id: a.id, name: a.name, duration: a.duration ?? 3, file: join(workspace.directory, a.path),
        audio: !!a.audioCodec, visual: a.kind !== 'audio' && a.videoCodec !== 'svg',
      })),
    }
    let results
    try {
      results = await worker(input, signal, report)
    } catch (error) {
      if (signal.aborted || input.device === 'cpu' || !input.transcribe || !input.items.some(i => i.audio)
        || /setup:analysis|download|HTTP Error|language|urlopen/i.test(String(error))) throw error
      edits.push('GPU run failed. Retried on CPU. ' + (error as Error).message.slice(-180))
      report({ stage: 'Retrying on CPU', index: 0, total: 0, name: '' })
      results = await worker({ ...input, device: 'cpu' }, signal, report)
    }
    for (const a of results) {
      const old = previous.find(p => p.assetId === a.assetId)
      a.scenes.forEach(s => {
        const saved = old?.scenes.find(scene => scene.start <= s.at && scene.end > s.at)
        s.note = saved?.note
        s.manualTop = saved?.manualTop
      })
      analyses.push({ ...a, model: options.model, requestedLanguage: options.language })
    }
  }
  signal.throwIfAborted()
  for (const a of analyses) for (const s of a.scenes) {
    delete s.keep
    delete s.description
    delete s.safeTop
  }
  let summary = 'Local analysis. Codex frame interpretation off.'
  if (options.codex) {
    try {
      summary = await interpret(workspace, request, analyses, directory, signal, report)
    } catch (error) {
      signal.throwIfAborted()
      summary = 'Local analysis only. Codex unavailable. ' + (error as Error).message
    }
  }
  signal.throwIfAborted()
  const retained: Clip[] = []
  const tracks = request.analyseOnly ? project.tracks : cutProject(project, request, analyses, edits, retained)
  const untouched = previous.filter(a => !files.some(f => f.id === a.assetId))
  const { music, effects, cleanup, room, strength, musicId, musicLevel, effectsLevel, duck } = options
  const audio = { music, effects, cleanup, room, strength, musicId, musicLevel, effectsLevel, duck }
  const auto = { analyses: [...analyses, ...untouched], summary, edits, audio, brief: options.brief }
  const allowed = (kind: string) => !!({ image: options.photos, video: options.footage, page: options.screenshots,
    url: options.screenshots, heading: options.headings, graphic: options.graphics } as Record<string, boolean>)[kind]
  const types = ['image', 'video', 'page', 'heading', 'graphic'].filter(allowed)
  const base = await audioEdit(workspace, { ...project, tracks, auto }, request, retained, signal, report)
  if (!options.codex || !retained.length || !(types.length || options.punch || music || effects)) return base

  // Give Codex the final speech timings and preserve manual layers.
  const intervals = retained.map(c => {
    const analysis = analyses.find(a => a.assetId === c.assetId)!
    const fps = project.format.fps
    const scenes = analysis.scenes.filter(s => s.end * fps > c.offset && s.start * fps < c.offset + c.duration)
    const clearance = scenes.map(s => s.manualTop ?? s.safeTop).filter(n => n != null)
    return { start: c.start, end: end(c), topPercent: clearance.length ? Math.min(...clearance) : undefined }
  })
  const layers = !types.length ? base.tracks : base.tracks.map(t => ({ ...t, clips: t.clips.filter(c => !c.automatic ||
    !intervals.some(r => r.start <= c.start && c.start < r.end)) }))
  const working = { ...workspace, project: { ...base, tracks: layers } }
  const client = new Codex(directory, event => {
    if ('stage' in event) report({ stage: 'Codex · ' + event.stage, index: 0, total: 0, name: '' })
  }, 'overlay')
  const stop = () => client.close()
  signal.addEventListener('abort', stop, { once: true })
  try {
    report({ stage: 'Planning timeline edits', index: 0, total: 0, name: '' })
    const session = await client.connect(false, true)
    const model = request.model || session.models[0]
    const effort = request.effort ?? (session.efforts[model]?.includes('high') ? 'high' : session.efforts[model]?.[0])
    const text = `Edit the retained timeline. Read the project first. Follow the user's brief within enabled options.
Style: ${options.style}. Pace: ${options.intensity}.
The brief takes precedence over the profile: ${options.brief || 'Use editorial judgment.'}
Use retainedWords [start,end,text] in project frames and the actual scene descriptions. Respect existing
manual edits and preserve speech. Work across the selection. Skip unnecessary edits. Report missing items.
Allowed intervals (end exclusive): ${JSON.stringify(intervals)}
${options.punch ? 'Use edit_project action punchIn with start, duration and punch (%) where emphasis and framing warrant it. Prefer 5–15% unless directed otherwise. Time it to the content.' : 'No punch-ins.'}
${music || effects ? `Use list_sounds and insert_sound for authorised library audio only. Music enabled: ${music}.
${music && musicId ? 'Use only soundtrack ID ' + musicId : ''} Effects enabled: ${effects}.
Choose sounds, source offsets, durations and placements from the brief and content. Use list_sounds with id
for source beats and levels. Use project frames. Omit volume and duck to keep the user's mix settings
unless the brief explicitly changes them. Place music before beat-synced edits and read_project again.
Use effects for meaningful cues. Leave room for speech.` : 'No audio edits.'}
${types.length ? `Visuals: ${types.join(', ')}. Transitions: ${options.transitions}. Use addMedia or addText.
Read relevant research passages. Prefer permitted paper figures and actual images. Inspect search results,
reuse available assets or compose accurate diagrams. Specify start, duration, x, y, scale and height.
Use topPercent as the upper safe band. Avoid covering faces and captions.` : 'No visual overlays.'}`
    const result = await client.ask(working, { text, model, effort, frame: intervals[0].start }, undefined,
      { clips: retained, allowed, options })
    edits.push(result.text || 'Creative edit complete.')
    auto.summary += result.draft.clipId ? ' Codex edited the timeline. See cut notes.' : ' No additional edits.'
    return result.draft.clipId ? result.draft.project : base
  } catch (error) {
    signal.throwIfAborted()
    auto.summary += ' Creative edit incomplete. ' + (error as Error).message
    return base
  } finally {
    signal.removeEventListener('abort', stop)
    client.close()
  }
}
