import { useEffect, useRef, useState } from 'react'
import type { Progress } from '../project'

export type Activity = Progress & { notes?: string[] }

// Rendering and transcription send frequent counters. Only keep meaningful updates in the log.
export function advance(previous: Activity | undefined, event: Progress): Activity {
  const steps = event.steps ?? previous?.steps
  if (!steps) return event
  const current = event.steps ? undefined : previous
  const notes = current?.notes ?? []
  return {
    ...event, steps, step: event.step ?? current?.step ?? steps[0], plan: event.plan ?? current?.plan,
    draft: event.draft ?? current?.draft,
    notes: event.note ? [...notes, event.note] : notes,
  }
}

export function EditActivity({ activity }: { activity: Activity }) {
  const { steps = [], step, stage, index, total, name, plan, notes } = activity
  const position = steps.findIndex(s => s === step)
  const [seconds, setSeconds] = useState(0)
  const [cancelling, setCancelling] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)

  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [notes, plan])

  return <section className="chat edit-activity" aria-label="Edit progress">
    <div className="row">
      <strong>Step {position + 1} of {steps.length} · {step}</strong>
      <span className="spacer" />
      <small>{Math.floor(seconds / 60)}m {seconds % 60}s</small>
      {step !== 'Save' && <button disabled={cancelling} onClick={() => {
        setCancelling(true)
        window.lab.cancel()
      }}>{cancelling ? 'Cancelling…' : 'Cancel'}</button>}
    </div>
    <div role="status">
      {stage}{total > 0 && ` (${index}/${total})`}{name && ' · ' + name}
      {total > 0 && <progress aria-label={stage} value={index} max={total} />}
    </div>
    {position + 1 < steps.length && <small>Next · {steps.slice(position + 1).join(' → ')}</small>}
    {plan && <details open><summary>Codex plan</summary><p>{plan}</p></details>}
    <div className="conversation" role="log" ref={log} tabIndex={0} onScroll={e => {
      const node = e.currentTarget
      follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 24
    }}>
      {notes?.map((note, i) => <p key={i}>{note}</p>)}
    </div>
  </section>
}
