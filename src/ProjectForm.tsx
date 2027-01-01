import { ArrowRight, Check, Folder, FolderOpen, FolderSearch, FolderPlus, History } from 'lucide-react'
import { useState } from 'react'
import type { Details, Settings } from '../project'

type FormProps = {
  initial?: Details
  root?: string
  chooseRoot?: () => void
  submit: (details: Details) => void
}

export function ProjectForm({ initial, root, chooseRoot, submit }: FormProps) {
  const [title, setTitle] = useState(initial?.title ?? 'Untitled project')
  const [vertical, setVertical] = useState(initial?.format.width !== 1920)
  const [fps, setFps] = useState(initial?.format.fps ?? 30)

  return <form onSubmit={e => {
    e.preventDefault()
    submit({ title, format: { width: vertical ? 1080 : 1920, height: vertical ? 1920 : 1080, fps } })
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
    <button className="primary" disabled={!title.trim()}>
      {initial ? 'Save changes' : 'Create project'}<ArrowRight />
    </button>
  </form>
}

export type Page = 'Research' | 'Topic' | 'Script' | 'Record' | 'Edit'

export function Projects({ settings, chooseRoot, create, open }: {
  settings: Settings; chooseRoot: () => void; create: (details: Details, page: Page) => void; open: (index?: number) => void
}) {
  const [page, setPage] = useState<Page>('Edit')
  return <main className="home">
    <section className="new">
      <h1><FolderPlus />New project</h1>
      <label className="row entry">Start with
        <select value={page} onChange={e => setPage(e.target.value as Page)}>
          <option value="Edit">Edit / import footage</option>
          <option value="Research">Research video</option>
          <option value="Topic">Topic / generate ideas</option>
          <option value="Script">My own script</option>
          <option value="Record">Record</option>
        </select>
      </label>
      <ProjectForm root={settings.root} chooseRoot={chooseRoot} submit={input => create(input, page)} />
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
