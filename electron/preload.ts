import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Asset, Candidate, Clip, Crop, Sound, VisualQuery } from '../project'
import type { ExportOptions, Grade, ModelChoice, Preference, ReviewRequest, Style, StyleBook } from '../project'
import type { AutoRequest, ChatEvent, ChatRequest, ChatResult, ChatSession, Details, Progress, Settings, Track, Workspace, Writing } from '../project'

function listen<T>(channel: string, callback: (data: T) => void) {
  const listener = (_: Electron.IpcRendererEvent, data: T) => callback(data)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

const api = {
  styles: (): Promise<StyleBook> => ipcRenderer.invoke('styles'),
  saveStyle: (style: Style, mode: 'project' | 'save' | 'default', observations?: string): Promise<Workspace> =>
    ipcRenderer.invoke('style-save', style, mode, observations),
  remember: (preference: Preference): Promise<void> => ipcRenderer.invoke('remember', preference),
  saveGrade: (name: string, grade: Grade): Promise<Record<string, Grade>> => ipcRenderer.invoke('grade-save', name, grade),
  inspiration: (): Promise<void> => ipcRenderer.invoke('inspiration'),
  importReferences: (folder: boolean): Promise<{ book: StyleBook; ids: string[]; text: string } | undefined> =>
    ipcRenderer.invoke('reference-import', folder),
  removeReference: (id: string): Promise<StyleBook> => ipcRenderer.invoke('reference-remove', id),
  analyseStyle: (profile: Style, choice: ModelChoice & { codex: boolean }):
    Promise<{ book: StyleBook; profile: Style; status: string; observations?: string }> => ipcRenderer.invoke('style-analyse', profile, choice),
  onStyleProgress: (callback: (p: Progress) => void) => listen('style-progress', callback),
  review: (request: ReviewRequest): Promise<Workspace | undefined> => ipcRenderer.invoke('review', request),
  showEvidence: (kind: 'reference' | 'review', id: string): Promise<void> => ipcRenderer.invoke('show-evidence', kind, id),
  sounds: (): Promise<Sound[]> => ipcRenderer.invoke('sounds'),
  importSounds: (type: Sound['type'], tags: string): Promise<{ sounds: Sound[]; errors: string[] }> =>
    ipcRenderer.invoke('import-sounds', type, tags),
  renameSound: (s: Sound): Promise<Sound[]> => ipcRenderer.invoke('rename-sound', s.id, s.name, s.tags, s.energy, s.bpm),
  insertSound: (id: string, start: number): Promise<{ workspace: Workspace; clip: Clip }> => ipcRenderer.invoke('insert-sound', id, start),
  cleanVoice: (id: string, strength: number, room: boolean, all: boolean): Promise<Workspace> =>
    ipcRenderer.invoke('clean-voice', id, strength, room, all),
  searchVisuals: (query: VisualQuery): Promise<Candidate[]> => ipcRenderer.invoke('visual-search', query),
  previewVisual: (id: string): Promise<void> => ipcRenderer.invoke('visual-preview', id),
  importVisual: (id: string, crop: Crop | undefined, permission: boolean, frame?: number):
    Promise<{ workspace: Workspace; asset: Asset; clip?: Clip }> => ipcRenderer.invoke('visual-import', id, crop, permission, frame),
  openLink: (url: string): Promise<void> => ipcRenderer.invoke('visual-link', url),
  closeVisuals: (): Promise<void> => ipcRenderer.invoke('visual-close'),
  settings: (): Promise<Settings> => ipcRenderer.invoke('settings'),
  chooseRoot: (): Promise<Settings> => ipcRenderer.invoke('choose-root'),
  create: (details: Details): Promise<Workspace> => ipcRenderer.invoke('create', details),
  createFromMedia: (details: Details): Promise<{ workspace: Workspace; errors: string[] } | undefined> =>
    ipcRenderer.invoke('create-from-media', details),
  open: (index?: number): Promise<Workspace | undefined> => ipcRenderer.invoke('open', index),
  save: (details?: Details): Promise<Workspace> => ipcRenderer.invoke('save', details),
  edit: (tracks: Track[], script?: string, writing?: Writing): Promise<void> => ipcRenderer.invoke('edit', tracks, script, writing),
  attach: (url?: string): Promise<Workspace> => ipcRenderer.invoke('attach', url),
  source: (id: string): Promise<string> => ipcRenderer.invoke('source', id),
  startTake: (): Promise<void> => ipcRenderer.invoke('take-start'),
  writeTake: (chunk: ArrayBuffer): Promise<void> => ipcRenderer.invoke('take-write', chunk),
  finishTake: (): Promise<Workspace> => ipcRenderer.invoke('take-finish'),
  onStopTake: (callback: () => void) => listen('take-stop', callback),
  connect: (fresh: boolean): Promise<ChatSession> => ipcRenderer.invoke('connect', fresh),
  chat: (request: ChatRequest): Promise<ChatResult> => ipcRenderer.invoke('chat', request),
  onChat: (callback: (event: ChatEvent) => void) => listen('chat-event', callback),
  cancelChat: () => ipcRenderer.send('chat-cancel'),
  disconnect: () => ipcRenderer.send('disconnect'),
  autoEdit: (request: AutoRequest): Promise<Workspace | undefined> => ipcRenderer.invoke('auto-edit', request),
  sceneNote: (id: string, index: number, note: string, manualTop?: number): Promise<Workspace> =>
    ipcRenderer.invoke('scene-note', id, index, note, manualTop),
  suggestPost: (choice: ModelChoice): Promise<string> => ipcRenderer.invoke('suggest-post', choice),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('copy-text', text),
  exportFilm: (options: ExportOptions): Promise<string | undefined> => ipcRenderer.invoke('export', options),
  showExport: (): Promise<void> => ipcRenderer.invoke('show-export'),
  history: (direction: 'undo' | 'redo'): Promise<Workspace> => ipcRenderer.invoke('history', direction),
  reveal: (): Promise<void> => ipcRenderer.invoke('reveal'),
  preview: (id: string): Promise<void> => ipcRenderer.invoke('preview', id),
  importMedia: (files?: File[]): Promise<{ workspace: Workspace; errors: string[] }> =>
    ipcRenderer.invoke('import', files?.map(file => webUtils.getPathForFile(file))),
  onProgress: (callback: (progress: Progress) => void) => listen('progress', callback),
  cancel: () => ipcRenderer.send('cancel'),
}

contextBridge.exposeInMainWorld('lab', api)
export type API = typeof api
