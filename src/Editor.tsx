import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import type { ExportContext } from './Export'
import { Player, type PlayerRef } from '@remotion/player'
import { Maximize, Pause, Play, StepBack, StepForward } from 'lucide-react'
import { research, type Asset, type AutoOptions, type ChatRequest, type ChatResult, type Clip, type Passage, type Track, type Workspace, type Writing } from '../project'
import { AnalysisPanel, AutoEdit } from './AutoEdit'
import { ReviewButton, ReviewPanel } from './Review'
import { end, fits, lengthFrames, newClip, place, remove, sourceFrames, split } from '../timeline'
import { Film } from '../video/Film'
import { speechTimes } from '../video/audio'
import { Library, Media } from './Library'
import { Visuals } from './Visuals'
import { AudioLibrary } from './AudioLibrary'
import { Inspector } from './Inspector'
import { Chat, type Generate } from './Chat'
import { EditActivity, type Activity } from './EditActivity'
import { Write } from './Write'
import { RecordPage } from './Record'
import type { Page } from './ProjectForm'
import { drag, timecode, Timeline } from './Timeline'

type Props = {
  exportContext: Ref<ExportContext>
  load: (action: () => Promise<Workspace | undefined>) => void
  defaults?: AutoOptions
  workspace: Workspace
  busy: boolean
  activity?: Activity
  edit: (tracks: Track[], script?: string, writing?: Writing) => void
  page: Page
  setPage: (page: Page) => void
  setRecording: (active: boolean) => void
  onTake: (result: Workspace) => void
  attach: (url?: string) => void
  ask: (request: ChatRequest) => Promise<ChatResult>
  report: (message: string) => void
  importMedia: () => void
  preview: (id: string, ready: () => void) => void
}

