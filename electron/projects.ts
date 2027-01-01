import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Asset, Details, Project, Settings, Workspace } from '../project'
import { extensions } from './media'

const folders = ['media', 'cache', 'graphics', 'sources', 'audio', 'exports']
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

export async function writeJson(file: string, value: unknown) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', flush: true })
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
function validate(project: Project) {
  if (project.version !== 1 || !uuid.test(project.id) || !Array.isArray(project.assets)) {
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

  static async create(root: string, input: Details) {
    const now = new Date().toISOString()
    const project: Project = {
      version: 1, id: randomUUID(), ...details(input), created: now, updated: now, assets: [],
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
    }
    return new Session(directory, project, missing)
  }

  state(): Workspace {
    return { directory: this.directory, project: this.project, missing: this.missing,
      canUndo: !!this.undo.length, canRedo: !!this.redo.length }
  }

  save(input?: Details) {
    return this.commit(input && details(input))
  }

  addAssets(batch: Asset[]) {
    return this.commit({ assets: [...this.project.assets, ...batch] })
  }

  async history(direction: 'undo' | 'redo') {
    const from = direction === 'undo' ? this.undo : this.redo
    const to = direction === 'undo' ? this.redo : this.undo
    const next = from.at(-1)
    if (next) {
      await this.commit(next, to)
      from.pop()
    }
  }

  // Only advance in-memory state after the replacement succeeds.
  private async commit(change?: Partial<Project>, history?: Project[]) {
    const project = { ...this.project, ...change, updated: new Date().toISOString() }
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
