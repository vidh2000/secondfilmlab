import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Source, Workspace } from '../project'
import { python } from './python'

const execute = promisify(execFile)

export async function extractSource(directory: string, kind: 'url' | 'pdf', value: string, signal: AbortSignal): Promise<Source> {
  const id = randomUUID()
  try {
    const { stdout } = await execute(python, ['-I', '-B', '-X', 'utf8', join(__dirname, '../../python/source.py'),
      kind, value, join(directory, 'sources', id)], { windowsHide: true, signal, timeout: 60000 })
    return { ...JSON.parse(stdout), id }
  } catch (error) {
    signal.throwIfAborted()
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message
    throw new Error(reason + ' Attach a readable PDF or paste your notes.')
  }
}

export async function readSource(workspace: Workspace, id: string) {
  const source = workspace.project.writing?.sources?.find(s => s.id === id)
  if (!source || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Unknown project source.')
  const file = join(workspace.directory, 'sources', id + '.txt')
  if (!(await lstat(file).catch(() => null))?.isFile()) throw new Error('Source text missing. Reattach the document.')
  return readFile(file, 'utf8')
}
