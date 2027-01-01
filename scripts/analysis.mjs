import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const python = '.tools/analysis/Scripts/python.exe'
function run(command, ...args) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(command + ' failed')
}

if (!existsSync(python)) run('py', '-3.11', '-m', 'venv', '.tools/analysis')
const pip = ['-m', 'pip', 'install', '--only-binary=:all:', '--disable-pip-version-check']
run(python, ...pip, '-r', 'python/requirements.txt')
const gpu = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv'], { windowsHide: true })
if (gpu.status === 0 && !process.argv.includes('--cpu')) {
  console.log(String(gpu.stdout))
  try {
    run(python, ...pip, 'nvidia-cublas-cu12==12.6.4.1', 'nvidia-cudnn-cu12==9.5.1.17')
  } catch {
    console.warn('GPU libraries unavailable. CPU transcription remains available.')
  }
}
run(python, '-E', '-s', '-X', 'utf8', 'python/models.py', 'small')
