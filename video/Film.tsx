import { AbsoluteFill, Html5Audio, Img, OffthreadVideo, Sequence, useCurrentFrame } from 'remotion'
import { memo, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Grade, Clip, Project } from '../project'
import { end } from '../timeline'

export type FilmProps = Pick<Project, 'assets' | 'tracks' | 'format'> & {
  base: string
  bypass?: string
  onFailure?: (message: string) => void
}

// Apply a small sRGB curve to each channel of this video only.
const Colour = memo(function Colour({ id, grade }: { id: string; grade: Grade }) {
  const amount = grade.intensity / 100
  function curve(channel: number) {
    return Array.from({ length: 17 }, (_, i) => {
      const x = i / 16
      const tone = (grade.shadows * (1 - x) ** 2 + grade.highlights * x ** 2) / 200
      const gain = 2 ** (grade.exposure / 100) * (1 + channel * grade.warmth / 300)
      const adjusted = (x * gain - 0.5) * (1 + grade.contrast / 100) + 0.5 + tone
      return x + amount * (adjusted - x)
    }).join(' ')
  }
  return <svg width="0" height="0" style={{ position: 'absolute' }}>
    <filter id={id} colorInterpolationFilters="sRGB">
      <feComponentTransfer>
        <feFuncR type="table" tableValues={curve(1)} />
        <feFuncG type="table" tableValues={curve(0)} />
        <feFuncB type="table" tableValues={curve(-1)} />
      </feComponentTransfer>
      <feColorMatrix type="saturate" values={String(1 + amount * grade.saturation / 100)} />
    </filter>
  </svg>
})

function envelope(c: Clip, frame: number) {
  const attack = c.fadeIn ? frame / c.fadeIn : 1
  const release = c.fadeOut ? (c.duration - 1 - frame) / c.fadeOut : 1
  return Math.max(0, Math.min(1, attack, release))
}

// Inside a Sequence the clock is relative to the element, including after moving it.
function Element({ c, style, audio, children }: { c: Clip; style: CSSProperties; audio: boolean; children: ReactNode }) {
  const frame = useCurrentFrame()
  const progress = Math.min(1, (frame + 1) / Math.max(1, Math.min(c.enter ?? 10, c.duration)))
  const ease = 1 - (1 - progress) ** 3
  const effect = c.animation
  const title = c.title
  const accent = c.accent ?? '#287767'
  const shape = c.shape
  const box: CSSProperties = { ...style, overflow: title ? undefined : 'hidden',
    display: 'flex', alignItems: 'center', justifyContent: 'center' }
  if (!audio) box.opacity = Number(box.opacity) * envelope(c, frame)
  if (effect === 'fade' || effect === 'slide' || effect === 'pop') box.opacity = Number(box.opacity) * ease
  if (effect === 'slide') box.transform += ' translateY(' + (1 - ease) * 32 + '%)'
  if (effect === 'pop') box.transform += ' scale(' + (0.7 + 0.3 * ease + 0.08 * Math.sin(Math.PI * progress)) + ')'
  if (effect === 'emphasis') box.transform += ' scale(' + (1 + 0.1 * Math.sin(Math.PI * progress)) + ')'
  if (effect === 'reveal') box.clipPath = 'inset(0 ' + (1 - ease) * 100 + '% 0 0)'
  if (!title) return <div style={box}>{children}</div>
  const value = c.value ?? 65
  const colour = title.colour
  const label = shape === 'counter' ? Number((value * ease).toFixed(2)) + ' ' + title.text : title.text
  return <div style={box}>
    {shape === 'arrow' && <svg width="100%" height="100%" viewBox="0 0 200 60" preserveAspectRatio="none">
      <path fill={accent} d="M0 24H150V0L200 30L150 60V36H0Z" />
    </svg>}
    {shape === 'bar' && <div style={{ position: 'absolute', inset: 0, background: '#111922ed', borderRadius: 12 }}>
      <div style={{ width: Math.min(100, Math.max(0, value)) * ease + '%', height: '100%', background: accent, borderRadius: 12 }} />
    </div>}
    {shape === 'outline' && <div style={{ position: 'absolute', inset: 0, border: '6px solid ' + accent, borderRadius: 12 }} />}
    <div style={{ position: 'absolute', fontFamily: title.font, fontWeight: title.bold ? 700 : 400,
      fontSize: title.size * (shape ? 1 : c.scale / 100), textAlign: title.align, color: colour,
      lineHeight: 1.15, width: '92%', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      background: shape === 'card' ? accent : undefined, padding: shape === 'card' ? '0.36em' : 0,
      borderRadius: 20, textShadow: c.captionOf ? '0 3px 10px #000, 0 0 4px #000' : '0 2px 6px #0009' }}>
      <span style={{ background: shape === 'highlight' ? accent : undefined }}>{label}</span>
    </div>
  </div>
}

