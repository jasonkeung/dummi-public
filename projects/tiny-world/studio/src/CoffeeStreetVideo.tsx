import {ThreeCanvas} from '@remotion/three';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {useMemo} from 'react';
import {demo} from '../../simulation.mjs';
import {OverlayHUD} from './OverlayHUD';
import {World3D} from './World3D';
import {getFrameState} from './director';

export type CoffeeStreetVideoProps = {
  seed?: number;
};

/**
 * Coffee Street — full-bleed 9:16 phone video. Everything visible is either the
 * 3D street or the story overlay: no page, no card, no chrome.
 */
export const CoffeeStreetVideo: React.FC<CoffeeStreetVideoProps> = ({seed = 42}) => {
  const world = useMemo(() => demo(seed), [seed]);
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const state = useMemo(() => getFrameState(world, frame, fps), [world, frame, fps]);

  return (
    <AbsoluteFill style={{backgroundColor: '#101828'}}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{
          position: state.camera.position,
          fov: state.camera.fov,
          near: 0.1,
          far: 100,
        }}
      >
        <World3D state={state} />
      </ThreeCanvas>
      <OverlayHUD state={state} />
    </AbsoluteFill>
  );
};
