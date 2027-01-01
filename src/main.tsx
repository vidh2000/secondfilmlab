import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StyleLibrary } from './StyleLibrary'
import { ArrowLeft, Check, FolderOpen, Redo2, Save, Settings2, Undo2, X } from 'lucide-react'
import type { ExportContext } from './Export'
import type { ChatRequest, Settings, Track, Workspace, Writing } from '../project'
import { advance, type Activity } from './EditActivity'
import type { API } from '../electron/preload'
import { ProjectForm, Projects, type Page } from './ProjectForm'
import './style.css'
import './studio.css'

declare global {
  interface Window { lab: API }
}

const lab = window.lab
const Editor = lazy(async () => ({ default: (await import('./Editor.js')).Editor }))
const Export = lazy(async () => ({ default: (await import('./Export.js')).Export }))

function App() {
  const [settings, setSettings] = useState<Settings>()
  const [workspace, setWorkspace] = useState<Workspace>()
  const [page, setPage] = useState<Page>('Edit')
  const [recording, setRecording] = useState(false)
  const [output, setOutput] = useState('')
  const pending = useRef(Promise.resolve())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Activity>()
  const activity = progress?.steps ? progress : undefined
  const [message, setMessage] = useState('')
  const [dragging, setDragging] = useState(false)
  const [saved, setSaved] = useState(false)
  const [editing, setEditing] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  const exportContext = useRef<ExportContext>(null)
  const exportButton = useRef<HTMLButtonElement>(null)
  const project = workspace?.project

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    setOutput('')
    try {
      await pending.current
      await action()
    } catch (error) {
      modal.current?.close()
      setMessage((error as Error).message.replace(/^Error invoking remote method .*?: (Error: )?/, ''))
    } finally {
      setProgress(undefined)
      setBusy(false)
    }
  }

  function load(action: () => Promise<Workspace | undefined>) {
    void run(async () => {
      const next = await action()
      if (next) {
        modal.current?.close()
        setWorkspace(next)
      }
    })
  }

  function importMedia(files?: File[]) {
    void run(async () => {
      const { workspace: next, errors } = await lab.importMedia(files)
      if (next.project.assets.length > (project?.assets.length ?? 0)) setPage('Edit')
      setWorkspace(next)
      setMessage(errors.join('\n'))
    })
  }

  // Update the player immediately. Serialize autosaves with explicit actions and history.
  function edit(tracks: Track[], script?: string, writing?: Writing) {
    if (!project || !workspace || busy) return
    const next = { ...project, tracks, script: script ?? project.script, writing: writing ?? project.writing }
    if (next.review) next.review = { ...next.review, stale: true }
    setWorkspace({ ...workspace, project: next, canUndo: true, canRedo: false })
    pending.current = pending.current.then(async () => {
      try {
        await lab.edit(tracks, script, writing)
      } catch (error) {
        setMessage('Autosave failed. ' + (error as Error).message)
        setWorkspace(current => current?.project === next ? workspace : current)
      }
    })
  }

  async function ask(request: ChatRequest) {
    await pending.current
    const result = await lab.chat(request)
    const next = result.workspace
    if (next) setWorkspace(current => current?.project.id === next.project.id ? next : current)
    return result
  }

  function save() {
    void run(async () => {
      setWorkspace(await lab.save())
      setSaved(true)
      setTimeout(() => setSaved(false), 1600)
    })
  }

  useEffect(() => {
    void run(async () => setSettings(await lab.settings()))
    return lab.onProgress(event => setProgress(previous => advance(previous, event)))
  }, [])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (busy || recording || document.querySelector('dialog[open]') || !e.ctrlKey) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key.toLowerCase() !== 's') return
        e.target.blur()
      }
      switch (e.key.toLowerCase()) {
        case 'o': load(async () => { const next = await lab.open(); if (next) setPage('Edit'); return next }); break
        case 'i': if (project) importMedia(); break
        case 'e': exportButton.current?.click(); break
        case 's': if (project) save(); break
        case 'z':
        case 'y':
          if (project) load(() => lab.history(e.shiftKey || e.key === 'y' ? 'redo' : 'undo'))
          break
        default: return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return <div className="app"
    onDragOver={e => {
      e.preventDefault()
      if (project && !busy && !recording && e.dataTransfer.types.includes('Files')) setDragging(true)
    }}
    onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
    onDrop={e => {
      e.preventDefault()
      setDragging(false)
      if (!recording && project && e.dataTransfer.files.length) importMedia([...e.dataTransfer.files])
    }}>
    <header>
      <div className="brand">
        <svg width="27" height="26" viewBox="0 0 27 26" aria-hidden="true">
          <path fill="currentColor" d="M6 2h21l-4 6H2zM4 10h15l-4 6H0zm0 8h21l-4 6H0z" />
        </svg>secondfilmlab
      </div>
      {project && <span className="truncate">{project.title}</span>}
    </header>
    <div className="body" inert={busy && !activity}>
      {workspace && project ? <>
        <nav inert={recording || busy}>
          <button className="plain" onClick={() => run(async () => {
            setSettings(await lab.settings())
            setWorkspace(undefined)
          })}><ArrowLeft />Projects</button>
          <div className="divider" />
          <div className="switch">
            <button aria-pressed={page !== 'Record' && page !== 'Edit'} onClick={() => setPage('Research')}>Write</button>
            <button aria-pressed={page === 'Record'} onClick={() => setPage('Record')}>Record</button>
            <button aria-pressed={page === 'Edit'} onClick={() => setPage('Edit')}>Edit</button>
          </div>
          <button className="plain" onClick={() => {
            setEditing(true)
            modal.current?.showModal()
          }}>
            <Settings2 />{project.format.width} × {project.format.height} · {project.format.fps} fps
          </button>
          <span className="spacer" />
          <button className="plain" onClick={() => lab.reveal()} title={workspace.directory}><FolderOpen /></button>
          <button className="plain" title="Undo (Ctrl+Z)" disabled={!workspace.canUndo}
            onClick={() => load(() => lab.history('undo'))}><Undo2 /></button>
          <button className="plain" title="Redo (Ctrl+Y)" disabled={!workspace.canRedo}
            onClick={() => load(() => lab.history('redo'))}><Redo2 /></button>
          <button onClick={save} title="Ctrl+S">{saved ? <Check /> : <Save />}{saved ? 'Saved' : 'Save'}</button>
          <Suspense fallback={null}>
            <Export key={project.id} ref={exportButton} project={project} context={() => exportContext.current?.() ?? { frame: 0 }}
              submit={options => run(async () => setOutput(await lab.exportFilm(options) ?? ''))} />
          </Suspense>
        </nav>
        <Suspense fallback={<div className="empty">Opening editor…</div>}>
          <Editor key={project.id} exportContext={exportContext} workspace={workspace} edit={edit} ask={ask} busy={busy} report={setMessage}
            load={load} defaults={settings?.auto} activity={activity}
            page={page} setPage={setPage} attach={url => load(() => lab.attach(url))}
            setRecording={setRecording} onTake={setWorkspace}
            importMedia={() => importMedia()} preview={(id, ready) => run(async () => {
              await lab.preview(id)
              ready()
            })} />
        </Suspense>
        <dialog ref={modal} onClose={() => setEditing(false)}>
          <div className="row"><h1>Project settings</h1>
            <button className="plain" title="Close" onClick={() => modal.current?.close()}><X /></button>
          </div>
          <StyleLibrary project={project} load={load} />
          {editing && <ProjectForm initial={project} submit={input => load(() => lab.save(input))} />}
        </dialog>
      </> : settings && <Projects settings={settings}
        chooseRoot={() => run(async () => setSettings(await lab.chooseRoot()))}
        create={(input, start) => load(async () => {
          if (start === 'Import') {
            const result = await lab.createFromMedia(input)
            if (!result) return
            setMessage(result.errors.join('\n'))
            setPage('Edit')
            return result.workspace
          }
          setPage(start)
          return lab.create(input)
        })} open={index => load(async () => { setPage('Edit'); return lab.open(index) })} />}
    </div>
    {dragging && <div className="drag">Drop to import media</div>}
    {message && <aside role="alert"><span>{message}</span>
      <button title="Dismiss" onClick={() => setMessage('')}><X /></button></aside>}
    {output && !message && <aside><span>Exported {output}</span>
      <button onClick={lab.showExport}>Show in folder</button>
      <button title="Dismiss" onClick={() => setOutput('')}><X /></button></aside>}
    {progress && !activity && <aside role="status">
      <span>{progress.stage}{progress.total > 0 && ' (' + progress.index + '/' + progress.total + ')'}
        {progress.name && ' · ' + progress.name}</span>
      <button onClick={lab.cancel}>Cancel</button>
    </aside>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
