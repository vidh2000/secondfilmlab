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
export type Grade = {
  exposure: number
  contrast: number
  saturation: number
  warmth: number
  shadows: number
  highlights: number
  intensity: number
}

export type Clip = {
  id: string
  assetId?: string
  title?: {
    text: string
    font: string
    size: number
    bold: boolean
    colour: string
    align: 'left' | 'center' | 'right'
  }
  // Integer project frames. The end frame is exclusive.
  start: number
  duration: number
  offset: number
  // Centre and scale in canvas percentages.
  x: number
  y: number
  scale: number
  rotation: number
  opacity: number
  fit: 'cover' | 'contain'
  grade?: Grade
  volume: number
  fadeIn: number
  fadeOut: number
}

export type Track = {
  id: string
  name: string
  clips: Clip[]
  hidden?: boolean
  muted?: boolean
  solo?: boolean
}

export type Source = {
  id: string
  title: string
  url?: string
  pages?: number
  characters: number
  notes?: string
}

export type Writing = {
  brief?: string
  audience?: string
  sources?: Source[]
  notes?: string
  ideas?: { hook: string; angle: string }[]
  angle?: string
  outline?: string
  storyboard?: string
  approved?: string
}

export type Project = Details & {
  version: 1
  id: string
  created: string
  updated: string
  assets: Asset[]
  tracks: Track[]
  script?: string
  writing?: Writing
}

export type ChatMessage = { role: 'user' | 'codex'; text: string }
export type ChatSession = {
  models: string[]
  efforts: Record<string, string[]>
  plan: string
  messages: ChatMessage[]
  legacy: boolean
}
export type ChatEvent = { delta: string } | { stage: string } | { summary: string }
export type Passage = { start: number; text: string }
export type ChatRequest = { text: string; frame: number; clipId?: string; model: string; effort?: string; passage?: Passage }
export type ChatResult = { text: string; workspace?: Workspace; clipId?: string }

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
