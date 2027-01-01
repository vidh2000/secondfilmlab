import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Details, Progress, Settings, Track, Workspace } from '../project'

const api = {
  settings: (): Promise<Settings> => ipcRenderer.invoke('settings'),
  chooseRoot: (): Promise<Settings> => ipcRenderer.invoke('choose-root'),
  create: (details: Details): Promise<Workspace> => ipcRenderer.invoke('create', details),
  open: (index?: number): Promise<Workspace | undefined> => ipcRenderer.invoke('open', index),
  save: (details?: Details): Promise<Workspace> => ipcRenderer.invoke('save', details),
  edit: (tracks: Track[]): Promise<void> => ipcRenderer.invoke('edit', tracks),
  exportFilm: (): Promise<string | undefined> => ipcRenderer.invoke('export'),
  showExport: (): Promise<void> => ipcRenderer.invoke('show-export'),
  history: (direction: 'undo' | 'redo'): Promise<Workspace> => ipcRenderer.invoke('history', direction),
  reveal: (): Promise<void> => ipcRenderer.invoke('reveal'),
  preview: (id: string): Promise<void> => ipcRenderer.invoke('preview', id),
  importMedia: (files?: File[]): Promise<{ workspace: Workspace; errors: string[] }> =>
    ipcRenderer.invoke('import', files?.map(file => webUtils.getPathForFile(file))),
  onProgress: (callback: (progress: Progress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: Progress) => callback(data)
    ipcRenderer.on('progress', listener)
    return () => { ipcRenderer.removeListener('progress', listener) }
  },
  cancel: () => ipcRenderer.send('cancel'),
}

contextBridge.exposeInMainWorld('lab', api)
export type API = typeof api
