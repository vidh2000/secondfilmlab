import { useRef, useState } from 'react'
import { ScanEye, X } from 'lucide-react'
import type { Finding, ModelChoice, Project, Workspace } from '../project'
import { lengthFrames } from '../timeline'
import { timecode } from './Timeline'

type Props = ModelChoice & {
  project: Project
  pause: () => void
  load: (action: () => Promise<Workspace | undefined>) => void
  show: () => void
}

export function ReviewButton({ project, pause, load, show, model, effort }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [codex, setCodex] = useState(true)
  const [brief, setBrief] = useState('')
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(0)
  const fps = project.format.fps
  const length = lengthFrames(project.tracks)
  return <>
    <button disabled={!length} onClick={() => {
      pause()
      setFrom(0)
      setTo(length)
      dialog.current?.showModal()
    }}><ScanEye />Review &amp; Improve</button>
    <dialog className="auto" ref={dialog}>
      <div className="row"><h1>Review &amp; Improve</h1>
        <button className="plain" onClick={() => dialog.current?.close()}><X /></button></div>
      <input placeholder="Optional direction for Codex…" value={brief} onChange={e => setBrief(e.target.value)} />
      <div className="row">
        <label>From (seconds)<input type="number" min="0" step=".1" value={+(from / fps).toFixed(3)}
          onChange={e => setFrom(Math.round(+e.target.value * fps))} /></label>
        <label>To (seconds)<input type="number" step=".1" value={+(to / fps).toFixed(3)}
          onChange={e => setTo(Math.round(+e.target.value * fps))} /></label>
      </div>
      <label><input type="checkbox" checked={codex} onChange={e => setCodex(e.target.checked)} />Send rendered samples and project context to Codex for corrections</label>
      <p>Checks the full draft. Corrections only affect unlocked clips entirely inside this range. Undo restores the previous edit.</p>
      <button className="primary" disabled={from < 0 || from >= to || to > length} onClick={() => {
        dialog.current?.close()
        load(async () => {
          const next = await window.lab.review({ from, to, model, effort, brief, codex })
          if (next) show()
          return next
        })
      }}>{codex ? 'Review & improve' : 'Run local checks'}</button>
    </dialog>
  </>
}

export function ReviewPanel({ project, seek }: { project: Project; seek: (frame: number) => void }) {
  const { passes, stale } = project.review!
  const [error, setError] = useState('')
  function findings(label: string, list: Finding[]) {
    return list.map((f, i) => <button key={label+i} className="finding" title={f.clipId} onClick={() => seek(f.frame)}>
      <b>{timecode(f.frame, project.format.fps)} · {label}</b>{f.reason}
    </button>)
  }
  return <div className="analysis">
    {stale && <p>Project changed since review. Run again for updated results.</p>}
    {error && <p>{error}</p>}
    {passes.map((p, i) => <details key={p.id} open={i === passes.length - 1}>
      <summary>Pass {i+1} · {p.changes.length} changes</summary>
      <p>{p.status}</p>
      {findings('Changed', p.changes)}
      {findings('Review', p.issues.filter(f => !p.changes.some(c => c.clipId === f.clipId && c.reason === f.reason)))}
      {!p.issues.length && !p.checks.length && !!p.sheets && <p>No issues flagged by the completed checks.</p>}
      {findings('Local check', p.checks)}
      {!!p.sheets && <>
        <p>{p.audio}</p>
        <button className="proof" onClick={() => window.lab.showEvidence('review', p.id).catch(e => setError(e.message))}>
          <img src={'lab://review/' + p.id + '/0'} />Open {p.frames.length} sampled frames
        </button>
      </>}
    </details>)}
  </div>
}
