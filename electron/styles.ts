import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ordinary, research, type ModelChoice, type Progress, type Reference, type Style, type StyleBook, type Workspace } from '../project'
import { inspectImages, measure, proofPath, sheet, type Report } from './evidence'
import { inspect, poster, run } from './media'
import { writeJson } from './projects'

type LocalBook = Omit<StyleBook, 'references'> & { references: (Reference & { file: string })[] }
export const styleRoot = join(process.env.LOCALAPPDATA!, 'secondfilmlab', 'styles')
const index = join(styleRoot, 'library.json')

export function referenceSheet(id: string, index: number) {
  return sheet(proofPath(styleRoot, id), index)
}

export async function book(): Promise<LocalBook> {
  await mkdir(join(styleRoot, 'cache'), { recursive: true })
  try { return JSON.parse(await readFile(index, 'utf8')) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { styles: [research, ordinary], references: [], defaultId: research.id, grades: {} }
  }
}

export async function saveBook(data: LocalBook) {
  await writeJson(index, data)
  return publicBook(data)
}

export function publicBook(data: LocalBook): StyleBook {
  return { ...data, references: data.references.map(({ file, ...ref }) => ref) }
}

// Link large references in place. Removing a link never deletes the user's video.
export async function linkReferences(files: string[], signal: AbortSignal, report: Report) {
  const data = await book()
  const ids: string[] = []
  const notes: string[] = []
  for (const [i, file] of files.entries()) {
    signal.throwIfAborted()
    const name = basename(file)
    report({ stage: 'Linking reference', name, index: i + 1, total: files.length })
    if (/\.(md|txt)$/i.test(name)) {
      notes.push((await readFile(file, 'utf8')).trim())
      continue
    }
    const existing = data.references.find(r => r.file === file)
    if (existing) { ids.push(existing.id); continue }
    const info = await inspect(file, signal)
    if (info.kind !== 'video' || !info.duration) throw new Error('Select a video reference: ' + name)
    const id = randomUUID()
    await run('ffmpeg', ['-i', file, '-frames:v', '1', '-vf', 'scale=240:180:force_original_aspect_ratio=decrease',
      poster(styleRoot, id)], signal)
    data.references.push({ id, name, file, duration: info.duration })
    ids.push(id)
  }
  return { book: await saveBook(data), ids, text: notes.join('\n\n') }
}

const text = { type: 'string' }
const fields = { observations: text, visuals: text, pacing: text, audio: text, writing: text, font: text,
  captionY: { type: 'integer' }, size: { type: 'integer' }, overlayWidth: { type: 'integer' } }

export async function analyseStyle(workspace: Workspace, directory: string, profile: Style,
  choice: ModelChoice & { codex: boolean }, signal: AbortSignal, report: Report) {
  const data = await book()
  const refs = data.references.filter(r => profile.references.includes(r.id))
  if (!refs.length) throw new Error('Select at least one reference.')
  const images: string[] = []
  for (const [i, ref] of refs.entries()) {
    const cache = proofPath(styleRoot, ref.id)
    const stage = (p: Progress) => report({ ...p, name: ref.name, index: i + 1, total: refs.length })
    stage({ stage: 'Measuring references', name: '', index: 0, total: 0 })
    const measured = await measure(ref.file, cache, ref.duration, signal, stage)
    ref.sheets = measured.sheets
    const m = measured.measurements
    const levels = measured.audio.levels
    const energy = []
    for (let n = 0; n < levels.length; n += 10) energy.push(Math.max(...levels.slice(n, n + 10)))
    ref.measurements = JSON.stringify({ ...m, loudest100msPerSecondDb: energy })
    await writeJson(join(cache, 'measurements.json'), JSON.parse(ref.measurements))
    if (choice.codex) images.push(await referenceSheet(ref.id, Math.floor((ref.sheets - 1) / 2)))
  }
  const saved = await saveBook(data)
  const local = 'Local measurements only. Inspect the sheets and add your own notes.'
  if (!choice.codex) return { book: saved, profile, status: local }
  try {
    const prompt = `Infer reusable editing preferences from these reference contact sheets in order.
Each shows a sample of the video in seconds. Use the local cut estimates, upper and lower frame changes
and audio levels. Frame changes are not proof of graphics or words. You have no audio playback.
Summarise typical graphic positions and density, text and caption timing, zoom frequency, shot timing,
montage rhythm, transitions, and likely sound placement. Qualify uncertainty. Don't copy identity,
branding, language, graphics or music. For observations return concise Markdown bullets describing
only what the references show, with examples and timecodes where useful. Keep user preferences separate.
Use a common Windows font, captionY and overlayWidth in percent
and size in output pixels. Keep the existing preferences when evidence is weak.
Current profile: ${JSON.stringify(profile)}
Measurements: ${JSON.stringify(refs.map(r => JSON.parse(r.measurements!)))}`
    const result = await inspectImages(workspace, directory, choice, prompt, images, {
      type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false,
    }, signal, report)
    const { observations, ...draft } = result.data
    if (!(draft.size >= 8 && draft.size <= 400 && draft.captionY >= 0 && draft.captionY <= 100
      && draft.overlayWidth > 0 && draft.overlayWidth <= 100)) throw new Error('Invalid suggested layout.')
    return { book: saved, profile: { ...profile, ...draft }, observations, status: result.model + ' suggestions. Review before saving.' }
  } catch (error) {
    signal.throwIfAborted()
    return { book: saved, profile, status: local + ' ' + (error as Error).message }
  }
}
