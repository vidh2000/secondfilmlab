export type Format = {
  width: number
  height: number
  fps: 25 | 30
}

export type Asset = {
  id: string
  name: string
  path: string
  kind: 'video' | 'audio' | 'image'
  bytes: number
  duration?: number
  width?: number
  height?: number
  rotation?: number
  fps?: number
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
}

export type Details = { title: string; format: Format }
export type Project = Details & {
  version: 1
  id: string
  created: string
  updated: string
  assets: Asset[]
}

export type Recent = Details & { directory: string }
export type Settings = { root: string; recent: Recent[] }
export type Workspace = {
  directory: string
  project: Project
  missing: string[]
  canUndo: boolean
  canRedo: boolean
}

export type Progress = { name: string; index: number; total: number; stage: string }
