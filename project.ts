export type Format = {
  width: number
  height: number
  fps: 25 | 30
}

export type Crop = { left: number; top: number; width: number; height: number }
export type Credit = {
  source: string
  url?: string
  author?: string
  licence: string
  licenceUrl?: string
  page?: number
  crop?: Crop
}
export type VisualQuery = {
  kind: 'image' | 'video' | 'page' | 'url' | 'generate'
  query: string
  page?: number
  model?: string
}
export type Candidate = Credit & {
  id: string
  name: string
  preview: string
  video?: boolean
  needsPermission?: boolean
}
export type Sound = {
  id: string
  name: string
  type: 'music' | 'effect'
  tags: string
  duration: number
  energy: 'Low' | 'Medium' | 'High'
  bpm?: number
  beats?: { version: number; [fps: number]: number[] }
  levels: number[]
}

export type Asset = {
  sound?: Omit<Sound, 'duration' | 'levels'>
  cleaned?: { source: string; strength: number; room: boolean }
  credit?: Credit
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
  voiceId?: string
  autoVoice?: boolean
  dry?: boolean
  duck?: number
  autoSound?: 'music' | 'effect'
  height?: number
  animation?: 'none' | 'fade' | 'slide' | 'pop' | 'reveal' | 'emphasis'
  enter?: number
  shape?: 'text' | 'card' | 'bar' | 'arrow' | 'counter' | 'highlight' | 'outline'
  accent?: string
  value?: number
  crop?: Crop
  automatic?: boolean
  id: string
  assetId?: string
  captionOf?: string
  punch?: number
  autoPunch?: boolean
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
  permitted?: boolean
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

// Source measurements use seconds and survive changes to the project frame rate.
export type Word = { text: string; start: number; end: number; confidence: number }
export type Scene = {
  start: number; end: number; at: number
  brightness: number; contrast: number; motion: number; db: number
  description?: string; keep?: boolean; note?: string
  safeTop?: number; manualTop?: number
}
export type Analysis = {
  speech?: [number, number][]
  assetId: string
  words: Word[]
  scenes: Scene[]
  language?: string
  backend: string
  model: string
  requestedLanguage: string
}
type AudioOptions = {
  music: boolean
  effects: boolean
  cleanup: boolean
  room: boolean
  strength: number
  musicId: string
  musicLevel: number
  effectsLevel: number
  duck: number
}
export type AutoOptions = AudioOptions & {
  intensity: 'Restrained' | 'Balanced' | 'Fast'
  style: 'Talking head' | 'General video'
  brief: string
  model: 'tiny' | 'base' | 'small' | 'medium'
  device: 'auto' | 'cpu'
  language: string
  transcribe: boolean
  pauses: boolean
  retakes: boolean
  scenes: boolean
  captions: boolean
  punch: boolean
  colour: boolean
  codex: boolean
  headings: boolean
  photos: boolean
  screenshots: boolean
  footage: boolean
  graphics: boolean
  transitions: boolean
}
export type AutoRequest = {
  options: AutoOptions
  scope: 'project' | 'clip' | 'range'
  clipId?: string
  from: number
  to: number
  analyseOnly: boolean
  refresh: boolean
  model?: string
  effort?: string
}
export type AutoReport = { analyses: Analysis[]; summary: string; edits: string[]; audio?: AudioOptions; brief?: string }

export type Project = Details & {
  version: 1
  id: string
  created: string
  updated: string
  assets: Asset[]
  tracks: Track[]
  script?: string
  writing?: Writing
  auto?: AutoReport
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
export type Settings = { root: string; recent: Recent[]; auto?: AutoOptions }
export type Workspace = {
  directory: string
  project: Project
  missing: string[]
  canUndo: boolean
  canRedo: boolean
}

export type Progress = { name: string; index: number; total: number; stage: string }
