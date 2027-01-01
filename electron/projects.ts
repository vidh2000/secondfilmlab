import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Asset, AutoReport, Details, Project, Settings, Track, Workspace, Writing } from '../project'
import { animations, checkCrop, emptyTimeline, end, original, retime, shapes, sourceFrames } from '../timeline'
import { extensions } from './media'
import { addBeats, beatVersion } from './beats'

const folders = ['media', 'cache', 'graphics', 'sources', 'audio', 'exports']
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

export function writeJson(file: string, value: unknown) {
  return writeText(file, JSON.stringify(value, null, 2) + '\n')
}

export async function writeText(file: string, text: string) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, text, { flag: 'wx', flush: true })
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true })
    throw error
  }
}

export async function readSettings(file: string, root: string): Promise<Settings> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { root, recent: [] }
    throw error
  }
}

function details({ title, format }: Details): Details {
  const { width, height, fps } = format
  if (!title.trim()) throw new Error('Enter a project title.')
  if (!((width === 1080 && height === 1920) || (width === 1920 && height === 1080))
      || (fps !== 25 && fps !== 30)) throw new Error('Invalid project format.')
  return { title: title.trim(), format: { width, height, fps } }
}

// Never resolve an arbitrary path supplied by a project file.
export function validateWriting(w: Writing) {
  if (!w || typeof w !== 'object' || Array.isArray(w)
    || [w.brief, w.audience, w.notes, w.angle, w.outline, w.storyboard, w.approved].some(v => v !== undefined && typeof v !== 'string')
    || (w.ideas !== undefined && (!Array.isArray(w.ideas) || w.ideas.some(i => typeof i?.hook !== 'string' || typeof i.angle !== 'string')))
    || (w.sources !== undefined && (!Array.isArray(w.sources) || w.sources.some(s =>
      !uuid.test(s?.id) || typeof s.title !== 'string' || !Number.isInteger(s.characters)
      || (s.notes !== undefined && typeof s.notes !== 'string') || (s.url !== undefined && typeof s.url !== 'string'))))) {
    throw new Error('Invalid writing or source data.')
  }
}

function validate(project: Project) {
  if (project.writing !== undefined) validateWriting(project.writing)
  if (project.auto && (!Array.isArray(project.auto.analyses) || !Array.isArray(project.auto.edits)
    || project.auto.analyses.some(a => !uuid.test(a.assetId) || !Array.isArray(a.words) || !Array.isArray(a.scenes)))) {
    throw new Error('Invalid footage analysis.')
  }
  if (project.version !== 1 || !uuid.test(project.id) || !Array.isArray(project.assets)
    || (project.script !== undefined && typeof project.script !== 'string')) {
    throw new Error('Unsupported project file.')
  }
  details(project)
  const seen = new Set<string>()
  for (const asset of project.assets) {
    const ext = extname(asset.path)
    if (!uuid.test(asset.id) || seen.has(asset.id) || !extensions.includes(ext.slice(1))
        || asset.path !== 'media/' + asset.id + ext || typeof asset.name !== 'string'
        || !Number.isFinite(asset.bytes) || (asset.fps != null && !Number.isFinite(asset.fps))
        || (asset.duration != null && !Number.isFinite(asset.duration))
        || (asset.videoCodec != null && typeof asset.videoCodec !== 'string')
        || (asset.audioCodec != null && typeof asset.audioCodec !== 'string')
        || !['video', 'image', 'audio'].includes(asset.kind)) {
      throw new Error('Invalid media record in project.json.')
    }
    seen.add(asset.id)
  }
  if (project.tracks === undefined) project.tracks = emptyTimeline() // M01
  validateTimeline(project)
}

