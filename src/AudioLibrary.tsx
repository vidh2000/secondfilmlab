import { useRef, useState } from 'react'
import { AudioLines, Music, Plus, X } from 'lucide-react'
import type { Asset, Clip, Sound, Workspace } from '../project'
import './audio.css'

const energies = ['Low', 'Medium', 'High']

export function AudioLibrary({ pause, inserted }: {
  pause: () => number
  inserted: (workspace: Workspace, clip: Clip) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const [frame, setFrame] = useState(0)
  const [sounds, setSounds] = useState<Sound[]>([])
  const [choice, choose] = useState('')
  const [query, search] = useState('')
  const [type, filter] = useState<Sound['type']>('music')
  const [energy, setEnergy] = useState('')
  const [tempo, setTempo] = useState('')
  const [duration, setDuration] = useState('')
  const [busy, setBusy] = useState('')
  const [message, notify] = useState('')
  const [tags, setTags] = useState('')
  const [open, setOpen] = useState(false)
  const matches = sounds.filter(s => s.type === type && (!energy || s.energy === energy)
    && (!tempo || Math.abs((s.bpm ?? 0) - +tempo) <= 5)
    && (!duration || s.duration <= +duration)
    && (s.name + ' ' + s.tags).toLowerCase().includes(query.toLowerCase().trim()))
  const current = matches.find(s => s.id === choice) ?? matches[0]

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    notify('')
    try { await action() }
    catch (e) { notify((e as Error).message.replace(/^Error invoking remote method .*?: (Error: )?/, '')) }
    finally { setBusy('') }
  }

  function clear() {
    search('')
    setDuration('')
    setEnergy('')
    setTempo('')
  }

  return <>
    <button onClick={() => {
      setFrame(pause())
      setOpen(true)
      modal.current?.showModal()
      void run('Loading', async () => setSounds(await window.lab.sounds()))
    }}><AudioLines />Audio</button>
    <dialog ref={modal} className="sounds" onClose={() => setOpen(false)}
      onCancel={e => { if (busy) { e.preventDefault(); window.lab.cancel() } }}>
      <div className="row">
        <h1>Audio library</h1>
        <div className="switch">
          <button aria-pressed={type === 'music'} disabled={!!busy} onClick={() => { filter('music'); clear() }}>Music</button>
          <button aria-pressed={type === 'effect'} disabled={!!busy} onClick={() => { filter('effect'); clear() }}>Effects</button>
        </div>
        <button title="Close" disabled={!!busy} onClick={() => modal.current?.close()}><X /></button>
      </div>
      <div className="soundFilters">
        <input type="search" placeholder="Search names or tags" value={query} onChange={e => search(e.target.value)} />
        <select aria-label="Energy" value={energy} onChange={e => setEnergy(e.target.value)}>
          <option value="">All energy</option>{energies.map(v => <option key={v}>{v}</option>)}
        </select>
        <input type="number" aria-label="Tempo within 5 BPM" min={1} placeholder="BPM ±5" value={tempo} onChange={e => setTempo(e.target.value)} />
        <input type="number" aria-label="Maximum seconds" min={0} step={0.1} placeholder="Max sec" value={duration} onChange={e => setDuration(e.target.value)} />
      </div>
      <div className="soundBody">
        <div className="soundList">
          {matches.map(s => <button key={s.id} disabled={!!busy} onClick={() => choose(s.id)} aria-pressed={s === current}>
            {s.type === 'music' ? <Music /> : <AudioLines />}
            <span className="truncate">{s.name}<small>{s.energy} · {s.bpm ? s.bpm + ' BPM · ' : ''}{s.tags}</small></span>
            <small>{+s.duration.toFixed(2)} s</small>
          </button>)}
          {!matches.length && !busy && <p>No matches. Clear filters or import your own audio.</p>}
        </div>
        {open && current && <section key={current.id}>
          {!!current.levels.length && <div className="levels" aria-label="Audio levels">
            {current.levels.map((v, i) => <i key={i} style={{ height: Math.max(3, v) + '%' }} />)}
          </div>}
          <audio controls src={'lab://sound/' + current.id} onError={() => notify('Cannot play this library file.')} />
          <form onSubmit={e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            void run('Saving', async () => {
              const updated = { ...current, name: String(data.get('name')), tags: String(data.get('tags')),
                energy: data.get('energy') as Sound['energy'], bpm: Number(data.get('bpm')) || undefined }
              setSounds(await window.lab.renameSound(updated))
            })
          }}>
            <label>Name<input name="name" required defaultValue={current.name} /></label>
            <label>Tags<input name="tags" defaultValue={current.tags} /></label>
            <div className="row">
              <label>Energy<select name="energy" defaultValue={current.energy}>{energies.map(e => <option key={e}>{e}</option>)}</select></label>
              <label>Tempo · BPM<input type="number" name="bpm" min={1} max={400} defaultValue={current.bpm} /></label>
            </div>
            <div className="row">
              <button disabled={!!busy}>Save details</button>
              <button type="button" className="primary" disabled={!!busy} onClick={() => run('Inserting', async () => {
                const result = await window.lab.insertSound(current.id, frame)
                inserted(result.workspace, result.clip)
                modal.current?.close()
              })}><Plus />Insert at playhead</button>
            </div>
          </form>
        </section>}
      </div>
      <div className="row">
        <input placeholder="Tags for new imports" value={tags} onChange={e => setTags(e.target.value)} />
        <button disabled={!!busy} onClick={() => run('Importing and measuring audio', async () => {
          const result = await window.lab.importSounds(type, tags)
          setSounds(result.sounds)
          notify(result.errors.join(' · '))
          if (result.sounds.length > sounds.length) { clear(); choose(result.sounds.at(-1)!.id) }
        })}>Import {type === 'music' ? 'music' : 'effects'}</button>
      </div>
      <small>Shared across projects. Import only audio you have permission to use. Tempo and energy are estimates.</small>
      {busy && <div className="row">{busy}…<button onClick={window.lab.cancel}>Cancel</button></div>}
      {message && <p role="alert">{message}</p>}
    </dialog>
  </>
}

export function VoiceControls({ clip, processed, update, clean }: {
  clip: Clip
  processed?: Asset
  update: (change: Partial<Clip>) => void
  clean: (strength: number, room: boolean, all: boolean) => void
}) {
  const [strength, setStrength] = useState(processed?.cleaned?.strength ?? 55)
  const [room, setRoom] = useState(processed?.cleaned?.room ?? false)
  const [all, setAll] = useState(false)
  return <details className="voice" open={!!processed}>
    <summary>Voice cleanup</summary>
    <small>Original speech only. Keeps the recording unchanged.</small>
    <label>Strength {strength}%<input type="range" min={1} max={100} value={strength} onChange={e => setStrength(+e.target.value)} /></label>
    <label><input type="checkbox" checked={room} onChange={e => setRoom(e.target.checked)} />Reduce quiet room tails</label>
    <label><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />All cuts of this recording</label>
    <div className="row">
      <button onClick={() => clean(strength, room, all)}>Apply</button>
      {processed && <button onClick={() => clean(0, false, all)}>Disable</button>}
    </div>
    {processed && <div className="switch">
      <button aria-pressed={!!clip.dry} onClick={() => update({ dry: true })}>Original</button>
      <button aria-pressed={!clip.dry} onClick={() => update({ dry: false })}>Cleaned</button>
    </div>}
  </details>
}
