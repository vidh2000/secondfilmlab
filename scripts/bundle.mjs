import { bundle } from '@remotion/bundler'
import { resolve } from 'node:path'

// Compile once at build time, never during an export.
await bundle({ entryPoint: resolve('video/root.tsx'), outDir: resolve('dist/render') })
