const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')

// Package a private interpreter, not the virtual environment's machine-specific launcher.
const python = '.tools/analysis/Scripts/python.exe'
const base = execFileSync(python, ['-I', '-B', '-c',
  'import av, bs4, faster_whisper, pymupdf, sys; print(sys.base_prefix)'], { encoding: 'utf8' }).trim()
for (const file of ['ffmpeg.exe', 'ffprobe.exe']) {
  if (!existsSync('.tools/' + file)) throw new Error('Run npm.cmd run setup:ffmpeg first.')
}

module.exports = {
  appId: 'com.secondailab.secondfilmlab',
  directories: { output: 'release' },
  artifactName: 'secondfilmlab-Setup-${version}.exe',
  electronDist: 'node_modules/electron/dist',
  // Remotion, the Codex executable and the media workers need ordinary filesystem paths.
  asar: false,
  npmRebuild: false,
  files: ['dist/**/*', '!dist/src/**/*', 'python/*.py'],
  extraResources: [
    { from: '.tools', to: 'app/.tools', filter: ['ffmpeg.exe', 'ffprobe.exe'] },
    { from: base, to: 'app/.tools/analysis', filter: [
      'python.exe', 'python*.dll', 'vcruntime*.dll', 'LICENSE.txt', 'DLLs/**/*', 'Lib/**/*',
      '!Lib/{site-packages,test,idlelib,tkinter,ensurepip,venv}/**/*', '!**/__pycache__/**/*',
    ] },
    { from: '.tools/analysis/Lib/site-packages', to: 'app/.tools/analysis/Lib/site-packages',
      filter: ['**/*', '!pip{,-*}/**/*', '!**/{__pycache__,tests,test}/**/*', '!**/*.pyi'] },
  ],
  win: { icon: 'build/icon.ico' },
  nsis: {
    // Extract directly into the install folder. The default 7z path copies every file twice.
    differentialPackage: false, useZip: true,
    oneClick: false, allowElevation: false, allowToChangeInstallationDirectory: true,
    perMachine: false, runAfterFinish: false,
  },
}
