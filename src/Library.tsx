import { useState } from 'react'
import { AudioLines, Film, Image, Import, Search, Upload, FileWarning, Plus } from 'lucide-react'
import type { Asset, Workspace } from '../project'
import { Attribution } from './Visuals'

const types = { video: Film, audio: AudioLines, image: Image }

function duration(seconds?: number) {
  if (!seconds) return ''
  const time = Math.max(1, Math.round(seconds))
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}

type Preview = (id: string, ready: () => void) => void

export function Media({ asset, missing, preview }: { asset: Asset; missing: boolean; preview: Preview }) {
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const src = 'lab://media/' + asset.id + '?v=' + revision
  const onError = () => setFailed(true)
  function rebuild() {
    preview(asset.id, () => {
      setRevision(Date.now())
      setFailed(false)
    })
  }
  const info = [
    asset.width && asset.width + ' × ' + asset.height,
    asset.fps && +asset.fps.toFixed(3) + ' fps',
    asset.videoCodec?.toUpperCase(),
    asset.audioCodec?.toUpperCase(),
    asset.sampleRate && asset.sampleRate / 1000 + ' kHz',
    asset.duration && asset.duration.toFixed(2) + ' s',
    asset.bytes >= 1048576 ? (asset.bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(asset.bytes / 1024) + ' KB',
  ].filter(Boolean)
  return <>
    <div className="screen">
      {missing || failed ? <div className="empty">
        <FileWarning />
        <h2>{missing ? 'Missing media' : 'Preview unavailable'}</h2>
        <p>{missing ? 'Restore ' + asset.path + ' and reopen the project.' : 'This file could not be decoded.'}</p>
        {!missing && asset.kind !== 'image' && <button onClick={rebuild}>Build compatible preview</button>}
      </div> : asset.kind === 'image' ? <img src={src} alt={asset.name} onError={onError} />
        : asset.kind === 'video' ? <video src={src} controls onError={onError} />
        : <div className="sound">
          <img src={'lab://poster/' + asset.id} alt="" />
          <audio src={src} controls onError={onError} />
        </div>}
    </div>
    <div className="metadata">
      <strong title={asset.name} className="truncate">{asset.name}</strong>
      <small>{info.join('   ·   ')}</small>
      {asset.credit && <Attribution credit={asset.credit} />}
      {!failed && !missing && asset.kind === 'video' &&
        <button onClick={rebuild} title="Create a smaller local copy with frequent keyframes for scrubbing">Build fast preview</button>}
    </div>
  </>
}

export function Library({ busy, workspace, selected, select, importMedia, insert, children }: {
  busy: boolean
  children: React.ReactNode
  workspace: Workspace; selected?: string; select: (id: string) => void; importMedia: () => void
  insert: (asset: Asset, append: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const { missing } = workspace
  const assets = workspace.project.assets.filter(a => !a.cleaned)
  const matches = assets.filter(asset => (filter === 'all' || asset.kind === filter)
    && [asset.name, asset.credit?.source, asset.credit?.author, asset.credit?.url].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const current = assets.find(a => a.id === selected) ?? assets[0]
  return <section className="library" inert={busy}>
      <div className="row">
        <h2>Media library<span className="count">{assets.length}</span></h2>
        <button className="primary" onClick={importMedia} title="Ctrl+I"><Import />Import media</button>
        {children}
      </div>
      {assets.length > 0 ? <>
        <div className="tools">
          <label><Search /><input type="search" placeholder="Search media" aria-label="Search media"
            value={query} onChange={e => setQuery(e.target.value)} /></label>
          <select aria-label="Media type" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="all">All types</option><option value="video">Video</option>
            <option value="image">Images</option><option value="audio">Audio</option>
          </select>
        </div>
        {matches.length ? <div className="grid">
          {matches.map(asset => {
            const absent = missing.includes(asset.id)
            const Icon = absent ? FileWarning : types[asset.kind]
            return <button key={asset.id} aria-pressed={current.id === asset.id} title={asset.name}
              draggable={!absent} onDragStart={e => e.dataTransfer.setData('application/x-lab', asset.id)}
              onDoubleClick={() => !absent && insert(asset, false)}
              onClick={() => select(asset.id)}>
              <span className="thumb">
                {absent ? 'Missing file' : <img loading="lazy" alt=""
                  src={(asset.kind === 'image' ? 'lab://media/' : 'lab://poster/') + asset.id} />}
                {!!asset.duration && <time>{duration(asset.duration)}</time>}
              </span>
              <span className="caption"><Icon /><span className="truncate">{asset.name}</span></span>
            </button>
          })}
        </div> : <p className="empty">No matching media</p>}
        {current && <div className="row">
          <button disabled={missing.includes(current.id)} onClick={() => insert(current, false)}><Plus />At playhead</button>
          <button disabled={missing.includes(current.id)} onClick={() => insert(current, true)}>Append</button>
        </div>}
      </> : <button className="drop empty" onClick={importMedia}>
        <Upload /><strong>Drop media here</strong><span>or browse for video, images and audio</span>
      </button>}
    </section>
}