export function Editor({ workspace, busy, activity, edit, ask, report, importMedia, preview, exportContext,
  page, setPage, setRecording, onTake, attach, load, defaults }: Props) {
  const writing = page !== 'Edit' && page !== 'Record'
  const generate = useRef<Generate>(null)
  const { project, missing } = workspace
  const { format } = project
  const live = activity?.draft
  const assets = live?.assets ?? project.assets
  const { width, height, fps } = format
  const player = useRef<PlayerRef>(null)
  const [playing, setPlaying] = useState(false)
  const [frame, setFrame] = useState(0)
  const editor = useRef<HTMLElement>(null)
  const [showSource, setSource] = useState(false)
  const source = showSource && !activity
  const [mediaId, setMediaId] = useState<string>()
  const [clipId, setClipId] = useState<string>()
  const [draft, setDraft] = useState<Track[]>()
  const [bypass, setBypass] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [selectedPanel, setPanel] = useState('Clip')
  const panel = activity ? 'Codex' : selectedPanel
  const [model, setModel] = useState<{ model: string; effort?: string }>({ model: '' })
  useImperativeHandle(exportContext, () => () => {
    player.current?.pause()
    return { ...model, frame: player.current?.getCurrentFrame() ?? 0 }
  }, [model])
  const clipboard = useRef<Clip>(undefined)
  const tracks = live?.tracks ?? draft ?? project.tracks
  const row = tracks.find(t => t.clips.some(c => c.id === clipId))
  const clip = row?.clips.find(c => c.id === clipId)
  const asset = assets.find(a => a.id === clip?.assetId)
  const visibleAssets = useMemo(() => assets.filter(a => !a.cleaned), [assets])
  const current = visibleAssets.find(a => a.id === mediaId) ?? visibleAssets[0]
  const length = lengthFrames(tracks)
  const speech = useMemo(() => live?.speech ?? speechTimes(project.auto?.analyses), [live, project.auto])
  const compare = activity ? undefined : bypass
  const inputProps = useMemo(() => ({
    tracks, format, assets, speech, base: 'lab://media/', bypass: compare, onFailure: report,
  }), [tracks, format, assets, speech, compare, report])

  useEffect(() => {
    const node = player.current!
    // Playback only moves two clocks and the playhead. Don't reconcile the
    // entire library, inspector and timeline for every decoded frame.
    const clocks = editor.current!.querySelectorAll<HTMLElement>('.clock')
    const cursor = editor.current!.querySelector<HTMLElement>('.playhead')!
    const refresh = () => {
      const now = node.getCurrentFrame()
      clocks.forEach(clock => { clock.textContent = timecode(now, fps) })
      cursor.style.setProperty('--frame', String(now))
      if (!node.isPlaying()) setFrame(now)
    }
    const play = () => setPlaying(true)
    const pause = () => {
      setPlaying(false)
      setFrame(node.getCurrentFrame())
    }
    node.addEventListener('frameupdate', refresh)
    node.addEventListener('play', play)
    node.addEventListener('pause', pause)
    node.addEventListener('ended', pause)
    return () => {
      node.removeEventListener('frameupdate', refresh)
      node.removeEventListener('play', play)
      node.removeEventListener('pause', pause)
      node.removeEventListener('ended', pause)
    }
  }, [revision, fps, source, current?.id, length])

  const previewing = !!activity
  const beforePreview = useRef<{ project: typeof project; frame: number }>(undefined)
  useLayoutEffect(() => {
    if (previewing) {
      beforePreview.current ??= { project, frame }
    } else if (beforePreview.current) {
      // A successful save replaces the project. Cancel and errors keep the original.
      const before = beforePreview.current
      beforePreview.current = undefined
      if (before.project === project) {
        player.current?.pause()
        player.current?.seekTo(before.frame)
        setFrame(before.frame)
        return
      }
    }
    if (!draft && !playing && frame > Math.max(0, length - 1)) seek(length - 1)
  }, [previewing, project, length, draft, playing, frame])

  useEffect(() => {
    if ((busy && !previewing) || source || page !== 'Edit') player.current?.pause()
    if (page !== 'Edit') setSource(false)
    if (!current) setSource(false)
  }, [busy, previewing, source, current?.id, page])

  function seek(target: number) {
    if (!activity) setSource(false)
    player.current?.pause()
    const next = Math.max(0, Math.min(length - 1, target))
    player.current?.seekTo(next)
    setFrame(next)
  }

  function select(c: Clip) {
    if (panel === 'Analysis' || panel === 'Review' || c.captionOf) setPanel('Clip')
    player.current?.pause()
    setSource(false)
    setBypass(undefined)
    setClipId(c.id)
    const now = player.current!.getCurrentFrame()
    if (now < c.start || now >= end(c)) seek(c.start)
  }

  async function chat(text: string, model: string, effort?: string, passage?: Passage) {
    const result = await ask({ text, model, effort, passage, clipId: clip?.id, frame: player.current!.getCurrentFrame() })
    if (result.workspace) {
      setBypass(undefined)
      setSource(false)
      const changed = result.workspace.project.tracks.flatMap(t => t.clips).find(c => c.id === result.clipId)
      if (changed) {
        setClipId(changed.id)
        player.current?.pause()
        requestAnimationFrame(() => player.current?.seekTo(changed.start))
      }
    }
    return result
  }

  function add(c: Clip, target: Track) {
    edit(place(tracks, target.id, c))
    setSource(false)
    setClipId(c.id)
    setBypass(undefined)
    player.current?.pause()
    // The new clip may extend the old player duration.
    requestAnimationFrame(() => player.current?.seekTo(c.start))
  }

  function insert(item?: Asset, append = false, target?: Track, at = player.current!.getCurrentFrame()) {
    const name = !item ? 'Titles' : item.kind === 'audio' ? 'Audio' : item.kind === 'image' ? 'Overlay' : 'Main'
    const main = tracks.find(t => t.name === 'Main')!
    let dest = target ?? tracks.find(t => t.name === name)!
    const start = append ? lengthFrames([dest]) : at
    const c = newClip(item, fps, start, !!item && item.kind !== 'audio' && dest !== main)
    if (!target && dest === main && !fits(main, c)) {
      dest = tracks.find(t => t.name === 'Overlay')!
      return add(newClip(item, fps, start, true), dest)
    }
    add(c, dest)
  }

  function update(change: Partial<Clip>, temporary = false) {
    if (!clip || !row) return
    const next = { ...clip, ...change, automatic: false, autoSound: undefined }
    if (!fits(row, next)) return report('That edit overlaps another clip. Move it to a separate track.')
    setBypass(undefined)
    const result = place(tracks, row.id, next)
    if (temporary) setDraft(result)
    else {
      setDraft(undefined)
      if (draft || Object.entries(change).some(([k, value]) => clip[k as keyof Clip] !== value)) edit(result)
    }
  }

  function cut() {
    const now = player.current!.getCurrentFrame()
    if (!clip || !row || now <= clip.start || now >= end(clip)) return
    player.current?.pause()
    const next = split(tracks, row, clip, now, sourceFrames(asset, fps))
    edit(next)
    setClipId(next.find(t => t.id === row.id)?.clips.find(c => c.start === now)?.id)
  }

  function duplicate() {
    if (clip && row) add({ ...clip, id: crypto.randomUUID(), start: end(clip), autoSound: undefined }, row)
  }

  function discard() {
    if (clip) edit(remove(tracks, clip.id))
    setClipId(undefined)
  }

  function applyCaptionStyle() {
    if (!clip?.title) return
    const { title, x, y, scale } = clip
    edit(tracks.map(t => ({ ...t, clips: t.clips.map(c => c.captionOf && c.title
      ? { ...c, x, y, scale, title: { ...title, text: c.title.text } } : c) })))
  }

  useEffect(() => {
    if (!project.auto && panel === 'Analysis') setPanel('Clip')
    if (!project.review && panel === 'Review') setPanel('Clip')
  }, [project.auto, project.review, panel])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (page !== 'Edit' || (busy && !previewing) || document.querySelector('dialog[open]') ||
        (e.target as HTMLElement).closest?.('input, textarea, select')) return
      const k = e.key.toLowerCase()
      const now = player.current!.getCurrentFrame()
      if (e.ctrlKey) {
        if (busy) return
        if (k === 'c' && clip) clipboard.current = clip
        else if (k === 'd') duplicate()
        else if (k === 'v' && clipboard.current) {
          const copy = clipboard.current
          if (copy.assetId && !assets.some(a => a.id === copy.assetId)) return report('Restore the source media first.')
          add({ ...copy, id: crypto.randomUUID(), start: now, autoSound: undefined }, row ?? tracks[0])
        } else return
      } else if (k === ' ' && !source && length) player.current?.toggle()
      else if (k === 'arrowleft') seek(now - (e.shiftKey ? fps : 1))
      else if (k === 'arrowright') seek(now + (e.shiftKey ? fps : 1))
      else if (k === 'arrowup' || k === 'arrowdown') {
        const cuts = tracks.flatMap(t => t.clips.flatMap(c => [c.start, end(c)]))
        seek(k === 'arrowup' ? Math.max(0, ...cuts.filter(f => f < now)) : Math.min(length - 1, ...cuts.filter(f => f > now)))
      }
      else if (k === 'home') seek(0)
      else if (k === 'end') seek(length - 1)
      else if (busy) return
      else if (k === 's') cut()
      else if (k === 'delete') discard()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const visible = clip && frame >= clip.start && frame < end(clip) && asset?.kind !== 'audio' && !row?.hidden
  return <main ref={editor} className={'editor ' + (writing ? 'writing' : page === 'Record' ? 'recording' : '')}>
    {page === 'Record' && <RecordPage project={project} importMedia={importMedia} setRecording={setRecording}
      onTake={next => { onTake(next); setMediaId(next.project.assets.at(-1)?.id) }} setPage={setPage} />}
    <div className={'workspace' + (panel === 'Codex' ? ' chatting' : '')}>
      {writing && <Write project={project} start={page} attach={attach} record={() => setPage('Record')}
        edit={(script, writing) => edit(project.tracks, script, writing)}
        generate={(text, passage) => generate.current?.(text, passage)} />}
      <Library busy={busy} workspace={live ? { ...workspace, project: { ...project, assets } } : workspace}
        selected={mediaId} select={id => { setMediaId(id); setSource(true) }}
        importMedia={importMedia} insert={insert}>
        <AudioLibrary pause={() => { player.current!.pause(); return player.current!.getCurrentFrame() }}
          inserted={(next, sound) => load(async () => {
            setPanel('Clip')
            select(sound)
            return next
          })} />
        <Visuals project={project} model={model.model} local={importMedia}
          pause={() => { player.current!.pause(); return player.current!.getCurrentFrame() }}
          add={clips => {
            const dest = tracks.find(t => t.name === (clips[0].title ? 'Titles' : 'Overlay'))!
            edit(clips.reduce((rows, c) => place(rows, dest.id, c), tracks))
            setPanel('Clip')
            select(clips[0])
          }}
          imported={(next, asset, clip) => load(async () => {
            setMediaId(asset.id)
            if (clip) { setPanel('Clip'); select(clip) }
            else setSource(true)
            return next
          })} />
      </Library>
      <section className="monitor" inert={busy && !activity}>
        <div className="row">
          <div className="switch">
            <button aria-pressed={!source} onClick={() => setSource(false)} disabled={previewing}>{live ? 'Live draft' : 'Timeline'}</button>
            <button aria-pressed={source} disabled={busy || !current} onClick={() => setSource(true)}>Source</button>
          </div>
          {!source && <select aria-label="Preview zoom" value={zoom} onChange={e => setZoom(+e.target.value)}>
            <option value={1}>Fit</option><option value={1.5}>150%</option><option value={2}>200%</option>
          </select>}
        </div>
        {source && current && <Media key={current.id} asset={current} missing={missing.includes(current.id)}
          preview={(id, ready) => preview(id, () => { ready(); setRevision(n => n + 1) })} />}
        <div className="canvas" hidden={source && !!current}>
          <div style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
            <Player key={revision} ref={player} component={Film} inputProps={inputProps}
              fps={fps} compositionWidth={width} compositionHeight={height} durationInFrames={Math.max(1, length)}
              style={{ width: '100%', height: '100%' }} acknowledgeRemotionLicense numberOfSharedAudioTags={0}
              clickToPlay={false} spaceKeyToPlayOrPause={false} moveToBeginningWhenEnded={false}
              errorFallback={({ error }) => <p>{error.message}</p>} />
            {!busy && !playing && visible && <div className="position" title="Drag to position the selected clip"
              onPointerDown={e => {
                player.current?.pause()
                const scale = player.current!.getScale()
                let change: Partial<Clip> | undefined
                drag(e, p => {
                  change = {
                    x: Math.round(clip.x + (p.clientX - e.clientX) * 100 / (width * scale)),
                    y: Math.round(clip.y + (p.clientY - e.clientY) * 100 / (height * scale)),
                  }
                  update(change, true)
                }, cancel => {
                  setDraft(undefined)
                  if (change && !cancel) update(change)
                })
              }} />}
          </div>
        </div>
        {(!source || !current) && <div className="transport">
          <button className="plain" title="Previous frame" onClick={() => seek(frame - 1)}><StepBack /></button>
          <button title="Play / pause (Space)" disabled={!length} onClick={() => player.current?.toggle()}>
            {playing ? <Pause /> : <Play />}</button>
          <button className="plain" title="Next frame" onClick={() => seek(frame + 1)}><StepForward /></button>
          <span><span className="clock">{timecode(frame, fps)}</span> / {timecode(length, fps)}</span>
          <button className="plain" title="Full screen" onClick={() => player.current?.requestFullscreen()}><Maximize /></button>
        </div>}
      </section>
      <section className="sidebar">
        {writing ? <h2>Codex</h2> : <div className="switch" inert={busy}>
          {['Clip', 'Script', ...(project.auto ? ['Analysis'] : []), ...(project.review ? ['Review'] : []), 'Codex'].map(name => <button key={name} aria-pressed={panel === name}
            onClick={() => { setBypass(undefined); setPanel(name) }}>{name}</button>)}
        </div>}
        {!writing && panel === 'Analysis' && <AnalysisPanel project={project} seek={seek} load={load} />}
        {!writing && panel === 'Review' && project.review && <ReviewPanel project={project} seek={seek} />}
        {!writing && panel === 'Clip' && <Inspector key={clipId} clip={clip} asset={asset} assets={assets.filter(a => !missing.includes(a.id))} fps={fps} update={update} applyCaptionStyle={applyCaptionStyle}
          clean={(strength, room, all) => load(() => window.lab.cleanVoice(clip!.id, strength, room, all))}
          bypass={!!clip && bypass === clip.id} compare={() => setBypass(bypass ? undefined : clip?.id)} />}
        {!writing && panel === 'Script' && <textarea key={project.script} className="script"
          aria-label="Draft script" placeholder="Write your draft script here…" defaultValue={project.script}
          onBlur={e => {
            const text = e.target.value
            if (text !== (project.script ?? '')) edit(tracks, text)
          }} />}
        {activity && <EditActivity activity={activity} />}
        <Chat ref={generate} activity={activity} visible={!activity && (writing || (page === 'Edit' && panel === 'Codex'))} send={chat} onModel={setModel}
          saveNote={(text, done) => load(async () => {
            const style = project.style ?? research
            const notes = [style.notes, text].filter(Boolean).join('\n')
            const next = await window.lab.saveStyle({ ...style, notes }, 'project')
            done()
            return next
          })} />
      </section>
    </div>
    <Timeline readOnly={previewing} tracks={tracks} assets={assets} fps={fps} frame={frame} playing={playing} selected={clip} seek={seek} select={select}
      autoEdit={<><AutoEdit project={project} load={load} selected={clip} {...model} defaults={defaults} pause={() => player.current?.pause()}
        run={request => load(async () => {
          const next = await window.lab.autoEdit(request)
          if (next) {
            setPanel(request.analyseOnly || !next.project.review ? 'Analysis' : 'Review')
            setClipId(undefined)
            setBypass(undefined)
            setSource(false)
          }
          return next
        })} />
        <ReviewButton project={project} {...model} load={load} pause={() => player.current?.pause()}
          show={() => { setBypass(undefined); setSource(false); setPanel('Review') }} /></>}
      insert={insert} edit={edit} preview={setDraft} split={cut} duplicate={duplicate} remove={discard} />
  </main>
}
