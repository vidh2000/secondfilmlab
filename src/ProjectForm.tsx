import { ArrowRight, Check, Folder, FolderOpen, FolderSearch, FolderPlus, History, BookOpen, Lightbulb, FileText, Video, Import } from 'lucide-react'
import { useState } from 'react'
import { exportFormat, type Details, type Settings } from '../project'

type FormProps = {
  initial?: Details
  root?: string
  chooseRoot?: () => void
  submit: (details: Details, start: Page | 'Import') => void
}

export function ProjectForm({ initial, root, chooseRoot, submit }: FormProps) {
  const [title, setTitle] = useState(initial?.title ?? 'Untitled project')
  const [vertical, setVertical] = useState(initial?.format.width !== 1920)
  const [fps, setFps] = useState(initial?.format.fps ?? 30)

  return <form onSubmit={e => {
    e.preventDefault()
    const button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement
    submit({ title, format: exportFormat(vertical, fps) },
      (button?.value || 'Edit') as Page | 'Import')
  }}>
    <label>Project name
      <input value={title} onChange={e => setTitle(e.target.value)} onFocus={e => e.target.select()}
        placeholder="Project name" required maxLength={100} />
    </label>
    <div>
      <span className="label">Canvas</span>
      <div className="formats">
        {[true, false].map(portrait => <button type="button" key={String(portrait)}
          aria-pressed={portrait === vertical} onClick={() => setVertical(portrait)}>
          <span className={portrait ? 'portrait' : 'landscape'} />
          <span>{portrait ? 'Vertical' : 'Landscape'}
            <small>{portrait ? '1080 × 1920' : '1920 × 1080'}</small>
          </span>
          {portrait === vertical && <Check size={14} />}
        </button>)}
      </div>
    </div>
    <div className="row">
      <span className="label">Frame rate</span>
      <div className="switch">{([25, 30] as const).map(rate =>
        <button type="button" key={rate} aria-pressed={rate === fps}
          onClick={() => setFps(rate)}>{rate} fps</button>)}</div>
    </div>
    {root && <div>
      <span className="label">Project location</span>
      <button type="button" title={root} className="location" onClick={chooseRoot}>
        <Folder /><span dir="rtl">{root}</span><strong>Change</strong>
      </button>
    </div>}
    {initial ? <button className="primary">Save changes<ArrowRight /></button> :
      <div className="starts">
        <button className="primary" value="Import"><Import />Import footage</button>
        <button value="Edit">Blank timeline<ArrowRight /></button>
        <button value="Research"><BookOpen />Research</button>
        <button value="Topic"><Lightbulb />Topic &amp; ideas</button>
        <button value="Script"><FileText />My script</button>
        <button value="Record"><Video />Record</button>
      </div>}
  </form>
}

export type Page = 'Research' | 'Topic' | 'Script' | 'Record' | 'Edit'

export function Projects({ settings, chooseRoot, create, open }: {
  settings: Settings; chooseRoot: () => void; create: (details: Details, page: Page | 'Import') => void; open: (index?: number) => void
}) {
  return <main className="home">
    <section className="new">
      <h1><FolderPlus />New project</h1>
      <ProjectForm root={settings.root} chooseRoot={chooseRoot} submit={create} />
    </section>
    <section className="recent">
      <div className="row">
        <h1><History />Recent projects</h1>
        <button onClick={() => open()} title="Ctrl+O"><FolderOpen />Open project</button>
      </div>
      {settings.recent.length ? <div className="list">
        {settings.recent.map(({ directory, format, title }, i) =>
          <button key={directory} onClick={() => open(i)} title={directory}>
            <span className="tile"><span className={format.width === 1080 ? 'portrait' : 'landscape'} /></span>
            <span className="truncate">{title}<small>{directory}</small></span>
            <small>{format.fps} fps</small><ArrowRight />
          </button>)}
      </div> : <div className="empty">
        <FolderSearch />
        <h2>No recent projects</h2>
        <p>Open an existing project.json or create a project.</p>
      </div>}
    </section>
  </main>
}
