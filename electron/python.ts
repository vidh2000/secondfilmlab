import { existsSync } from 'node:fs'
import { join } from 'node:path'

// The installer includes the interpreter. Development uses the local virtual environment.
const root = join(__dirname, '../../.tools/analysis')
const bundled = join(root, 'python.exe')
export const python = existsSync(bundled) ? bundled : join(root, 'Scripts/python.exe')
