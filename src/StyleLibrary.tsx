import { useRef, useState } from 'react'
import { Palette, X } from 'lucide-react'
import { research, type Project, type ModelChoice, type Style, type StyleBook, type Workspace } from '../project'
import { presets } from '../timeline'
import './review.css'

type Props = ModelChoice & {
  project: Project
  load: (action: () => Promise<Workspace | undefined>) => void
}

export function StyleLibrary({ project, load, model, effort }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<StyleBook>()
  const [draft, setDraft] = useState(project.style ?? research)
  const [codex, setCodex] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [observations, setObservations] = useState('')
  const { width, height } = project.format
  const poster = project.assets.find(a => a.kind === 'video')
  const grades = { ...presets, ...data?.grades }
  function update(patch: Partial<Style>) {
    if (patch.references) setObservations('')
    setDraft(s => ({ ...s, ...patch }))
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    const off = window.lab.onStyleProgress(p => setStatus([p.stage, p.total ? p.index + '/' + p.total : '', p.name].join(' ')))
    try { await action() }
    catch (error) { setStatus((error as Error).message) }
    finally { off(); setBusy(false) }
  }

  function save(mode: 'project' | 'save' | 'default') {
    modal.current?.close()
    load(() => window.lab.saveStyle(draft, mode, observations))
  }

  function importFiles(folder: boolean) {
    return run(async () => {
      const result = await window.lab.importReferences(folder)
      if (!result) return
      const { book, ids, text } = result
      setData(book)
      update({ references: [...new Set([...draft.references, ...ids])],
        notes: draft.notes.includes(text) ? draft.notes : [draft.notes, text].filter(Boolean).join('\n\n') })
      setStatus('Loaded ' + ids.length + ' videos' + (text ? ' and style notes' : '') + '. Review before saving.')
    })
  }

  function numeric(key: 'size' | 'captionY' | 'overlayWidth', label: string, min: number, max = 100) {
    return <label>{label}<input type="number" min={min} max={max} value={draft[key]}
      onChange={e => update({ [key]: +e.target.value })} /></label>
  }

  return <>
    <button type="button" title="Style Library" onClick={() => {
      modal.current?.showModal()
      setObservations('')
      void run(async () => {
        const book = await window.lab.styles()
        setData(book)
        setDraft(project.style ?? book.styles.find(s => s.id === book.defaultId) ?? research)
      })
    }}><Palette />Style Library · {project.style?.name ?? 'Choose'}</button>
    <dialog ref={modal} className="auto styles" onCancel={e => { if (busy) e.preventDefault() }}>
      <div className="row"><h1><Palette />Style Library</h1>
        <button className="plain" disabled={busy} onClick={() => modal.current?.close()}><X /></button></div>
      {data && <fieldset disabled={busy}>
        <div className="row">
          <select aria-label="Load saved profile" value="" onChange={e => {
            setDraft(data.styles.find(s => s.id === e.target.value)!)
            setObservations('')
            setStatus('')
          }}>
            <option disabled value="">Load saved profile…</option>
            {data.styles.map(s => <option key={s.id} value={s.id}>{s.name}{s.id === data.defaultId && ' · default'}</option>)}
          </select>
          <button onClick={() => {
            setObservations('')
            setDraft({ ...research, id: crypto.randomUUID(), name: 'New style', visuals: '', pacing: '', writing: '', audio: '' })
          }}>New</button>
          <button onClick={() => update({ id: crypto.randomUUID(), name: draft.name + ' copy' })}>Duplicate</button>
        </div>
        <div className="style-grid">
          <div>
            <div className="row">
              <label>Profile name<input value={draft.name} onChange={e => update({ name: e.target.value })} /></label>
              <label>Format<select value={draft.mode} onChange={e => update({ mode: e.target.value as Style['mode'] })}>
                <option>Talking head</option><option>General video</option>
              </select></label>
            </div>
            <div className="row">
              <label>Font<input value={draft.font} onChange={e => update({ font: e.target.value })} /></label>
              {numeric('size', 'Caption px', 8, 400)}
              {numeric('captionY', 'Caption Y %', 0)}
              {numeric('overlayWidth', 'Max width %', 1)}
            </div>
            <label>Colour / Lighting<select value={Object.keys(grades).find(k =>
              JSON.stringify(grades[k]) === JSON.stringify(draft.grade)) ?? (draft.grade ? 'saved' : '')}
              onChange={e => update({ grade: grades[e.target.value] })}>
              <option value="">Automatic from footage</option>
              {draft.grade && <option value="saved" disabled>Project preset</option>}
              {Object.keys(grades).map(k => <option key={k}>{k}</option>)}
            </select></label>
            {([['visuals', 'Graphics, placement & density'], ['pacing', 'Pacing, transitions & zooms'],
              ['audio', 'Music, effects & mix'], ['writing', 'Script & structure'], ['notes', 'Your notes']] as const)
              .map(([key, label]) => <label key={key}>{label}<textarea value={draft[key]}
                onChange={e => update({ [key]: e.target.value })} /></label>)}
            {observations && <label>Reference observations<textarea value={observations}
              onChange={e => setObservations(e.target.value)} /></label>}
          </div>
          <div>
            <div className="style-preview" style={{ aspectRatio: width / height, width: 240 * width / height }}>
              {poster && <img src={'lab://poster/' + poster.id} />}
              <span style={{ width: draft.overlayWidth + '%' }}>Graphic width</span>
              <b style={{ top: draft.captionY + '%', fontFamily: draft.font, fontSize: draft.size * 100 / width + 'cqw' }}>Sample caption</b>
            </div>
            <h2>Inspiration</h2>
            <p>Codex reads STYLE.md and reference_analysis.md on each edit. Load folder adds videos from Inspiration and references, plus any other text notes.</p>
            <div className="row">
              <button onClick={() => run(window.lab.inspiration)}>Open folder</button>
              <button onClick={() => importFiles(true)}>Load folder</button>
              <button onClick={() => importFiles(false)}>Add files…</button>
            </div>
            {data.references.map(r => <div key={r.id}>
              <div className="row">
                <label className="ref"><input type="checkbox" checked={draft.references.includes(r.id)}
                  onChange={e => update({ references: e.target.checked ? [...draft.references, r.id] : draft.references.filter(id => id !== r.id) })} />
                  <img src={'lab://reference/' + r.id} />{r.name} · {r.duration.toFixed(1)}s</label>
                <button title="Unlink from library" onClick={() => run(async () => {
                  setData(await window.lab.removeReference(r.id))
                  update({ references: draft.references.filter(id => id !== r.id) })
                })}><X /></button>
              </div>
              {r.measurements && <details><summary>Measurements &amp; frames</summary>
                <p>{r.measurements}</p>
                <button onClick={() => run(() => window.lab.showEvidence('reference', r.id))}>Open sheets</button>
              </details>}
            </div>)}
            <label><input type="checkbox" checked={codex} onChange={e => setCodex(e.target.checked)} />Send samples and measurements to Codex</label>
            <button disabled={!data.references.some(r => draft.references.includes(r.id))} onClick={() => run(async () => {
              const result = await window.lab.analyseStyle(draft, { model, effort, codex })
              setDraft(result.profile)
              setObservations(result.observations ?? '')
              setData(result.book)
              setStatus(result.status)
            })}>Analyse selected references</button>
            <p>Cut times and audio levels are measured locally. Style suggestions are estimates you can edit.</p>
          </div>
        </div>
      </fieldset>}
      <div className="style-actions">
        {status && <p role="status">{status}</p>}
        {observations && <p>Making this the default will replace reference_analysis.md with the observations above.</p>}
        {busy ? <button onClick={() => window.lab.cancel()}>Cancel</button> :
          <fieldset className="row" disabled={!data || !draft.name.trim() || !draft.font.trim() || draft.size < 8 || draft.size > 400 ||
            draft.overlayWidth < 1 || draft.overlayWidth > 100 || draft.captionY < 0 || draft.captionY > 100}>
            <button className="primary" onClick={() => save('project')}>Use in this project only</button>
            <button onClick={() => save('save')}>Save profile &amp; apply</button>
            <button onClick={() => save('default')}>Save, apply &amp; make default</button>
          </fieldset>}
      </div>
    </dialog>
  </>
}
