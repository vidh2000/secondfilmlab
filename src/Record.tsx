import { useEffect, useRef, useState } from 'react'
import { Camera, Circle, Import, Square } from 'lucide-react'
import type { Project, Workspace } from '../project'
import type { Page } from './ProjectForm'
import { Prompter } from './Prompter'

const lab = window.lab
type Props = {
  project: Project
  setPage: (page: Page) => void
  importMedia: () => void
  setRecording: (value: boolean) => void
  onTake: (next: Workspace) => void
}

export function RecordPage({ project, setPage, importMedia, setRecording, onTake }: Props) {
  const approved = project.writing?.approved
  const [version, setVersion] = useState(approved ? 'Approved' : project.script ? 'Draft' : 'None')
  const text = version === 'Approved' ? approved : version === 'Draft' ? project.script : ''
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [camera, setCamera] = useState('')
  const [mic, setMic] = useState('')
  const [stream, setStream] = useState<MediaStream>()
  const [live, setLive] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [seconds, setSeconds] = useState(0)
  const preview = useRef<HTMLVideoElement>(null)
  const recorder = useRef<MediaRecorder>(null)
  const play = useRef<() => void>(null)
  const request = useRef(0)
  const locked = !!status && status !== 'Opening camera'

  async function list() {
    const inputs = await navigator.mediaDevices.enumerateDevices()
    setDevices(inputs.filter(d => d.deviceId))
  }

  useEffect(() => {
    void list().catch(() => setError('No camera access. Check Windows camera and microphone permissions.'))
    return () => { request.current++ }
  }, [])

  useEffect(() => {
    setLive(false)
    if (!stream) return
    preview.current!.srcObject = stream
    const ended = () => {
      setError('A capture device disconnected. Check the inputs or import phone footage.')
      stop()
      setStream(undefined)
    }
    stream.getTracks().forEach(t => t.addEventListener('ended', ended))
    return () => stream.getTracks().forEach(t => { t.removeEventListener('ended', ended); t.stop() })
  }, [stream])

  useEffect(() => lab.onStopTake(stop), [])
  useEffect(() => {
    if (status !== 'Recording') return
    const start = performance.now()
    setSeconds(0)
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 500)
    return () => clearInterval(timer)
  }, [status])

  async function enable() {
    const token = ++request.current
    setError('')
    setStatus('Opening camera')
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: camera ? { exact: camera } : undefined, width: { ideal: 1280 }, height: { ideal: 720 },
          frameRate: { ideal: project.format.fps } },
        audio: mic === 'off' ? false : mic ? { deviceId: { exact: mic } } : true,
      })
      if (token !== request.current) {
        media.getTracks().forEach(t => t.stop())
        return
      }
      setStream(media)
      await list()
    } catch (e) {
      const reason = (e as Error).name
      setError(reason === 'NotAllowedError' ? 'Access denied. Check Windows camera and microphone privacy settings.'
        : reason === 'NotFoundError' ? 'Camera or microphone unavailable. Try video only or import a phone recording.'
        : (e as Error).message)
    } finally {
      setStatus('')
    }
  }

  function stop() {
    if (recorder.current?.state === 'recording') {
      setStatus('Saving take')
      recorder.current.stop()
    }
  }

  async function start() {
    if (!stream || status) return
    setError('')
    setSaved('')
    setRecording(true)
    setStatus('Starting')
    let opened = false
    try {
      const codecs = stream.getAudioTracks().length ? 'vp8,opus' : 'vp8'
      const capture = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=' + codecs, videoBitsPerSecond: 5_000_000 })
      recorder.current = capture
      await lab.startTake()
      opened = true
      // Keep only pending chunks in memory and write them in capture order.
      let writes = Promise.resolve()
      capture.ondataavailable = event => {
        if (!event.data.size) return
        writes = writes.then(async () => lab.writeTake(await event.data.arrayBuffer())).catch(error => {
          setError(error.message)
          stop()
        })
      }
      capture.onerror = () => setError('Recording interrupted. Check the saved take.')
      capture.onstop = async () => {
        setStatus('Saving take')
        try {
          await writes
          const next = await lab.finishTake()
          onTake(next)
          setSaved(next.project.assets.at(-1)!.name)
        } catch (error) {
          setError((error as Error).message)
        } finally {
          setStatus('')
          setRecording(false)
        }
      }
      capture.start(500)
      setStatus('Recording')
      play.current?.()
    } catch (error) {
      if (opened) await lab.finishTake().catch(() => {})
      setStatus('')
      setRecording(false)
      setError((error as Error).message)
    }
  }

  function input(kind: 'videoinput' | 'audioinput', label: string, value: string, change: (id: string) => void) {
    return <label>{label}
      <select value={value} disabled={!!status} onChange={e => { setStream(undefined); change(e.target.value) }}>
        <option value="">Default {label.toLowerCase()}</option>
        {devices.filter(d => d.kind === kind).map((d, i) =>
          <option key={d.deviceId} value={d.deviceId}>{d.label || label + ' ' + (i + 1)}</option>)}
        {kind === 'audioinput' && <option value="off">Video only</option>}
      </select>
    </label>
  }

  return <section className="studio">
    <div className="prompt">
      <div className="row">
        <h2>Teleprompter</h2>
        <select aria-label="Script version" value={version} disabled={locked} onChange={e => setVersion(e.target.value)}>
          {approved && <option>Approved</option>}
          {project.script && <option value="Draft">Draft · rehearsal</option>}
          <option value="None">No script</option>
        </select>
        <button disabled={locked} onClick={() => setPage('Script')}>{version === 'Draft' ? 'Review & approve' : 'Write'}</button>
      </div>
      {text ? <Prompter text={text} ref={play} /> : <div className="empty">
        <h2>Record without a script</h2>
        <p>Use your phone or preview a camera here.</p>
      </div>}
    </div>
    <div className="capture">
      <h2>Phone footage</h2>
      <button className="primary" disabled={locked} onClick={importMedia}><Import />Import recording</button>
      <h2>Webcam</h2>
      <div className="viewfinder">
        <video ref={preview} autoPlay playsInline muted hidden={!stream} onPlaying={() => setLive(true)} />
        {!stream && <Camera />}
      </div>
      {input('videoinput', 'Camera', camera, setCamera)}
      {input('audioinput', 'Microphone', mic, setMic)}
      {!stream ? <button onClick={enable} disabled={!!status}>{status || 'Preview camera'}</button> :
        <div className="row">
          <button disabled={!!status} onClick={() => setStream(undefined)}>Camera off</button>
          {status === 'Recording' ? <button className="stop" onClick={stop}><Square />Stop · {seconds}s</button>
            : <button onClick={start} disabled={!live || !!status || version === 'Draft'}><Circle />{status || 'Start recording'}</button>}
        </div>}
      {version === 'Draft' && <small>Approve the script in Write or select No script.</small>}
      {saved && <button onClick={() => setPage('Edit')}>Edit saved take</button>}
      {error && <p role="alert">{error}</p>}
    </div>
  </section>
}
