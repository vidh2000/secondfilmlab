import { useRef, useState } from 'react'
import { ScanLine, WandSparkles, X } from 'lucide-react'
import type { AutoOptions, AutoRequest, Clip, Project, Sound, Workspace } from '../project'
import { end, lengthFrames } from '../timeline'
import { timecode } from './Timeline'
import { StyleLibrary } from './StyleLibrary'
import './auto.css'

const initial: AutoOptions = {
  intensity: 'Balanced', style: 'Talking head', brief: '', model: 'small', device: 'auto', language: '',
  transcribe: true, pauses: true, retakes: true, scenes: true, captions: true, punch: true, colour: true, codex: true,
  photos: true, screenshots: true, footage: true, graphics: true, headings: true, transitions: true,
  music: true, effects: true, cleanup: true, strength: 55, room: false,
  musicId: '', musicLevel: 32, effectsLevel: 35, duck: 0,
}

type Props = {
  project: Project
  selected?: Clip
  defaults?: AutoOptions
  model: string
  effort?: string
  run: (request: AutoRequest) => void
  load: (action: () => Promise<Workspace | undefined>) => void
  pause: () => void
}

export function AutoEdit({ project, selected, defaults, model, effort, run, load, pause }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  // Older app settings also contained the last project's creative direction.
  const [options, set] = useState({ ...initial, ...defaults, brief: project.auto?.brief ?? '',
    musicId: '', duck: 0, ...project.auto?.audio })
  const [scope, setScope] = useState<AutoRequest['scope']>('project')
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(0)
  const [refresh, setRefresh] = useState(false)
  const [songs, setSongs] = useState<Sound[]>([])
  const fps = project.format.fps
  const update = (patch: Partial<AutoOptions>) => set(old => ({ ...old, ...patch }))

  function level(key: 'strength' | 'duck' | 'musicLevel' | 'effectsLevel', label: string) {
    return <label>{label}<span>{options[key]}%</span>
      <input type="range" min={key === 'strength' ? 1 : 0} max={100} value={options[key]}
        onChange={e => update({ [key]: +e.target.value })} /></label>
  }

  function toggle(key: { [K in keyof AutoOptions]: AutoOptions[K] extends boolean ? K : never }[keyof AutoOptions],
    label: string, requiresSpeech = false) {
    const disabled = requiresSpeech && !options.transcribe
    return <label><input type="checkbox" checked={!disabled && options[key]} disabled={disabled}
      onChange={e => update({ [key]: e.target.checked })} />{label}</label>
  }

  function start(analyseOnly: boolean) {
    modal.current?.close()
    run({ options: { ...options, style: project.style?.mode ?? options.style }, model, effort, analyseOnly, refresh, scope, clipId: selected?.id,
      from: Math.round(from * fps), to: Math.round(to * fps) })
  }

  return <>
    <button className="primary" disabled={!project.assets.length} onClick={() => {
      pause()
      setScope('project')
      setFrom(0)
      setTo(Math.ceil(lengthFrames(project.tracks) / fps || project.assets.reduce((s, a) => s + (a.duration ?? 3), 0)))
      setRefresh(false)
      window.lab.sounds().then(items => setSongs(items.filter(s => s.type === 'music'))).catch(() => setSongs([]))
      modal.current?.showModal()
    }}><WandSparkles />Auto Edit</button>
    <dialog className="auto" ref={modal}>
      <div className="row"><h1><WandSparkles />Auto Edit</h1>
        <button className="plain" title="Close" onClick={() => modal.current?.close()}><X /></button>
      </div>
      <StyleLibrary project={project} load={load} model={model} effort={effort} />
      <div className="row">
        <label>Intensity<select value={options.intensity} onChange={e => update({ intensity: e.target.value as AutoOptions['intensity'] })}>
          <option>Restrained</option><option>Balanced</option><option>Fast</option>
        </select></label>
        <label>Scope<select value={scope} onChange={e => setScope(e.target.value as AutoRequest['scope'])}>
          <option value="project">Entire project</option>
          <option value="clip" disabled={!selected?.assetId}>Selected clip</option>
          <option value="range">Time range</option>
        </select></label>
      </div>
      {scope === 'range' && <div className="row">
        <label>From (seconds)<input type="number" min={0} step={0.1} value={from} onChange={e => setFrom(+e.target.value)} /></label>
        <label>To (seconds)<input type="number" min={0} step={0.1} value={to} onChange={e => setTo(+e.target.value)} /></label>
      </div>}
      <p>{scope === 'project' ? 'Edit the main sequence. An empty timeline starts with your imported footage.'
        : 'Keep everything after the selection in place. Shortening the selection can leave a gap.'} Originals stay intact.</p>
      <p>Auto Edit reviews the rendered draft. With Codex enabled, it sends frame samples and project context for corrections.</p>
      {toggle('codex', 'Codex creative editing')}
      {options.codex && <input placeholder="Describe the edit you want…" value={options.brief} onChange={e => update({ brief: e.target.value })} />}
      <details>
        <summary>Editing options</summary>
        <div className="checks">
          {toggle('transcribe', 'Detect & transcribe speech')}
          {toggle('scenes', 'Cut silent scenes')}
          {toggle('pauses', 'Shorten pauses', true)}
          {toggle('retakes', 'Remove clear retakes', true)}
          {toggle('captions', 'Captions (2–3 words)', true)}
          {options.codex && toggle('punch', 'Camera punch-ins')}
          {toggle('colour', 'Correct colour & lighting')}
          {toggle('music', 'Background music')}
          {options.codex && toggle('effects', 'Sound effects')}
          {toggle('cleanup', 'Voice cleanup')}
        </div>
        <details>
          <summary>Audio selection & mix</summary>
          {options.music && <select aria-label="Soundtrack" value={options.musicId} onChange={e => update({ musicId: e.target.value })}>
            <option value="">{options.codex ? 'Let Codex choose music' : 'Select music for local editing'}</option>
            {options.musicId && !songs.some(s => s.id === options.musicId) && <option value={options.musicId}>Unavailable track</option>}
            {songs.map(s => <option key={s.id} value={s.id}>{s.name} · {s.energy}</option>)}
          </select>}
          {options.music && !songs.length && <p>Import authorised music in Audio. Auto Edit can continue without it.</p>}
          <div className="mix">
            {options.music && level('musicLevel', 'Music volume')}
            {options.music && level('duck', 'Lower under speech')}
            {options.codex && options.effects && level('effectsLevel', 'Effects volume')}
            {options.cleanup && level('strength', 'Voice cleanup')}
            {options.cleanup && toggle('room', 'Reduce quiet room tails')}
          </div>
        </details>
        {options.codex && <>
          <div className="checks">
            {toggle('photos', 'Photos & images')}
            {toggle('screenshots', 'Screenshots & figures')}
            {toggle('footage', 'Silent video overlays')}
            {toggle('graphics', 'Diagrams & charts')}
            {toggle('headings', 'Headlines & text')}
            {toggle('transitions', 'Entrance animations')}
          </div>
          <p>Share source frames, transcript, source material and timeline with {model || 'your default Codex model'}.
            Codex can search for visuals and read sound metadata. Authorise attached figures in Research.</p>
        </>}
      </details>
      <details>
        <summary>Transcription & analysis settings</summary>
        <div className="row">
          <label>Whisper model<select value={options.model} onChange={e => update({ model: e.target.value as AutoOptions['model'] })}>
            {['tiny', 'base', 'small', 'medium'].map(name => <option key={name}>{name}</option>)}
          </select></label>
          <label>Compute<select value={options.device} onChange={e => update({ device: e.target.value as AutoOptions['device'] })}>
            <option value="auto">GPU / CPU</option><option value="cpu">CPU only</option>
          </select></label>
          <label>Language<input placeholder="Auto, en, sl…" value={options.language} maxLength={3}
            onChange={e => update({ language: e.target.value })} /></label>
        </div>
        <label><input type="checkbox" checked={refresh} onChange={e => setRefresh(e.target.checked)} />Reanalyse cached footage</label>
        <p>New speech models download once. Repeated phrases are checked against your approved script or draft.</p>
      </details>
      <div className="row">
        <button onClick={() => start(true)}><ScanLine />Analyse only</button>
        <button className="primary" onClick={() => start(false)} disabled={scope === 'range' && to <= from}>Start Auto Edit</button>
      </div>
    </dialog>
  </>
}

