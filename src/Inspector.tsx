import { useState } from 'react'
import { MousePointer2, RotateCcw } from 'lucide-react'
import type { Asset, Clip, Grade } from '../project'
import { animations, original, presets, replaceVisual, shapes, sourceFrames } from '../timeline'
import { Attribution } from './Visuals'
import { VoiceControls } from './AudioLibrary'

type Props = {
  clip?: Clip
  asset?: Asset
  assets: Asset[]
  fps: number
  update: (change: Partial<Clip>, preview?: boolean) => void
  bypass: boolean
  compare: () => void
  applyCaptionStyle: () => void
  clean: (strength: number, room: boolean, all: boolean) => void
}

function Field({ label, value, min, max, change, slider }: {
  label: string; value: number; min: number; max: number; slider?: boolean
  change: (n: number, preview?: boolean) => void
}) {
  const [text, setText] = useState<string>()
  return <label className="field">{label}
    {slider && <input type="range" min={min} max={max} value={value}
      onChange={e => change(+e.target.value, true)}
      onLostPointerCapture={e => change(+e.currentTarget.value)}
      onKeyUp={e => change(+e.currentTarget.value)} />}
    <input type="number" min={min} max={max} value={text ?? value}
      onChange={e => setText(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }} onBlur={e => {
        const n = e.currentTarget.valueAsNumber
        if (Number.isFinite(n) && n !== value) change(Math.min(max, Math.max(min, Math.round(n))))
        setText(undefined)
      }} />
  </label>
}

