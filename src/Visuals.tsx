import { useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import type { Asset, Candidate, Clip, Credit, Crop, Project, VisualQuery, Workspace } from '../project'
import { end, newClip } from '../timeline'
import './visuals.css'

const modes = {
  image: 'Photos', video: 'Silent video', page: 'PDF figures', url: 'Webpage or media URL',
  graphic: 'Graphics', generate: 'Generate',
}
const designs = ['Headline', 'Callout', 'Flow diagram', 'Comparison', 'Counter', 'Arrow', 'Highlight', 'Frame', 'Montage']

function design(name: string, frame: number, fps: number, pictures: Asset[]) {
  const clips: Clip[] = []
  function part(shape: Clip['shape'], text: string, x: number, y: number, width: number, height: number, value?: number) {
    const start = frame + Math.round(clips.length * fps * 0.28)
    const clip = newClip(undefined, fps, start, false)
    clip.title = { ...clip.title!, text, size: width < 45 ? 44 : 58 }
    Object.assign(clip, { shape, x, y, scale: width, height, value, duration: frame + 3 * fps - start,
      animation: shape === 'arrow' ? 'reveal' : 'pop', accent: clips.length ? '#525093' : '#166454' })
    clips.push(clip)
  }
  switch (name) {
    case 'Flow diagram':
      part('card', 'Input', 26, 20, 35, 12)
      part('arrow', '', 50, 20, 12, 3)
      part('card', 'Output', 74, 20, 35, 12)
      break
    case 'Comparison':
      part('bar', 'A', 50, 14, 78, 7, 45)
      part('bar', 'B', 50, 23, 78, 7, 75)
      break
    case 'Montage':
      for (const picture of pictures) {
        const clip = newClip(picture, fps, clips.length ? end(clips.at(-1)!) : frame, true)
        clip.duration = Math.round(0.45 * fps)
        clips.push({ ...clip, scale: 80, height: 28, y: 19, animation: 'fade', enter: 3 })
      }
      break
    case 'Counter': part('counter', '%', 50, 18, 80, 12, 100); break
    case 'Arrow': part('arrow', '', 50, 18, 32, 6); break
    case 'Frame': part('outline', '', 50, 18, 60, 21); break
    case 'Highlight': part('highlight', 'Excerpt', 50, 18, 84, 16); break
    default: part(name === 'Callout' ? 'card' : 'text', name, 50, 18, 84, 16)
  }
  return clips
}

export function Attribution({ credit }: { credit: Credit }) {
  return <div className="attribution">
    <small>{[credit.source, credit.page && 'p. ' + credit.page, credit.author, credit.licence, credit.crop && 'Cropped'].filter(Boolean).join(' · ')}</small>
    {credit.url && <button className="plain" title={credit.url} onClick={() => window.lab.openLink(credit.url!)}>Original source ↗</button>}
    {credit.licenceUrl && <button className="plain" onClick={() => window.lab.openLink(credit.licenceUrl!)}>Licence ↗</button>}
  </div>
}

type Props = {
  project: Project
  model: string
  pause: () => number
  add: (clips: Clip[]) => void
  imported: (workspace: Workspace, asset: Asset, clip?: Clip) => void
  local: () => void
}

export function Visuals({ project, model, pause, add, imported, local }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const [kind, mode] = useState<keyof typeof modes>('image')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [frame, setFrame] = useState(0)
  const [hits, setHits] = useState<Candidate[]>([])
  const [item, pick] = useState<Candidate>()
  const [message, notify] = useState('')
  const [busy, setBusy] = useState('')
  const [play, setPlay] = useState(false)
  const [permission, permit] = useState(false)
  const [crop, setCrop] = useState<Crop>()
  const [pictures, setPictures] = useState<Asset[]>([])
  const [filter, setFilter] = useState('')
  const paper = kind === 'page'
  const external = paper || kind === 'url'
  const sources = project.writing?.sources?.filter(s => paper ? s.pages : s.url && !s.pages)
  const saved = item?.url && project.assets.some(a => a.credit?.url === item.url && a.credit?.page === item.page
    && JSON.stringify(a.credit?.crop) === JSON.stringify(crop))

  function select(next?: Candidate) {
    pick(next)
    setPlay(false)
    setCrop(undefined)
    permit(false)
    notify('')
  }

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    notify('')
    try { await action() }
    catch (e) { notify((e as Error).message.replace(/^Error invoking remote method .*?: (Error: )?/, '')) }
    finally { setBusy('') }
  }

  function search() {
    if (kind === 'graphic') return
    select()
    setHits([])
    void run(kind === 'generate' ? 'Generating image' : 'Finding visuals', async () => {
      const list = await window.lab.searchVisuals({ kind, query, page, model })
      setHits(list)
      select(list[0])
      if (!list.length) notify('No eligible results. Try another topic, a public URL or local media.')
    })
  }

  function save(insert: boolean) {
    if (!item) return
    void run('Saving visual', async () => {
      const result = await window.lab.importVisual(item.id, crop, permission, insert ? frame : undefined)
      imported(result.workspace, result.asset, result.clip)
      modal.current?.close()
    })
  }

  return <>
    <button onClick={() => { setFrame(pause()); modal.current?.showModal() }}><ImagePlus />Find visuals</button>
    <dialog ref={modal} className="visuals" onCancel={e => { if (busy) { e.preventDefault(); window.lab.cancel() } }}
      onClose={() => { select(); setHits([]); setPictures([]); void window.lab.closeVisuals().catch(() => {}) }}>
      <div className="row">
        <h1>Find visuals</h1>
        <button disabled={!!busy} onClick={() => { modal.current?.close(); local() }}>Import file</button>
        <button disabled={!!busy} title="Close" onClick={() => modal.current?.close()}><X /></button>
      </div>
      <div className="row">
        <select aria-label="Visual source" value={kind} disabled={!!busy} onChange={e => {
          mode(e.target.value as keyof typeof modes)
          select(); setQuery(''); setHits([]); setPage(1)
        }}>
          {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        {kind === 'graphic' ? <input type="search" value={filter} placeholder="Filter graphic types" onChange={e => setFilter(e.target.value)} /> : <>
          <input type="search" value={query} disabled={!!busy} placeholder={paper ? 'PDF URL, arXiv or choose below'
            : kind === 'url' ? 'Public page, image or silent video URL' : kind === 'generate' ? 'Describe an original photograph'
            : kind === 'video' ? 'Topic, e.g. Earth or waterfalls' : 'Search open images'}
            onKeyDown={e => { if (e.key === 'Enter' && query.trim()) search() }} onChange={e => setQuery(e.target.value)} />
          {external && <label>{paper ? 'Page' : 'Section'} <input type="number" min={1} max={paper ? undefined : 6}
            value={page} onChange={e => setPage(+e.target.value)} /></label>}
          <button className="primary" disabled={!query.trim() || !!busy} onClick={search}>
            {kind === 'generate' ? 'Generate' : external ? 'Capture' : 'Search'}</button>
        </>}
      </div>
      {external && !!sources?.length && <select aria-label="Attached source" disabled={!!busy} value={query}
        onChange={e => { setQuery(e.target.value); setPage(1) }}>
        <option value="">Choose an attached source</option>
        {sources.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>}
      {kind === 'generate' && <small>Uses your signed-in Codex allowance. If unavailable, import a generated image file.</small>}
      {kind === 'url' && <small>Static public pages only. Sections are consecutive 900-pixel bands. Confirm usage rights before importing.</small>}
      {kind === 'graphic' && <>
        <small>Insert at the playhead. Each element can be edited and timed separately in Clip.</small>
        <div className="designs">
          {designs.filter(name => name.toLowerCase().includes(filter.toLowerCase())).map(name =>
            <button key={name} disabled={name === 'Montage' && pictures.length < 2} onClick={() => {
              add(design(name, frame, project.format.fps, pictures))
              modal.current?.close()
            }}>{name}</button>)}
        </div>
        <small>For a montage select at least two library images in playback order, then choose Montage.</small>
        <div className="candidates">{project.assets.filter(a => a.kind === 'image').map(a =>
          <button key={a.id} aria-pressed={pictures.includes(a)} onClick={() => setPictures(pictures.includes(a)
            ? pictures.filter(p => p !== a) : [...pictures, a])}>
            <img src={'lab://media/' + a.id} />{pictures.includes(a) && pictures.indexOf(a) + 1}
            <span className="truncate">{a.name}</span>
          </button>)}</div>
      </>}
      {busy && <div className="row">{busy}…<button onClick={window.lab.cancel}>Cancel</button></div>}
      {message && <p role="alert">{message}</p>}
      {item && <div className="results">
        <div className="candidates">{hits.map(h =>
          <button disabled={!!busy} key={h.id} aria-pressed={item.id === h.id} title={h.name} onClick={() => select(h)}>
            {h.preview && <img src={h.preview} alt="" />}
            <span className="truncate">{h.name}</span><small>{h.source}</small>
          </button>)}</div>
        <section>
          <strong>{item.name}</strong>
          {play ? <video controls autoPlay muted src={'lab://candidate/' + item.id} /> : item.preview &&
            <div className="cropPreview">
              <img src={item.preview} alt={item.name} draggable={false} onPointerDown={e => {
                const box = e.currentTarget.getBoundingClientRect()
                const x = (v: number) => Math.round(Math.max(0, Math.min(100, (v - box.left) * 100 / box.width)))
                const y = (v: number) => Math.round(Math.max(0, Math.min(100, (v - box.top) * 100 / box.height)))
                const a = x(e.clientX), b = y(e.clientY)
                e.currentTarget.setPointerCapture(e.pointerId)
                e.currentTarget.onpointermove = p => {
                  if (!p.buttons || item.video) return
                  const dx = x(p.clientX), dy = y(p.clientY)
                  if (a !== dx && b !== dy) setCrop({ left: Math.min(a, dx), top: Math.min(b, dy), width: Math.abs(dx-a), height: Math.abs(dy-b) })
                }
              }} />
              {crop && <i style={{ left: crop.left+'%', top: crop.top+'%', width: crop.width+'%', height: crop.height+'%' }} />}
            </div>}
          {item.video ? !play && <button disabled={!!busy} onClick={() => run('Checking silent clip', async () => {
            await window.lab.previewVisual(item.id); setPlay(true)
          })}>Preview video</button> : crop ? <button onClick={() => setCrop(undefined)}>Reset crop</button> : <small>Drag across the preview to crop.</small>}
          <Attribution credit={item} />
          {item.needsPermission && <label><input type="checkbox" checked={permission} onChange={e => permit(e.target.checked)} /> I have permission to use this material</label>}
          <div className="row">
            <small>{saved ? 'In library' : 'Available'}</small>
            <button disabled={!!busy || item.needsPermission && !permission} onClick={() => save(false)}>Save to library</button>
            <button className="primary" disabled={!!busy || item.needsPermission && !permission} onClick={() => save(true)}>Insert at playhead</button>
          </div>
        </section>
      </div>}
    </dialog>
  </>
}
