import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Check, Redo2, Save, Settings2, Undo2, X } from 'lucide-react'
import type { Progress, Settings, Workspace } from '../project'
import type { API } from '../electron/preload'
import { ProjectForm, Projects } from './ProjectForm'
import { Library } from './Library'
import './style.css'

declare global {
  interface Window { lab: API }
}

const lab = window.lab

function App() {
  const [settings, setSettings] = useState<Settings>()
  const [workspace, setWorkspace] = useState<Workspace>()
  const [selected, select] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress>()
  const [message, setMessage] = useState('')
  const [dragging, setDragging] = useState(false)
  const [saved, setSaved] = useState(false)
  const [editing, setEditing] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  const project = workspace?.project

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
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
        if (next.project.id !== project?.id) select(undefined)
      }
    })
  }

  function importMedia(files?: File[]) {
    void run(async () => {
      const { workspace: next, errors } = await lab.importMedia(files)
      setWorkspace(next)
      if (next.project.assets.length > (project?.assets.length ?? 0)) select(next.project.assets.at(-1)?.id)
      setMessage(errors.join('\n'))
    })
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
    return lab.onProgress(setProgress)
  }, [])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (busy || modal.current?.open || !e.ctrlKey || e.target instanceof HTMLInputElement) return
      switch (e.key.toLowerCase()) {
        case 'o': load(() => lab.open()); break
        case 'i': if (project) importMedia(); break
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
      if (project && !busy && e.dataTransfer.types.includes('Files')) setDragging(true)
    }}
    onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
    onDrop={e => {
      e.preventDefault()
      setDragging(false)
      if (project && e.dataTransfer.files.length) importMedia([...e.dataTransfer.files])
    }}>
    <header>
      <div className="brand">
        <svg width="27" height="26" viewBox="0 0 27 26" aria-hidden="true">
          <path fill="currentColor" d="M6 2h21l-4 6H2zM4 10h15l-4 6H0zm0 8h21l-4 6H0z" />
        </svg>secondfilmlab
      </div>
      {project && <span className="truncate">{project.title}</span>}
    </header>
    <div className="body" inert={busy}>
      {workspace && project ? <>
        <nav>
          <button className="plain" onClick={() => run(async () => {
            setSettings(await lab.settings())
            setWorkspace(undefined)
          })}><ArrowLeft />Projects</button>
          <div className="divider" />
          <button className="plain" onClick={() => {
            setEditing(true)
            modal.current?.showModal()
          }}>
            <Settings2 />{project.format.width} × {project.format.height} · {project.format.fps} fps
          </button>
          <span className="spacer" />
          <button className="plain" title="Undo (Ctrl+Z)" disabled={!workspace.canUndo}
            onClick={() => load(() => lab.history('undo'))}><Undo2 /></button>
          <button className="plain" title="Redo (Ctrl+Y)" disabled={!workspace.canRedo}
            onClick={() => load(() => lab.history('redo'))}><Redo2 /></button>
          <button onClick={save} title="Ctrl+S">{saved ? <Check /> : <Save />}{saved ? 'Saved' : 'Save'}</button>
        </nav>
        <Library key={project.id} workspace={workspace} selected={selected} select={select}
          importMedia={() => importMedia()} preview={(id, ready) => run(async () => {
            await lab.preview(id)
            ready()
          })} />
        <dialog ref={modal} onClose={() => setEditing(false)}>
          <div className="row"><h1>Project settings</h1>
            <button className="plain" title="Close" onClick={() => modal.current?.close()}><X /></button>
          </div>
          {editing && <ProjectForm initial={project} submit={input => load(() => lab.save(input))} />}
        </dialog>
      </> : settings && <Projects settings={settings}
        chooseRoot={() => run(async () => setSettings(await lab.chooseRoot()))}
        create={input => load(() => lab.create(input))} open={index => load(() => lab.open(index))} />}
    </div>
    {dragging && <div className="drag">Drop to import media</div>}
    {message && <aside role="alert"><span>{message}</span>
      <button title="Dismiss" onClick={() => setMessage('')}><X /></button></aside>}
    {progress && <aside role="status">
      <span>{progress.stage} ({progress.index}/{progress.total}) · {progress.name}</span>
      <button onClick={lab.cancel}>Cancel</button>
    </aside>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
