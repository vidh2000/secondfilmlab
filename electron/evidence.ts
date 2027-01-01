import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelChoice, Progress, Workspace } from '../project'
import { worker } from './analysis'
import { Codex } from './codex'

export type Report = (data: Progress) => void
export type Evidence = {
  sheets: number; frames: number[]; blank: number[]
  audio: { peak: number; rms: number; levels: number[]; clipped: number; duration: number }
  measurements: { duration: number; cutSeconds: number[]; shotSecondsP25MedianP75: number[]
    upperChanges: number[]; lowerChanges: number[]; peakDb: number; rmsDb: number }
}

export function proofPath(root: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid evidence ID.')
  return join(root, 'cache', id)
}

export async function measure(file: string, cache: string, duration: number, signal: AbortSignal,
  report: Report, frames?: number[], fps?: number) {
  await mkdir(cache, { recursive: true })
  return worker<Evidence>({ evidence: true, file, cache, duration, frames, fps }, signal, report)
}

export async function sheet(folder: string, index: number) {
  const file = join(folder, index + '.jpg')
  if (!(await lstat(file)).isFile()) throw new Error('Missing contact sheet.')
  return 'data:image/jpeg;base64,' + (await readFile(file)).toString('base64')
}

// Use the same ephemeral, image-capable Codex connection as scene analysis.
export async function inspectImages(workspace: Workspace, directory: string, choice: ModelChoice,
  text: string, images: string[], schema: object, signal: AbortSignal, report: Report) {
  const client = new Codex(directory, e => {
    if ('stage' in e) report({ stage: 'Codex · ' + e.stage, index: 0, total: 0, name: '' })
  }, 'analyse')
  const stop = () => client.close()
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    const session = await client.connect(false, true)
    const model = choice.model || session.models[0]
    if (!session.models.includes(model)) throw new Error('Choose a model with image support.')
    const efforts = session.efforts[model]
    const effort = choice.effort ?? (efforts.includes('high') ? 'high' : efforts[0])
    const result = await client.ask(workspace, { text, frame: 0, model, effort }, { images, schema })
    return { model, data: JSON.parse(result.text) }
  } finally {
    signal.removeEventListener('abort', stop)
    client.close()
  }
}
