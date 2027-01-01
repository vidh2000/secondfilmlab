import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ArrowUp, BookmarkPlus, Power, RefreshCw, Square, X } from 'lucide-react'
import type { ChatMessage, ChatResult, ChatSession, Passage, Preference } from '../project'
import type { Activity as EditLog } from './EditActivity'

const lab = window.lab

function reason(error: unknown) {
  return (error as Error).message.replace(/^Error invoking remote method .*?: (Error: )?/, '')
}

function Activity({ stage }: { stage: string }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return <small role="status">{stage}… {seconds}s</small>
}

export type Generate = (text: string, passage?: Passage) => void

export function Chat({ visible, send, ref, onModel, saveNote, activity }: {
  activity?: EditLog
  ref: Ref<Generate>
  saveNote: (text: string, done: () => void) => void
  onModel: (selection: { model: string; effort?: string }) => void
  visible: boolean
  send: (text: string, model: string, effort?: string, passage?: Passage) => Promise<ChatResult>
}) {
  const [session, setSession] = useState<ChatSession>()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [choice, choose] = useState('')
  const model = choice || session?.models[0] || ''
  const [preferred, setPreferred] = useState('high')
  const levels = session?.efforts[model] ?? []
  const effort = levels.includes(preferred) ? preferred : levels.includes('high') ? 'high' : levels[0]
  const [input, setInput] = useState('')
  const [stream, setStream] = useState('')
  const [summary, setSummary] = useState('')
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [preference, suggest] = useState<Preference>()
  const [saved, setSaved] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const [lastRun, setLastRun] = useState<Pick<EditLog, 'plan' | 'notes'>>()
  const { plan, notes } = activity ?? {}

  // The draft log belongs to this editor session, separate from the saved chat thread.
  useEffect(() => {
    if (notes) setLastRun({ plan, notes })
  }, [plan, notes])

  useEffect(() => onModel({ model, effort }), [model, effort, onModel])

  useEffect(() => {
    const unsubscribe = lab.onChat(event => {
      if ('stage' in event) setStage(event.stage)
      else if ('summary' in event) setSummary(event.summary)
      else {
        setStage('Responding')
        setStream(old => old + event.delta)
      }
    })
    return () => { unsubscribe(); lab.disconnect() }
  }, [])

  useEffect(() => {
    if (visible && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [visible, messages, stream, summary, stage, error, saved, !!preference])

  function savedTo(place: string) {
    setSaved(place)
    suggest(undefined)
  }

  async function remember() {
    if (!preference) return
    setError('')
    try {
      await lab.remember(preference)
      savedTo('Saved in STYLE.md · applies across projects')
    } catch (error) { setError(reason(error)) }
  }

  async function connect(fresh = false) {
    savedTo('')
    setStage('Connecting')
    setError('')
    setChanged(false)
    try {
      const next = await lab.connect(fresh)
      setSession(next)
      if (!next.models.includes(choice)) choose('')
      setMessages(next.messages)
      return next
    } catch (error) {
      setSession(undefined)
      setError(reason(error))
    } finally {
      setStage('')
    }
  }

  useImperativeHandle(ref, () => submit)

  async function submit(prompt?: string, passage?: Passage) {
    const text = prompt ?? input.trim()
    if (stage || !text) return
    const active = session ?? await connect()
    if (!active) return
    savedTo('')
    const selected = active.models.includes(model) ? model : active.models[0]
    const options = active.efforts[selected]
    if (!prompt) setInput('')
    setError('')
    setChanged(false)
    setStage('Waiting for Codex')
    setMessages(old => [...old, { role: 'user', text }])
    try {
      const result = await send(text, selected, effort ?? (options.includes('high') ? 'high' : options[0]), passage)
      if (result.text) setMessages(old => [...old, { role: 'codex', text: result.text }])
      setChanged(!!result.workspace)
      suggest(result.preference)
    } catch (error) {
      setError(reason(error))
      if (!prompt) setInput(text)
    } finally {
      setStream('')
      setSummary('')
      setStage('')
    }
  }

  return <section className="chat" hidden={!visible}>
    {session && <div className="row">
      <select aria-label="Codex model" value={model} disabled={!!stage} onChange={e => choose(e.target.value)}>
        {session.models.map(name => <option key={name}>{name}</option>)}
      </select>
      <button title="Refresh models and reconnect" disabled={!!stage} onClick={() => connect()}><RefreshCw /></button>
      <button title="Disconnect Codex" disabled={!!stage} onClick={() => {
        lab.disconnect()
        setSession(undefined)
        setError('')
        choose('')
      }}><Power /></button>
    </div>}
    {effort && <label className="row reasoning">
      Reasoning
      <input type="range" min={0} max={levels.length - 1} step={1} value={levels.indexOf(effort)}
        disabled={!!stage || levels.length === 1} aria-label="Reasoning effort" aria-valuetext={effort}
        onChange={e => setPreferred(levels[e.target.valueAsNumber])} />
      <output>{effort === 'xhigh' ? 'Extra high' : effort}</output>
    </label>}
    <div className="conversation" ref={log} aria-label="Project conversation">
      {!session && <>
        <h2>Codex</h2>
        <p>Use your ChatGPT login to write and edit. Codex can read your project, shared style guides and selected reference sheets.</p>
        <p>Manual editing works offline.</p>
        {!stage && <button className="primary" onClick={() => connect()}>Connect Codex</button>}
      </>}
      {session && messages.map(({ role, text }, index) =>
        <div key={index} className={role}>
          {role === 'user' && !stage && <button className="plain bookmark" title="Save as an editing preference"
            onClick={() => { setSaved(''); suggest({ text }) }}><BookmarkPlus /></button>}
          <strong>{role === 'user' ? 'You' : 'Codex'}</strong><p>{text}</p>
        </div>)}
      {session?.legacy && !error && <p>Choose New chat to enable reference inspection and preference suggestions.</p>}
      {visible && !!lastRun?.notes?.length && <details className="last-run">
        <summary>Latest draft activity</summary>
        {lastRun.plan && <><strong>Codex plan</strong><p>{lastRun.plan}</p></>}
        {lastRun.notes.map((note, i) => <p key={i}>{note}</p>)}
      </details>}
      {stream && <div><strong>Codex</strong><p>{stream}</p></div>}
      {changed && <small>Project updated · Ctrl+Z to undo</small>}
      {session && saved && <small>{saved}</small>}
      {session && preference && !stage && <div className="preference">
        <div className="row"><strong>Remember this preference?</strong>
          <button className="plain" title="Dismiss" onClick={() => suggest(undefined)}><X /></button></div>
        {preference.replaces && <p>Shared preference to replace — {preference.replaces}</p>}
        <textarea aria-label="Editing preference" rows={3} value={preference.text}
          onChange={e => suggest({ ...preference, text: e.target.value })} />
        <div className="row">
          <button disabled={!preference.text.trim()} onClick={() => saveNote(preference.text.trim(),
            () => savedTo('Saved in project notes · Ctrl+Z to undo'))}>This project</button>
          <button className="primary" disabled={!preference.text.trim()} onClick={remember}>
            {preference.replaces ? 'Replace in STYLE.md' : 'All projects'}</button>
        </div>
      </div>}
      {stage && <Activity stage={stage} />}
      {summary && <p className="summary">{summary}</p>}
      {error && <p className="chat-error" role="alert">{error}</p>}
      {error && !session && !stage && <button onClick={() => connect(true)}>Start a new chat</button>}
    </div>
    {session && <>
      <div className="row">
        <small title={'ChatGPT plan code reported by Codex: ' + session.plan}>ChatGPT connected</small>
        <button className="plain" disabled={!!stage} onClick={() => connect(true)}>New chat</button>
      </div>
      <div className="composer">
        <textarea aria-label="Message Codex" placeholder="Ask Codex to edit…" rows={2} value={input} disabled={!!stage}
          onChange={e => setInput(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }} />
        {!stage && <button className="primary" title="Send" disabled={!input.trim()} onClick={() => submit()}><ArrowUp /></button>}
      </div>
    </>}
    {stage && <button onClick={lab.cancelChat}><Square />Cancel</button>}
  </section>
}
