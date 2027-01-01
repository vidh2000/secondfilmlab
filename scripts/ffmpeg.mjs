import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

// Windows build linked from ffmpeg.org/download.html. Pin the archive and its published digest.
const name = 'ffmpeg-9.1-essentials_build'
const digest = 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
const archive = join('.tools', name + '.zip')
mkdirSync('.tools', { recursive: true })
if (!existsSync(archive)) {
  console.log('Downloading FFmpeg and ffprobe from gyan.dev into .tools')
  execFileSync('curl.exe', ['-fL', '--retry', '2', '-o', archive,
    'https://www.gyan.dev/ffmpeg/builds/packages/' + name + '.zip'], { stdio: 'inherit' })
}
const hash = createHash('sha256')
for await (const chunk of createReadStream(archive)) hash.update(chunk)
if (hash.digest('hex') !== digest) {
  unlinkSync(archive)
  throw new Error('FFmpeg archive checksum mismatch. Run setup:ffmpeg again to retry.')
}
execFileSync('tar.exe', ['-xf', archive, '-C', '.tools', '--strip-components', '2',
  name + '/bin/ffmpeg.exe', name + '/bin/ffprobe.exe'])
unlinkSync(archive)
for (const tool of ['ffmpeg', 'ffprobe']) {
  console.log(execFileSync(join('.tools', tool + '.exe'), ['-version'], { encoding: 'utf8' }).split('\n')[0])
}
