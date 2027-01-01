import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { FlipHorizontal2, Maximize, Pause, Play, RotateCcw, PanelsTopLeft } from 'lucide-react'

export function Prompter({ text, ref }: { text: string; ref: Ref<() => void> }) {
  const [popup, setPopup] = useState<Window>()
  const [size, setSize] = useState(44)
  const [width, setWidth] = useState(75)
  const [spacing, setSpacing] = useState(1.45)
  const [speed, setSpeed] = useState(48)
  const [mirror, setMirror] = useState(false)
  const [countdown, setCountdown] = useState(3)
  const [remaining, setRemaining] = useState(0)
  const [running, setRunning] = useState(false)
  const [position, setPosition] = useState(0)
  const lines = useRef<HTMLDivElement>(null)
  const progress = useRef(0)
  const delay = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  function seek(value: number) {
    progress.current = value
    setPosition(value)
  }

  function reset() {
    setRunning(false)
    setRemaining(0)
    delay.current = 0
    seek(0)
  }

  function play() {
    if (!text) return
    if (!running && (progress.current >= 1 || progress.current === 0)) {
      seek(0)
      if (!delay.current) delay.current = countdown * 1000
    }
    setRunning(!running)
  }

  useImperativeHandle(ref, () => () => {
    reset()
    if (text) {
      delay.current = countdown * 1000
      setRunning(true)
    }
  })
  useEffect(reset, [text])

  // Integrate elapsed time, preserving the reading position through speed and window changes.
  useEffect(() => {
    if (!running) return
    const display = popup ?? window
    let previous = display.performance.now()
    let frame = 0
    function tick(now: number) {
      let elapsed = Math.max(0, now - previous)
      previous = now
      const waiting = Math.min(elapsed, delay.current)
      delay.current -= waiting
      elapsed -= waiting
      setRemaining(Math.ceil(delay.current / 1000))
      const length = lines.current?.offsetHeight
      if (length && elapsed > 0) seek(Math.min(1, progress.current + speed * elapsed / 1000 / length))
      if (progress.current >= 1) setRunning(false)
      else frame = display.requestAnimationFrame(tick)
    }
    frame = display.requestAnimationFrame(tick)
    return () => display.cancelAnimationFrame(frame)
  }, [running, speed, popup])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).closest?.('input, textarea, select')) return
      if (e.code === 'Space') play()
      else if (e.key.toLowerCase() === 'r') reset()
      else if (e.key === 'ArrowUp') setSpeed(s => Math.min(180, s + 4))
      else if (e.key === 'ArrowDown') setSpeed(s => Math.max(4, s - 4))
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    popup?.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      popup?.removeEventListener('keydown', key)
    }
  }, [popup, running, text, countdown])

  useEffect(() => () => popup?.close(), [popup])

  function float() {
    const child = window.open('about:blank', 'prompter', 'width=820,height=460')
    if (!child) return
    child.document.title = 'secondfilmlab · Teleprompter'
    document.querySelectorAll('link[rel=stylesheet],style').forEach(node => {
      child.document.head.appendChild(node.cloneNode(true))
    })
    child.addEventListener('pagehide', () => setPopup(undefined), { once: true })
    setPopup(child)
  }

  const reader = <div className="reader" ref={panel}>
    <div className="glass">
      <div ref={lines} style={{ width: width + '%', fontSize: size, lineHeight: spacing,
        transform: 'translate(-50%, ' + (-100 * position) + '%) scaleX(' + (mirror ? -1 : 1) + ')' }}>{text}</div>
      {remaining > 0 && <strong>{remaining}</strong>}
    </div>
    <div className="row playback">
      <button title="Play / pause (Space)" onClick={play}>{running ? <Pause /> : <Play />}</button>
      <button title="Reset (R)" onClick={reset}><RotateCcw /></button>
      <input type="range" aria-label="Script position" min={0} max={1} step={0.001} value={position}
        onChange={e => { delay.current = 0; setRemaining(0); seek(+e.target.value) }} />
      <small>{Math.round(position * 100)}%</small>
      <button title="Mirror text" aria-pressed={mirror} onClick={() => setMirror(!mirror)}><FlipHorizontal2 /></button>
      <button title={popup ? 'Dock' : 'Float on top'} onClick={() => popup ? setPopup(undefined) : float()}><PanelsTopLeft /></button>
      <button title="Full screen" onClick={() => {
        const node = panel.current!
        if (node.ownerDocument.fullscreenElement) void node.ownerDocument.exitFullscreen()
        else void node.requestFullscreen()
      }}><Maximize /></button>
    </div>
  </div>

  function slider(label: string, value: number, change: (n: number) => void, min: number, max: number, step = 1) {
    return <label>{label} · {value}
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => change(+e.target.value)} />
    </label>
  }

  return <>
    {popup ? <>
      <div className="empty"><button onClick={() => setPopup(undefined)}>Dock teleprompter</button></div>
      {createPortal(reader, popup.document.body)}
    </> : reader}
    <div className="prompt-settings">
      {slider('Text size', size, setSize, 20, 100)}
      {slider('Width %', width, setWidth, 30, 98)}
      {slider('Line height', spacing, setSpacing, 1, 2, 0.05)}
      {slider('Pixels/sec', speed, setSpeed, 4, 180)}
      {slider('Countdown', countdown, setCountdown, 0, 10)}
    </div>
    <small>Space to play or pause · R to reset · ↑ ↓ to change speed</small>
  </>
}
