import { AbsoluteFill, Html5Audio, Img, OffthreadVideo, Sequence } from 'remotion'
import { memo, useMemo } from 'react'
import type { CSSProperties } from 'react'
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
        position: 'absolute', width: scale + '%', height: scale + '%',
        left: c.x + '%', top: c.y + '%', transform: 'translate(-50%, -50%) rotate(' + c.rotation + 'deg)',
        opacity: row.hidden ? 0 : c.opacity / 100, objectFit: c.fit,
      }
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
        {title ? <div style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{
            fontFamily: title.font, fontWeight: title.bold ? 700 : 400, fontSize: title.size * c.scale / 100,
            textAlign: title.align, color: title.colour, lineHeight: 1.15, width: '92%',
            whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            textShadow: c.captionOf ? '0 3px 10px #000, 0 0 4px #000' : '0 2px 6px #0009',
          }}>{title.text}</div>
        </div> : asset && (asset.kind === 'image' ? <Img src={src} style={style} onError={onError} />
          : asset.kind === 'audio' || row.hidden ? !sound.muted && <Html5Audio src={src} {...sound} onError={onError} />
          : <>
            {grade && <Colour id={filter} grade={grade} />}
            <OffthreadVideo src={src} {...sound} onError={onError}
              style={{ ...style, filter: grade ? 'url(#' + filter + ')' : undefined }} />
          </>)}
      </Sequence>
    }))}
  </AbsoluteFill>
}
