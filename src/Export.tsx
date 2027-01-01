import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Thumbnail } from '@remotion/player'
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { exportFormat, type ExportOptions, type ModelChoice, type Project } from '../project'
import { lengthFrames } from '../timeline'
import { Film } from '../video/Film'
import { speechTimes } from '../video/audio'
import { timecode } from './Timeline'
import './export.css'

export type ExportContext = () => ModelChoice & { frame: number }

type Props = {
  project: Project
  context: ExportContext
  submit: (options: ExportOptions) => void
  ref: Ref<HTMLButtonElement>
}

function suggestion(project: Project) {
  const captions = project.tracks.filter(t => !t.hidden).flatMap(t => t.clips)
    .filter(c => c.captionOf && c.title).sort((a, b) => a.start - b.start)
    .map(c => c.title!.text).join(' ')
  const source = captions || project.writing?.approved || project.script || project.title
  return source.trim().split(/\n\s*\n/)[0].split(/(?<=[.!?])\s+/).slice(0, 2).join(' ')
}

export function Export({ project, context, submit, ref }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [visible, show] = useState(false)
  const [vertical, setVertical] = useState(project.format.width === 1080)
  const [frame, seek] = useState(0)
  const [cover, setCover] = useState(false)
  const [include, setInclude] = useState(false)
  const [post, setPost] = useState<string>()
  const [writing, setWriting] = useState(false)
  const [notice, setNotice] = useState('')
  const { fps } = project.format
  const length = lengthFrames(project.tracks)
  const format = useMemo(() => exportFormat(vertical, fps), [vertical, fps])
  const props = useMemo(() => ({
    tracks: project.tracks, assets: project.assets, format, base: 'lab://media/',
    speech: speechTimes(project.auto?.analyses),
  }), [project, format])
  const text = post ?? (visible && include ? suggestion(project) : '')
  useEffect(() => setVertical(project.format.width === 1080), [project.format.width])

  async function draft() {
    setNotice('')
    setWriting(true)
    try { setPost(await window.lab.suggestPost(context())) }
    catch (error) { setNotice((error as Error).message) }
    finally { setWriting(false) }
  }

  return <>
    <button ref={ref} className="primary" title="Ctrl+E" disabled={!length} onClick={() => {
      const cursor = context()
      seek(Math.max(0, Math.min(length - 1, cover ? frame : cursor.frame)))
      setNotice('')
      show(true)
      dialog.current?.showModal()
    }}><Download />Export MP4</button>
    <dialog className="delivery" ref={dialog} onClose={() => show(false)}
      onCancel={e => { if (writing) { e.preventDefault(); window.lab.cancel() } }}>
      {visible && <>
        <div className="row"><h1>Export video</h1>
          <button className="plain" disabled={writing} onClick={() => dialog.current?.close()} title="Close"><X /></button>
        </div>
        <div className="delivery-grid">
          <div>
            <Thumbnail component={Film} inputProps={props} compositionWidth={format.width} compositionHeight={format.height}
              fps={fps} frameToDisplay={frame} durationInFrames={length}
              style={{ background: '#090a0b', width: '100%', height: 325 }} />
            <div className="row">
              <button className="plain" title="Previous frame" disabled={!frame} onClick={() => seek(frame-1)}><ChevronLeft /></button>
              <input aria-label="Cover frame" type="range" min="0" max={length-1} value={frame} onChange={e => seek(+e.target.value)} />
              <button className="plain" title="Next frame" disabled={frame === length-1} onClick={() => seek(frame+1)}><ChevronRight /></button>
            </div>
            <div className="row"><label><input type="checkbox" checked={cover} onChange={e => setCover(e.target.checked)} />Save frame as JPEG</label>
              <output>{timecode(frame, fps)}</output></div>
          </div>
          <div>
            <label>Preset<select value={vertical ? 'reel' : 'wide'} onChange={e => setVertical(e.target.value === 'reel')}>
              <option value="reel">Instagram Reels · 9:16</option>
              <option value="wide">Landscape · 16:9</option>
            </select></label>
            <small>{format.width} × {format.height} · {fps} fps · H.264 / AAC</small>
            {format.width !== project.format.width && <p>Check the new framing in the preview. Your project canvas stays unchanged.</p>}
            <label><input type="checkbox" checked={include} disabled={writing}
              onChange={e => setInclude(e.target.checked)} />Instagram description</label>
            {include && <>
              <textarea aria-label="Instagram description" value={text} disabled={writing} rows={5}
                onChange={e => { setPost(e.target.value); setNotice('') }} />
              <div className="row">
                {writing ? <button onClick={() => window.lab.cancel()}>Cancel draft</button> :
                  <button onClick={draft} title="Use project context and your signed-in Codex account">Draft with Codex</button>}
                <button disabled={!text.trim() || writing} onClick={() => window.lab.copyText(text)
                  .then(() => setNotice('Copied')).catch(e => setNotice(e.message))}>Copy</button>
              </div>
              <p role="status">{writing ? 'Writing with Codex…' : notice}</p>
            </>}
            <span className="spacer" />
            {(cover || include) && <p>Extras save beside the MP4. Nothing is posted.</p>}
            <button className="primary" disabled={writing} onClick={() => {
              dialog.current?.close()
              submit({ vertical, cover: cover ? frame : undefined, description: include ? text : undefined })
            }}><Download />Choose location &amp; export</button>
          </div>
        </div>
      </>}
    </dialog>
  </>
}
