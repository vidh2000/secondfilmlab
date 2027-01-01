import { useEffect, useState } from 'react'
import { ArrowRight, Check, FilePlus2, Plus, Trash2, WandSparkles } from 'lucide-react'
import type { Passage, Project, Writing } from '../project'
import type { Generate } from './Chat'
import type { Page } from './ProjectForm'

const views = ['Script', 'Outline', 'Storyboard', 'Approved'] as const

// Save an idle edit as one history entry. Blur flushes it before a generation or navigation.
function Field({ value = '', placeholder, save, select, focus }: {
  value?: string; placeholder: string; save: (value: string) => void
  select?: (passage?: Passage) => void; focus?: boolean
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  useEffect(() => {
    if (text === value) return
    const timer = setTimeout(() => save(text), 900)
    return () => clearTimeout(timer)
  }, [text, value, save])
  function rememberSelection(input: HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end } = input
    select?.(start === end ? undefined : { start, text: text.slice(start, end) })
  }
  return <textarea value={text} aria-label={placeholder} placeholder={placeholder} autoFocus={focus}
    onChange={e => { setText(e.target.value); select?.() }}
    onSelect={e => rememberSelection(e.currentTarget)}
    onBlur={e => {
      rememberSelection(e.currentTarget)
      if (text !== value) save(text)
    }} />
}

type Props = {
  project: Project
  start: Page
  attach: (url?: string) => void
  record: () => void
  edit: (script?: string, writing?: Writing) => void
  generate: Generate
}