export function Film({ assets, tracks, format, base, bypass, onFailure }: FilmProps) {
  const media = useMemo(() => new Map(assets.map(a => [a.id, a])), [assets])
  const solo = tracks.some(t => t.solo)
  // Leave headroom for concurrent sounds, without changing their relative levels.
  const peak = useMemo(() => {
    const events: [number, number][] = []
    for (const row of tracks) {
      if (row.muted || (solo && !row.solo)) continue
      for (const c of row.clips) {
        if (c.assetId && media.get(c.assetId)?.audioCodec) {
          events.push([c.start, c.volume], [end(c), -c.volume])
        }
      }
    }
    let sum = 0
    events.sort(([a, x], [b, y]) => a - b || x - y)
    return events.reduce((max, [, level]) => {
      sum += level
      return Math.max(max, sum)
    }, 100)
  }, [tracks, media, solo])

  return <AbsoluteFill style={{ background: 'black', overflow: 'hidden' }}>
    {tracks.slice().reverse().map(row => row.clips.map(c => {
      const asset = c.assetId ? media.get(c.assetId) : undefined
      const title = c.title
      const grade = bypass === c.id ? undefined : c.grade
      const filter = 'grade-' + c.id
      const scale = c.scale * (1 + (c.punch ?? 0) / 100)
      const style: CSSProperties = {
        position: 'absolute', width: scale + '%', height: (c.height ?? scale) + '%',
        left: c.x + '%', top: c.y + '%', transform: 'translate(-50%, -50%) rotate(' + c.rotation + 'deg)',
        opacity: row.hidden ? 0 : c.opacity / 100,
      }
      const crop = c.crop
      if (crop && asset?.width && asset.height && c.fit === 'contain') {
        // Fit the cropped rectangle inside the box without stretching the source.
        const rotated = Math.abs(asset.rotation ?? 0) % 180 === 90
        const aspect = (rotated ? asset.height / asset.width : asset.width / asset.height) * crop.width / crop.height
        const height = c.height ?? scale
        style.width = Math.min(scale, height * aspect * format.height / format.width) + '%'
        style.height = Math.min(height, scale * format.width / format.height / aspect) + '%'
      }
      const image: CSSProperties = crop ? {
        position: 'absolute', left: -100 * crop.left / crop.width + '%', top: -100 * crop.top / crop.height + '%',
        width: 10000 / crop.width + '%', height: 10000 / crop.height + '%',
      } : { width: '100%', height: '100%', objectFit: c.fit }
      const sound = {
        muted: !!row.muted || (solo && !row.solo) || !c.volume || !asset || !asset.audioCodec,
        volume: (frame: number) => c.volume / peak * envelope(c, frame),
        // Keep the timeline clock running through a slow decoder or seek.
        trimBefore: c.offset, pauseWhenBuffering: false, acceptableTimeShiftInSeconds: 0.2,
      }
      if (!title && !asset) return null
      if (row.hidden && sound.muted) return null
      const src = asset ? base + asset.id : ''
      const onError = onFailure && asset ? () => onFailure('Cannot decode ' + asset.name + '. Check its source preview.') : undefined
      return <Sequence key={c.id} from={c.start} durationInFrames={c.duration}
        premountFor={Math.round(format.fps / 2)}>
        <Element c={c} style={style} audio={!!asset?.audioCodec && !!c.volume}>{asset && (asset.kind === 'image' ? <Img src={src} style={image} onError={onError} />
          : asset.kind === 'audio' || row.hidden ? !sound.muted && <Html5Audio src={src} {...sound} onError={onError} />
          : <>
            {grade && <Colour id={filter} grade={grade} />}
            <OffthreadVideo src={src} {...sound} onError={onError}
              style={{ ...image, filter: grade ? 'url(#' + filter + ')' : undefined }} />
          </>)}</Element>
      </Sequence>
    }))}
  </AbsoluteFill>
}