export function Inspector({ clip, asset, assets, fps, update, bypass, compare, applyCaptionStyle, clean }: Props) {
  const [colour, showColour] = useState(false)
  const [personal, setPersonal] = useState<Record<string, Grade>>({})
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  if (!clip) return <section className="inspector">
    <h2>Properties</h2>
    <div className="empty"><MousePointer2 /><p>Select a timeline clip to edit it.</p></div>
  </section>
  const grade = clip.grade ?? original
  const title = clip.title
  const video = asset?.kind === 'video'
  const limit = sourceFrames(asset, fps)
  function field(key: 'start' | 'duration' | 'offset' | 'x' | 'y' | 'rotation' | 'scale' | 'opacity' | 'volume' | 'fadeIn' | 'fadeOut',
    label: string, min: number, max: number, slider = false) {
    return <Field label={label} value={clip![key]} min={min} max={max} slider={slider}
      change={(n, preview) => update({ [key]: n }, preview)} />
  }

  return <section className="inspector">
    <div className="switch">
      <button aria-pressed={!video || !colour} onClick={() => showColour(false)}>Properties</button>
      {video && <button aria-pressed={colour} onClick={() => {
        showColour(true)
        window.lab.styles().then(book => setPersonal(book.grades)).catch(e => setError(e.message))
      }}>Colour / Lighting</button>}
    </div>
    {video && colour ? <>
      <div className="row">
        <button aria-pressed={bypass} onClick={compare}>{bypass ? 'Show grade' : 'View original'}</button>
        <button className="plain" onClick={() => update({ grade: undefined })}><RotateCcw />Reset</button>
      </div>
      <div className="presets">
        {Object.entries({ ...presets, ...personal }).map(([label, preset]) => <button key={label}
          onClick={() => update({ grade: preset })}>{label}</button>)}
      </div>
      <div className="row">
        <input placeholder="Preset name" value={name} onChange={e => setName(e.target.value)} />
        <button disabled={!name.trim() || Object.hasOwn(presets, name.trim())} onClick={() =>
          window.lab.saveGrade(name.trim(), grade).then(grades => {
            setPersonal(grades)
            setName('')
            setError('')
          }).catch(e => setError(e.message))}>{Object.hasOwn(personal, name.trim()) ? 'Replace' : 'Save'}</button>
      </div>
      {error && <small>{error}</small>}
      {(Object.keys(original) as (keyof Grade)[]).map(key =>
        <Field key={key} label={key[0].toUpperCase() + key.slice(1)} slider
          min={key === 'intensity' ? 0 : -100} max={100} value={grade[key]}
          change={(n, preview) => update({ grade: { ...grade, [key]: n } }, preview)} />)}
    </> : <>
      {asset && asset.kind !== 'audio' && <>
        <select title="Or hold Shift while dropping a library item onto this clip" value="" aria-label="Replace visual"
          onChange={e => update(replaceVisual(clip, assets.find(a => a.id === e.target.value)!, fps))}>
          <option value="" disabled>Replace with library visual…</option>
          {assets.filter(a => a.kind !== 'audio' && a.id !== asset.id).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        {asset.credit && <Attribution credit={asset.credit} />}
      </>}
      {title && <>
        {!clip.captionOf && <>
          <div className="row">
            <select aria-label="Graphic element" value={clip.shape ?? 'text'}
              onChange={e => update({ shape: e.target.value as Clip['shape'] })}>
              {shapes.map(s => <option key={s}>{s}</option>)}
            </select>
            <input type="color" aria-label="Accent colour" value={clip.accent ?? '#287767'} onChange={e => update({ accent: e.target.value })} />
          </div>
          {(clip.shape === 'bar' || clip.shape === 'counter') && <Field label={clip.shape === 'bar' ? 'Fill %' : 'Target'}
            min={clip.shape === 'bar' ? 0 : -1e9} max={clip.shape === 'bar' ? 100 : 1e9} value={clip.value ?? 65}
            change={value => update({ value })} />}
        </>}
        <textarea aria-label="Title text" value={title.text}
          onChange={e => update({ title: { ...title, text: e.target.value } }, true)}
          onBlur={() => update({ title })} />
        <div className="row">
          <select aria-label="Font" value={title.font} onChange={e => update({ title: { ...title, font: e.target.value } })}>
            {['Segoe UI', 'Arial', 'Georgia', 'Consolas', 'Impact'].map(font => <option key={font}>{font}</option>)}
          </select>
          <button aria-pressed={title.bold} onClick={() => update({ title: { ...title, bold: !title.bold } })}>Bold</button>
          <input type="color" aria-label="Text colour" value={title.colour}
            onChange={e => update({ title: { ...title, colour: e.target.value } })} />
        </div>
        <div className="row">
          <Field label="Size" min={8} max={400} value={title.size} change={size => update({ title: { ...title, size } })} />
          <select aria-label="Alignment" value={title.align}
            onChange={e => update({ title: { ...title, align: e.target.value as typeof title.align } })}>
            <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
          </select>
        </div>
        {clip.captionOf && <button onClick={applyCaptionStyle}>Apply style and position to all captions</button>}
      </>}
      {asset?.kind !== 'audio' && <>
        <div className="row">
          <select aria-label="Animation" value={clip.animation ?? 'none'} onChange={e => update({ animation: e.target.value as Clip['animation'] })}>
            {animations.map(a => <option key={a}>{a}</option>)}
          </select>
          <Field label="Frames" value={clip.enter ?? 10} min={1} max={clip.duration} change={enter => update({ enter })} />
        </div>
        <h2>Transform</h2>
        <div className="row">{field('x', 'X %', -500, 500)}{field('y', 'Y %', -500, 500)}</div>
        {field('scale', 'Scale %', 1, 500, true)}
        <Field label="Box height %" min={1} max={500} value={clip.height ?? clip.scale} change={height => update({ height })} />
        {asset && <details>
          <summary>Crop source</summary>
          {(['left', 'top', 'width', 'height'] as const).map(key => {
            const crop = clip.crop ?? { left: 0, top: 0, width: 100, height: 100 }
            const size = key === 'width' || key === 'height'
            return <Field key={key} label={key + ' %'} min={size ? 1 : 0} max={size ? 100 : 99}
              value={crop[key]} change={value => {
                const next = { ...crop, [key]: value }
                next.width = Math.min(next.width, 100 - next.left)
                next.height = Math.min(next.height, 100 - next.top)
                update({ crop: next })
              }} />
          })}
          <button onClick={() => update({ crop: undefined })}>Reset crop</button>
        </details>}
        {video && <Field label="Punch-in %" min={0} max={80} value={clip.punch ?? 0} slider
          change={(punch, preview) => update({ punch, autoPunch: undefined }, preview)} />}
        {field('opacity', 'Opacity %', 0, 100, true)}
        <div className="row">
          {field('rotation', 'Angle °', -360, 360)}
          {asset && <select aria-label="Framing" value={clip.fit} onChange={e => update({ fit: e.target.value as Clip['fit'] })}>
            <option value="contain">Fit</option><option value="cover">Crop to fill</option>
          </select>}
        </div>
      </>}
      <h2>Timing <small>frames</small></h2>
      {field('start', 'Timeline start', 0, 9999999)}
      {field('duration', 'Duration', 1, Math.min(9999999, limit - clip.offset))}
      {isFinite(limit) && field('offset', 'Source in', 0, limit - clip.duration)}
      {asset?.audioCodec && <>
        <h2>Audio</h2>
        {field('volume', 'Volume %', 0, 100, true)}
        {asset.kind === 'audio' && asset.sound?.type !== 'effect' &&
          <Field label="Duck %" min={0} max={100} slider value={clip.duck ?? 0}
            change={(duck, preview) => update({ duck: duck || undefined }, preview)} />}
        {!asset.sound && <VoiceControls key={clip.voiceId ?? 'raw'} clip={clip} update={update} clean={clean}
          processed={assets.find(a => a.id === clip.voiceId)} />}
      </>}
      <h2>{asset?.audioCodec && clip.volume ? 'Audio' : 'Visual'} fades</h2>
      {field('fadeIn', 'Fade in · frames', 0, clip.duration)}
      {field('fadeOut', 'Fade out · frames', 0, clip.duration)}
    </>}
  </section>
}
