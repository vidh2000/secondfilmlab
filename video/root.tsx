import { Composition, registerRoot } from 'remotion'
import { Film, type FilmProps } from './Film'
import { lengthFrames } from '../timeline'

registerRoot(() => <Composition
  id="Film"
  component={Film}
  defaultProps={{ tracks: [], assets: [], format: { width: 1080, height: 1920, fps: 30 }, base: '' } as FilmProps}
  calculateMetadata={({ props }) => ({
    ...props.format, durationInFrames: Math.max(1, lengthFrames(props.tracks)),
  })}
/>)