export function Write({ project, start, attach, record, edit, generate }: Props) {
  const { script = '', writing: w = {} } = project
  const [research, setResearch] = useState(start === 'Research')
  const [url, setUrl] = useState('')
  const [sourceId, setSourceId] = useState('')
  const sources = w.sources ?? []
  const source = sources.find(s => s.id === sourceId) ?? sources.at(-1)
  const [content, setContent] = useState('')
  const [view, setView] = useState<typeof views[number]>('Script')
  const [passage, setPassage] = useState<Passage>()
  const [direction, setDirection] = useState('')
  const [wpm, setWpm] = useState(150)
  const approved = !!script.trim() && w.approved === script
  const words = ((view === 'Approved' ? w.approved : script) ?? '').match(/\S+/g)?.length ?? 0
  const seconds = Math.round(60 * words / wpm)
  const update = (patch: Writing) => edit(undefined, { ...w, ...patch })
  const selected = view === 'Script' && passage && script.slice(passage.start, passage.start + passage.text.length) === passage.text
  useEffect(() => {
    if (!source || !research) return
    let current = true
    setContent('')
    window.lab.source(source.id).then(text => { if (current) setContent(text) },
      error => { if (current) setContent(error.message) })
    return () => { current = false }
  }, [source?.id, research])
  useEffect(() => { setUrl(''); setSourceId('') }, [sources.length])

  function revise() {
    const target = selected ? 'only the selected passage. Supply only the replacement in script' : 'the ' + view.toLowerCase()
    generate('Revise ' + target + '. Leave everything else unchanged. ' + direction, selected ? passage : undefined)
    setPassage(undefined)
  }

  return <>
    <section className="brief">
      <div className="switch">
        <button aria-pressed={research} onClick={() => setResearch(true)}>Research</button>
        <button aria-pressed={!research} onClick={() => setResearch(false)}>Topic & ideas</button>
      </div>
      {research ? <>
        <h2>Sources</h2>
        <div className="row">
          <input placeholder="Paper URL, arXiv or DOI" value={url} onChange={e => setUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && url.trim()) attach(url.trim()) }} />
          <button title="Read link" disabled={!url.trim()} onClick={() => attach(url.trim())}><Plus /></button>
        </div>
        <button onClick={() => attach()}><FilePlus2 />Attach PDFs</button>
        {source && <>
          <div className="row">
            <select aria-label="Source" value={source.id} onChange={e => setSourceId(e.target.value)}>
              {sources.map((s, i) => <option value={s.id} key={s.id}>{i + 1}. {s.title}</option>)}
            </select>
            <button title="Remove from project list" onClick={() => update({ sources: sources.filter(s => s !== source) })}><Trash2 /></button>
          </div>
          <details>
            <summary>Read text · {source.pages ? source.pages + ' pages' : source.characters + ' characters'}</summary>
            {source.url && <p>{source.url}</p>}
            <pre>{content || 'Loading…'}</pre>
          </details>
          <label><input type="checkbox" checked={!!source.permitted} onChange={e =>
            update({ sources: sources.map(s => s === source ? { ...s, permitted: e.target.checked } : s) })} />
            I have permission to reuse visuals from this source</label>
          <Field key={source.id} value={source.notes} placeholder="Notes on this source"
            save={notes => update({ sources: sources.map(s => s === source ? { ...s, notes } : s) })} />
        </>}
        <h2>Summary & notes</h2>
        <Field value={w.notes} placeholder="Paste a research summary or supporting notes" save={notes => update({ notes })} />
        <button onClick={() => generate('Read my sources and notes. Summarise the evidence and limitations in chat with page or URL citations. Suggest a hook and save the strongest angle in angle.')} disabled={!sources.length && !w.notes}>
          Summarise with Codex
        </button>
      </> : <>
        <h2>Brief</h2>
        <Field value={w.brief} placeholder="Topic, themes or a rough idea" save={brief => update({ brief })} />
        <Field value={w.audience} placeholder="Who is watching?" save={audience => update({ audience })} />
        <button onClick={() => generate('Read my brief, audience and any sources. Save three ideas with distinct hooks and angles using edit_project ideas. If no brief, use AI research, engineering, productivity or building second_. Cite any current factual claims using the supplied sources. Leave my draft untouched.')}>
          <WandSparkles />Generate ideas
        </button>
        {w.ideas?.map(({ hook, angle }, i) => <button className="idea" key={i}
          aria-pressed={w.angle === hook + '\n' + angle} onClick={() => update({ angle: hook + '\n' + angle })}>
          <strong>{hook}</strong>{angle}
        </button>)}
      </>}
      <h2>Hook & angle</h2>
      <Field value={w.angle} placeholder="Choose an idea or describe your angle" save={angle => update({ angle })} />
      <button className="primary" onClick={() => {
        setView('Script')
        generate('Read my brief, audience, sources and notes. Use the chosen angle or find the best story. Save angle, outline, hook-first spoken script and a beat-by-beat visual storyboard via edit_project. Follow any requested duration at ' + wpm + ' words per minute. Otherwise let the story determine length. Cite supporting pages or URLs in the storyboard. ' + direction)
      }}><WandSparkles />Generate script & plan</button>
    </section>
    <section className="draft">
      <div className="switch">{views.map(name => <button key={name} aria-pressed={view === name}
        onClick={() => { setView(name); setPassage(undefined) }}>{name}</button>)}</div>
      <div className="row">
        <small>{words} words · ~{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</small>
        <label className="row"><input type="range" min={80} max={240} step={5} value={wpm}
          onChange={e => setWpm(+e.target.value)} />{wpm} wpm</label>
      </div>
      {view === 'Approved' ? <textarea readOnly value={w.approved ?? ''} placeholder="Approve the draft to keep a recording copy." />
        : view === 'Script' ? <Field key={view} value={script} placeholder="Write or paste your spoken script…" focus={start === 'Script'}
          save={text => edit(text)} select={setPassage} />
        : view === 'Outline' ? <Field key={view} value={w.outline} placeholder="Hook, evidence, takeaway…" save={outline => update({ outline })} />
        : <Field key={view} value={w.storyboard} placeholder="Visuals, timing and source references…" save={storyboard => update({ storyboard })} />}
      {view !== 'Approved' ? <>
        <div className="row">
          <input placeholder="Tone, target length or revision…" value={direction} onChange={e => setDirection(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && direction.trim()) revise() }} />
          <button onClick={revise} disabled={!direction.trim()}>{selected ? 'Rewrite selection' : 'Revise ' + view.toLowerCase()}</button>
        </div>
        <div className="row">
          <button disabled={!script.trim() || approved} onClick={() => update({ approved: script })}>
            <Check />{approved ? 'Approved' : 'Approve script'}
          </button>
          <button className="primary" onClick={record}>Record<ArrowRight /></button>
        </div>
      </> : <div className="row">
        <button disabled={!w.approved || approved} onClick={() => { edit(w.approved); setView('Script') }}>Restore draft</button>
        <button className="primary" onClick={record}>Record<ArrowRight /></button>
      </div>}
    </section>
  </>
}