export function validateTimeline({ tracks, assets, format }: Project) {
  const ids = new Set<string>()
  function checkId(id: string) {
    if (!uuid.test(id) || ids.has(id)) throw new Error('Invalid or duplicate timeline ID.')
    ids.add(id)
  }
  if (!Array.isArray(tracks) || !tracks.length) throw new Error('Missing timeline tracks.')
  for (const name of ['Main', 'Overlay', 'Titles', 'Audio']) {
    if (!tracks.some(t => t.name === name)) throw new Error('Missing track: ' + name)
  }
  for (const row of tracks) {
    checkId(row.id)
    if (typeof row.name !== 'string' || !Array.isArray(row.clips)) throw new Error('Invalid track.')
    let previousEnd = 0
    for (const c of row.clips) {
      checkId(c.id)
      const asset = assets.find(a => a.id === c.assetId)
      if (c.title ? c.assetId != null || typeof c.title.text !== 'string' || !Number.isFinite(c.title.size)
        || !/^#[a-f0-9]{6}$/i.test(c.title.colour) || typeof c.title.font !== 'string'
        : !asset || (asset.kind !== 'image' && !asset.duration)) throw new Error('Invalid clip source.')
      if (![c.start, c.offset, c.duration, c.fadeIn, c.fadeOut].every(n => Number.isSafeInteger(n) && n >= 0)
        || c.duration < 1 || c.start < previousEnd || c.offset + c.duration > sourceFrames(asset, format.fps)) {
        throw new Error('Invalid clip timing or overlap. Use a separate track for overlapping clips.')
      }
      if (![c.x, c.y, c.scale, c.opacity, c.rotation, c.volume, c.punch ?? 0].every(Number.isFinite)
        || c.scale <= 0 || c.volume < 0 || c.volume > 100 || !['contain', 'cover'].includes(c.fit)
        || (c.grade && !Object.keys(original).every(k => Number.isFinite(c.grade![k as keyof typeof original])))) {
        throw new Error('Invalid clip properties.')
      }
      previousEnd = end(c)
      if (c.crop) checkCrop(c.crop)
      if (c.duck != null && (!Number.isFinite(c.duck) || c.duck < 0 || c.duck > 100)) throw new Error('Invalid music ducking.')
      if (c.voiceId && !assets.some(a => a.id === c.voiceId && a.kind === 'audio' && a.cleaned?.source === c.assetId)) {
        throw new Error('Voice cleanup belongs to a different recording.')
      }
      if ((c.shape && (!c.title || !shapes.includes(c.shape))) || (c.animation && !animations.includes(c.animation))
        || (c.accent && !/^#[a-f0-9]{6}$/i.test(c.accent)) || !Number.isFinite(c.value ?? 0)
        || !Number.isFinite(c.height ?? 1) || (c.height ?? 1) <= 0
        || !Number.isSafeInteger(c.enter ?? 0) || (c.enter ?? 0) < 0) throw new Error('Invalid visual settings.')
    }
  }
}

async function prepareFolders(directory: string) {
  for (const folder of folders) {
    const path = join(directory, folder)
    await mkdir(path, { recursive: true })
    if (!(await lstat(path)).isDirectory()) throw new Error('Invalid project folder: ' + folder)
  }
}

export class Session {
  private undo: Project[] = []
  private redo: Project[] = []
  private constructor(readonly directory: string, public project: Project, readonly missing: string[]) {}

  static async create(root: string, input: Details, style?: Project['style']) {
    const now = new Date().toISOString()
    const project: Project = {
      version: 1, id: randomUUID(), ...details(input), style, created: now, updated: now, assets: [], tracks: emptyTimeline(),
    }
    // The suffix keeps duplicate titles distinct and avoids reserved Windows filenames.
    const slug = project.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 60)
    const directory = join(root, slug + '-' + project.id.slice(0, 8))
    await mkdir(root, { recursive: true })
    await mkdir(directory)
    await prepareFolders(directory)
    await writeJson(join(directory, 'project.json'), project)
    return new Session(directory, project, [])
  }

  static async open(directory: string) {
    const file = join(directory, 'project.json')
    if (!(await lstat(file)).isFile()) throw new Error('Expected a local project.json file.')
    const project: Project = JSON.parse(await readFile(file, 'utf8'))
    validate(project)
    await prepareFolders(directory)
    const missing: string[] = []
    for (const asset of project.assets) {
      const info = await lstat(join(directory, asset.path)).catch(() => undefined)
      if (!info?.isFile()) missing.push(asset.id)
      else if (asset.sound?.type === 'music' && asset.sound.beats?.version !== beatVersion && asset.path.endsWith('.wav')) {
        await addBeats(join(directory, asset.path), asset.sound)
      }
    }
    return new Session(directory, project, missing)
  }

  state(): Workspace {
    return { directory: this.directory, project: this.project, missing: this.missing,
      canUndo: !!this.undo.length, canRedo: !!this.redo.length }
  }

  save(input?: Details) {
    if (input && input.format.fps !== this.project.format.fps) {
      return this.edit(retime(this.project, input.format.fps), details(input))
    }
    return this.commit(input && details(input))
  }

  edit(tracks: Track[], changes?: Details | Pick<Partial<Project>, 'assets' | 'script' | 'writing' | 'auto' | 'style' | 'review'>) {
    if (changes && 'script' in changes && changes.script !== undefined && typeof changes.script !== 'string') throw new Error('Invalid script.')
    if (changes && 'writing' in changes && changes.writing !== undefined) validateWriting(changes.writing)
    validateTimeline({ ...this.project, ...changes, tracks })
    return this.commit({ ...changes, tracks })
  }

  addAssets(batch: Asset[]) {
    return this.commit({ assets: [...this.project.assets, ...batch] })
  }

  async history(direction: 'undo' | 'redo') {
    const from = direction === 'undo' ? this.undo : this.redo
    const to = direction === 'undo' ? this.redo : this.undo
    const next = from.at(-1)
    if (next) {
      await this.commit({ ...next, script: next.script, writing: next.writing, auto: next.auto,
        review: next.review, style: next.style }, to)
      from.pop()
    }
  }

  // Only advance in-memory state after the replacement succeeds.
  private async commit(change?: Partial<Project>, history?: Project[]) {
    const project = { ...this.project, ...change, updated: new Date().toISOString() }
    if (!history && project.review && !change?.review && (change?.tracks || change?.format)) {
      project.review = { ...project.review, stale: true }
    }
    await writeJson(join(this.directory, 'project.json'), project)
    if (change) {
      const stack = history ?? this.undo
      stack.push(this.project)
      if (stack.length > 30) stack.shift()
      if (!history) this.redo = []
    }
    this.project = project
  }
}
