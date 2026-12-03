import {Composition} from 'remotion';
import {CoffeeStreetVideo} from './CoffeeStreetVideo';
import {VIDEO_DURATION_FRAMES, VIDEO_FPS} from './types';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="CoffeeStreet"
      component={CoffeeStreetVideo}
      width={1080}
      height={1920}
      fps={VIDEO_FPS}
      durationInFrames={VIDEO_DURATION_FRAMES}
      defaultProps={{seed: 42}}
      calculateMetadata={({props}) => ({
        durationInFrames: typeof props.durationInFrames === 'number' ? props.durationInFrames : VIDEO_DURATION_FRAMES,
      })}
    />
  );
};