export function AnalysisPanel({ project, seek, load }: {
  project: Project; seek: (frame: number) => void; load: (action: () => Promise<Workspace>) => void
}) {
  const { auto, format: { fps } } = project
  const [choice, choose] = useState('')
  const analysis = auto?.analyses.find(a => a.assetId === choice) ?? auto?.analyses[0]
  if (!auto || !analysis) return null
  const { assetId, scenes, words } = analysis
  const clips = project.tracks.flatMap(t => t.clips.filter(c => c.assetId === assetId))

  function position(seconds: number) {
    const at = Math.round(seconds * fps)
    const clip = clips.find(c => at >= c.offset && at < c.offset + c.duration)
    return clip && clip.start + at - clip.offset
  }

  return <section className="analysis">
    <p>{auto.summary}</p>
    <small>Ctrl+Z undoes the last operation</small>
    <select aria-label="Analysed source" value={assetId} onChange={e => choose(e.target.value)}>
      {auto.analyses.map(a => <option key={a.assetId} value={a.assetId}>{project.assets.find(f => f.id === a.assetId)?.name}</option>)}
    </select>
    <small>{analysis.backend} · {analysis.model} {analysis.language} · {words.length} words</small>
    {!!auto.edits.length && <details><summary>Cut notes · {auto.edits.length}</summary>
      {auto.edits.map((edit, i) => <p key={i}>{edit}</p>)}</details>}
    {!!words.length && <details open>
      <summary>Transcript</summary>
      <p>Click a word to seek. Select a caption on the timeline to correct it.</p>
      <div className="words">{words.map((word, i) => {
        const at = position(word.start)
        return <button key={i} disabled={at == null} title={word.start.toFixed(2) + 's source' +
          (at == null ? ' · off timeline' : ' · ' + timecode(at, fps) + ' timeline')} onClick={() => seek(at!)}>{word.text}</button>
      })}</div>
    </details>}
    <h2>Source frames · {scenes.length}</h2>
    {scenes.map((scene, i) => {
      const at = position(scene.at)
      return <article key={assetId + i}>
        <button disabled={at == null} title="Seek in timeline" onClick={() => seek(at!)}>
          <img loading="lazy" src={'lab://sample/' + assetId + '/' + i} alt={'Frame at ' + scene.at + 's'} />
          {!!(scene.manualTop ?? scene.safeTop) && <i style={{ height: (scene.manualTop ?? scene.safeTop) + '%' }} />}
        </button>
        <small>{scene.start.toFixed(2)}–{scene.end.toFixed(2)}s · {at == null ? 'Off timeline' : timecode(at, fps)}</small>
        <small>Light {scene.brightness}/255 · Motion {scene.motion} · {scene.db} dB</small>
        {scene.description && <p>{scene.description}</p>}
        <label className="row">Top clearance %
          <input type="number" min={0} max={100} key={scene.manualTop} defaultValue={scene.manualTop}
            placeholder={String(scene.safeTop ?? 'Auto')} onBlur={e => {
              const n = e.target.value === '' ? undefined : Math.max(0, Math.min(100, +e.target.value))
              if (n !== scene.manualTop) load(() => window.lab.sceneNote(assetId, i, scene.note ?? '', n))
            }} />
        </label>
        <input placeholder="Add a scene note…" defaultValue={scene.note} key={scene.note}
          onBlur={e => {
            const value = e.target.value
            if (value !== (scene.note ?? '')) load(() => window.lab.sceneNote(assetId, i, value, scene.manualTop))
          }} />
      </article>
    })}
  </section>
}
