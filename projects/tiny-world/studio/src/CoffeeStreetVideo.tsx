import {ThreeCanvas} from '@remotion/three';
import {
  AbsoluteFill,
  Audio,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {useMemo} from 'react';
import {demo} from '../../simulation.mjs';
import type {WorldTrace} from '../../simulation.mjs';
import {OverlayHUD} from './OverlayHUD';
import {World3D} from './World3D';
import {PostFX} from './PostFX';
import type {ShotWindow} from './types';
import {getAudioCues, getFrameState} from './director';

export type CoffeeStreetVideoProps = {
  seed?: number;
  trace?: WorldTrace;
  shotWindows?: ShotWindow[];
  durationInFrames?: number;
  voiceover?: Array<{startFrame: number; src: string; volume?: number}>;
};

/**
 * Coffee Street — full-bleed 9:16 phone video. Everything visible is either the
 * 3D street or the story overlay: no page, no card, no chrome.
 */
export const CoffeeStreetVideo: React.FC<CoffeeStreetVideoProps> = ({
  seed = 42,
  trace,
  shotWindows,
  voiceover,
}) => {
  const world = useMemo(() => trace ?? demo(seed), [trace, seed]);
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const state = useMemo(() => getFrameState(world, frame, fps, shotWindows), [world, frame, fps, shotWindows]);
  const audioCues = useMemo(() => getAudioCues(world, shotWindows), [world, shotWindows]);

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
        <PostFX camera={state.camera} />
      </ThreeCanvas>
      <OverlayHUD state={state} />

      {audioCues.map((cue) => (
        <Sequence key={cue.id} from={cue.frame}>
          <Audio src={staticFile(cue.src)} volume={cue.volume} />
        </Sequence>
      ))}

      {voiceover?.map((clip, index) => (
        <Sequence key={`voiceover-${index}`} from={clip.startFrame}>
          <Audio src={staticFile(clip.src)} volume={clip.volume ?? 1} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
