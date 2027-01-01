import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Preference, Workspace } from '../project'
import { writeText } from './projects'
import { book } from './styles'

const personal = 'STYLE.md'
const analysis = 'reference_analysis.md'
const initial = '# Editing preferences\n'
const heading = '# Reference observations\n'

export async function prepareGuide(root: string) {
  const folder = join(root, 'Inspiration')
  await mkdir(join(folder, 'references'), { recursive: true })
  for (const [name, body] of [[personal, initial], [analysis, heading]]) {
    await writeFile(join(folder, name), body, { flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error
    })
  }
  return folder
}

// Load other notes explicitly. The two live guides must never become stale copies in profiles.
export async function referenceFiles(root: string, extensions: string[]) {
  const folder = await prepareGuide(root)
  const files: string[] = []
  for (const path of [folder, join(folder, 'references')]) {
    for (const item of await readdir(path, { withFileTypes: true })) {
      if (!item.isFile() || !extensions.includes(extname(item.name).slice(1).toLowerCase())) continue
      if (path === folder && [personal, analysis].some(name => name.toLowerCase() === item.name.toLowerCase())) continue
      files.push(join(path, item.name))
    }
  }
  return files
}

async function readNote(file: string) {
  try { return await readFile(file, 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return ''
  }
}

export async function withGuide(root: string, ws: Workspace): Promise<Workspace> {
  const folder = join(root, 'Inspiration')
  const [style, observations, library] = await Promise.all([
    readNote(join(folder, personal)), readNote(join(folder, analysis)), book(),
  ])
  const selected = ws.project.style ?? library.styles.find(s => s.id === library.defaultId)
  const references = library.references.filter(r => r.sheets && selected?.references.includes(r.id))
    .map(({ id, name, sheets }) => ({ id, name, sheets }))
  return { ...ws, guide: { style, observations, references } }
}

export async function saveObservations(root: string, text: string) {
  const folder = await prepareGuide(root)
  await writeText(join(folder, analysis), heading + '\n' + text.trim() + '\n')
}

// Only a user-approved bullet can be added or replaced. Preserve handwritten sections.
export async function rememberPreference(root: string, preference: Preference) {
  const file = join(await prepareGuide(root), personal)
  const guide = await readNote(file)
  const line = '- ' + preference.text.trim().replace(/[\r\n]+/g, ' ')
  const newline = guide.includes('\r\n') ? '\r\n' : '\n'
  const lines = guide.split(/\r?\n/)
  if (lines.includes(line) || !preference.text.trim()) return
  if (preference.replaces) {
    const i = lines.indexOf('- ' + preference.replaces)
    if (i < 0) throw new Error('That preference has changed. Check STYLE.md before replacing it.')
    lines[i] = line
    await writeText(file, lines.join(newline))
  } else {
    await writeText(file, guide + (guide.endsWith('\n') ? '' : newline) + line + newline)
  }
}
