import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Power, RefreshCw, Square } from 'lucide-react'
import type { ChatMessage, ChatResult, ChatSession } from '../project'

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

export function Chat({ visible, send }: {
  visible: boolean
  send: (text: string, model: string, effort?: string) => Promise<ChatResult>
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
  const log = useRef<HTMLDivElement>(null)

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
  }, [visible, messages, stream, summary, stage, error])

  async function connect(fresh = false) {
    setStage('Connecting')
    setError('')
    setChanged(false)
    try {
      const next = await lab.connect(fresh)
      setSession(next)
      if (!next.models.includes(choice)) choose('')
      setMessages(next.messages)
    } catch (error) {
      setSession(undefined)
      setError(reason(error))
    } finally {
      setStage('')
    }
  }

  async function submit() {
    const text = input.trim()
    if (!session || stage || !text) return
    setInput('')
    setError('')
    setChanged(false)
    setStage('Waiting for Codex')
    setMessages(old => [...old, { role: 'user', text }])
    try {
      const result = await send(text, model, effort)
      if (result.text) setMessages(old => [...old, { role: 'codex', text: result.text }])
      setChanged(!!result.workspace)
    } catch (error) {
      setError(reason(error))
      setInput(text)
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
        <p>Use your ChatGPT login to edit this project. Codex can read the script, timeline and media metadata when you send a message.</p>
        <p>Manual editing works offline.</p>
        {!stage && <button className="primary" onClick={() => connect()}>Connect Codex</button>}
      </>}
      {session && messages.map(({ role, text }, index) =>
        <div key={index} className={role}><strong>{role === 'user' ? 'You' : 'Codex'}</strong><p>{text}</p></div>)}
      {stream && <div><strong>Codex</strong><p>{stream}</p></div>}
      {changed && <small>Project updated · Ctrl+Z to undo</small>}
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
        {!stage && <button className="primary" title="Send" disabled={!input.trim()} onClick={submit}><ArrowUp /></button>}
      </div>
    </>}
    {stage && <button onClick={lab.cancelChat}><Square />Cancel</button>}
  </section>
}
