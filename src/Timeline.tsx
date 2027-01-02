import { useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { ChevronDown, ChevronUp, Copy, Eye, EyeOff, Lock, LockOpen, Magnet, Plus, Scissors, Trash2, Type, X } from 'lucide-react'
import type { Asset, Clip, Track } from '../project'
import { end, fits, lengthFrames, musicBeats, place, replaceVisual, sourceFrames, track, trim } from '../timeline'

export function timecode(frame: number, fps: number) {
  const seconds = Math.floor(frame / fps)
  return [Math.floor(seconds / 60), seconds % 60, frame % fps].map(n => String(n).padStart(2, '0')).join(':')
}

// Keep the drag's original coordinates and commit one undo step on release.
export function drag(event: ReactPointerEvent, move: (e: PointerEvent) => void, finish: (cancel: boolean) => void) {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  event.preventDefault()
  event.currentTarget.setPointerCapture(event.pointerId)
  function stop(e: PointerEvent) {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    finish(e.type === 'pointercancel')
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
}

type Props = {
  readOnly: boolean
  autoEdit: React.ReactNode
  tracks: Track[]
  assets: Asset[]
  fps: number
  frame: number
  playing: boolean
  selected?: Clip
  seek: (frame: number) => void
  select: (clip: Clip) => void
  insert: (asset?: Asset, append?: boolean, row?: Track, start?: number) => void
  edit: (tracks: Track[]) => void
  preview: (tracks?: Track[]) => void
  split: () => void
  duplicate: () => void
  remove: () => void
}

export function Timeline({ readOnly, tracks, assets, fps, frame, playing, selected, seek, select, autoEdit,
  insert, edit, preview, split, duplicate, remove }: Props) {
  const [zoom, setZoom] = useState(65)
  const byId = useMemo(() => new Map(assets.map(a => [a.id, a])), [assets])
  const [snap, setSnap] = useState(true)
  const ruler = useRef<HTMLDivElement>(null)
  const unit = zoom / fps
  const beats = useMemo(() => musicBeats(tracks, assets, fps), [tracks, assets, fps])
  const seconds = Math.max(12, Math.ceil(lengthFrames(tracks) / fps) + 4)
  const tick = [1, 2, 5, 10, 30, 60].find(n => n * zoom >= 60) ?? 60
  const at = (x: number) => Math.max(0, Math.round((x - ruler.current!.getBoundingClientRect().left) / unit))

  function scrub(e: ReactPointerEvent) {
    seek(at(e.clientX))
    drag(e, p => seek(at(p.clientX)), () => {})
  }

  function moveTrack(index: number, to: number) {
    const rows = [...tracks]
    rows.splice(to, 0, ...rows.splice(index, 1))
    edit(rows)
  }

  function startDrag(e: ReactPointerEvent, row: Track, clip: Clip, asset?: Asset) {
    e.stopPropagation()
    select(clip)
    const edge = (e.target as HTMLElement).dataset.edge
    const limit = sourceFrames(asset, fps)
    const targets = [frame, 0, ...tracks.flatMap(t => t.clips.filter(c => c !== clip)
      .flatMap(c => [c.start, end(c), ...(beats[c.id] ?? [])]))]
    let next: Track[] | undefined
    drag(e, p => {
      let delta = Math.round((p.clientX - e.clientX) / unit)
      if (snap && !p.altKey) {
        let best = 7 / unit
        let adjustment = 0
        const points = edge ? [edge === 'left' ? clip.start : end(clip)] : [clip.start, end(clip)]
        for (const target of targets) for (const point of points) {
          const distance = target - point - delta
          if (Math.abs(distance) < best) {
            best = Math.abs(distance)
            adjustment = distance
          }
        }
        delta += adjustment
      }
      const id = document.elementFromPoint(p.clientX, p.clientY)?.closest<HTMLElement>('[data-row]')?.dataset.row
      const dest = edge ? row : tracks.find(t => t.id === id) ?? row
      const updated = edge === 'left' ? trim(clip, 'left', clip.start + delta, limit)
        : edge === 'right' ? trim(clip, 'right', end(clip) + delta, limit)
        : { ...clip, start: Math.max(0, clip.start + delta) }
      if (!fits(dest, updated)) return
      next = place(tracks, dest.id, { ...updated, automatic: false, autoSound: undefined })
      preview(next)
    }, cancel => {
      preview()
      if (!cancel && next) edit(next)
    })
  }

  return <section className="timeline">
    <div className="toolbar row">
      <div className="edit-tools" hidden={readOnly}>
        {autoEdit}
        <button className="plain" onClick={() => edit([track('Layer ' + (tracks.length + 1)), ...tracks])}><Plus />Track</button>
        <button className="plain" onClick={() => insert()}><Type />Text</button>
        <div className="divider" />
        <button title="Split at playhead (S)" className="plain" onClick={split}
          disabled={!selected || (!playing && (frame <= selected.start || frame >= end(selected)))}><Scissors /></button>
        <button title="Duplicate (Ctrl+D)" className="plain" disabled={!selected} onClick={duplicate}><Copy /></button>
        <button title="Delete and leave gap (Delete)" className="plain" disabled={!selected} onClick={remove}><Trash2 /></button>
      </div>
      {readOnly && <small>Read only · Space to play or pause · Drag to scrub</small>}
      <span className="spacer" />
      {!readOnly && <button title="Snap to music beats, cuts and playhead (hold Alt to bypass)" aria-pressed={snap}
        className="plain" onClick={() => setSnap(!snap)}><Magnet />Snap</button>}
      <label className="row">Zoom<input aria-label="Timeline zoom" type="range" min="5" max="360"
        value={zoom} onChange={e => setZoom(+e.target.value)} /></label>
    </div>
    <div className="scroll">
      <div className="lanes" style={{ width: 178 + seconds * zoom }}>
        <div className="ruler">
          <strong className="clock">{timecode(frame, fps)}</strong>
          <div ref={ruler} onPointerDown={scrub}>
            {Array.from({ length: Math.ceil(seconds / tick) }, (_, i) =>
              <span key={i} style={{ left: i * tick * zoom }}>{i * tick}s</span>)}
            {Array.from(new Set(Object.values(beats).flat()), f =>
              <b key={f} className="beat" style={{ left: f * unit, width: Math.min(5, zoom / 6) }}
                title={'Beat · ' + timecode(f, fps) + ' · frame ' + f}
                onPointerDown={e => { e.stopPropagation(); seek(f) }} />)}
          </div>
        </div>
        {tracks.map((row, i) => {
          const update = (change: Partial<Track>) => edit(tracks.map(t => t === row ? { ...t, ...change } : t))
          return <div className="lane" key={row.id} data-row={row.id}>
            <div className="track" inert={readOnly}>
              <div>
                <button disabled={!i} title="Raise track" onClick={() => moveTrack(i, i - 1)}><ChevronUp /></button>
                <button disabled={i === tracks.length - 1} title="Lower track" onClick={() => moveTrack(i, i + 1)}><ChevronDown /></button>
              </div>
              <span className="truncate">{row.name}</span>
              {row.clips.length === 0 && row.name.startsWith('Layer ') &&
                <button title="Remove empty track" onClick={() => edit(tracks.filter(t => t !== row))}><X /></button>}
              <button title="Protect this track from review corrections" aria-pressed={!!row.reviewLocked}
                onClick={() => update({ reviewLocked: !row.reviewLocked })}>{row.reviewLocked ? <Lock /> : <LockOpen />}</button>
              <button title="Hide visuals" aria-pressed={!!row.hidden} onClick={() => update({ hidden: !row.hidden })}>
                {row.hidden ? <EyeOff /> : <Eye />}</button>
              <button title="Mute audio" aria-pressed={!!row.muted} onClick={() => update({ muted: !row.muted })}>M</button>
              <button title="Solo audio" aria-pressed={!!row.solo} onClick={() => update({ solo: !row.solo })}>S</button>
            </div>
            <div className="bed" onPointerDown={scrub}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                if (readOnly) return
                const asset = assets.find(a => a.id === e.dataTransfer.getData('application/x-lab'))
                if (asset) insert(asset, false, row, at(e.clientX))
              }}>
              {row.clips.map(c => {
                const asset = c.assetId ? byId.get(c.assetId) : undefined
                const label = asset?.name || c.title?.text || c.shape
                const waveform = asset?.kind === 'audio'
                return <button className={'clip ' + (c.captionOf ? 'subtitle' : asset?.kind ?? 'text')} key={c.id}
                  aria-pressed={c.id === selected?.id} title={label + ' · ' + c.duration + ' frames'}
                  style={{ left: c.start * unit, width: c.duration * unit }}
                  inert={readOnly} onPointerDown={readOnly ? undefined : e => startDrag(e, row, c, asset)}
                  onDrop={e => {
                    if (readOnly) return
                    const item = assets.find(a => a.id === e.dataTransfer.getData('application/x-lab'))
                    if (e.shiftKey && asset && asset.kind !== 'audio' && item && item.kind !== 'audio') {
                      e.stopPropagation()
                      edit(place(tracks, row.id, replaceVisual(c, item, fps)))
                    }
                  }}>
                  {asset && <img alt="" draggable={false} style={waveform ? {
                    width: sourceFrames(asset, fps) * unit, left: -c.offset * unit,
                  } : undefined} src={(asset.kind === 'image' ? 'lab://media/' : 'lab://poster/') + asset.id} />}
                  {beats[c.id]?.map(f => <b key={f} className="beat" style={{ left: (f - c.start) * unit - 1 }} />)}
                  <span className="truncate">{label}</span>
                  <i data-edge="left" /><i data-edge="right" />
                </button>
              })}
            </div>
          </div>
        })}
        <div className="playhead" style={{ '--frame': frame, '--unit': unit + 'px' } as CSSProperties} />
      </div>
    </div>
  </section>
}
