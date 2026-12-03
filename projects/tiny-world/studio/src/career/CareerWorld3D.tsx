import {useThree} from '@react-three/fiber';
import {useLayoutEffect, useMemo} from 'react';
import {CanvasTexture, Color, PerspectiveCamera, SRGBColorSpace} from 'three';
import type {CareerCameraSpec, CareerFrameState, EngineerFrameState, Vec3} from './types';

function paint(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function windows(emerald: boolean, rows: number) {
  return paint(512, 768, (ctx) => {
    ctx.fillStyle = emerald ? '#254a52' : '#354e72';
    ctx.fillRect(0, 0, 512, 768);
    const unit = 768 / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < 6; col++) {
        const x = col * 85 + 7;
        const y = row * unit + 6;
        const gradient = ctx.createLinearGradient(x, y, x + 65, y + unit);
        gradient.addColorStop(0, emerald ? '#a4e7b5' : '#b5e3fc');
        gradient.addColorStop(0.52, emerald ? '#5ba99e' : '#6a9dc9');
        gradient.addColorStop(1, emerald ? '#346471' : '#426b98');
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, 72, unit - 11);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + 2, y + 2, 68, 3);
        if ((row * 7 + col * 11) % 13 < 3) {
          ctx.fillStyle = 'rgba(255,224,151,0.76)';
          ctx.fillRect(x + 8, y + unit * 0.49, 56, unit * 0.26);
        }
      }
    }
  });
}

function bricks() {
  return paint(768, 384, (ctx) => {
    ctx.fillStyle = '#7b453f';
    ctx.fillRect(0, 0, 768, 384);
    const shades = ['#d77b59', '#c86e54', '#df8864', '#ba624d', '#cd775c'];
    for (let row = 0; row < 12; row++) {
      for (let col = -1; col < 10; col++) {
        const x = col * 85 + (row % 2) * 42;
        const y = row * 32;
        ctx.fillStyle = shades[((row * 13 + col * 7) % shades.length + shades.length) % shades.length];
        ctx.fillRect(x + 2, y + 2, 81, 28);
        ctx.fillStyle = 'rgba(255,219,168,0.27)';
        ctx.fillRect(x + 3, y + 3, 79, 2);
      }
    }
  });
}

function plaque(label: string, accent: string, fill = '#151d29') {
  return paint(768, 192, (ctx) => {
    ctx.beginPath();
    ctx.roundRect(5, 5, 758, 182, 28);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.font = '900 101px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent;
    ctx.fillText(label, 384, 100, 710);
  });
}

function backdrop(sunset: boolean) {
  return paint(540, 960, (ctx) => {
    const sky = ctx.createLinearGradient(0, 0, 0, 960);
    const colors = sunset ? ['#8d82bb', '#f9aa95', '#ffcb8c'] : ['#60a8d7', '#a8d9ef', '#def2ef'];
    colors.forEach((value, i) => sky.addColorStop(i / 2, value));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 540, 960);
  });
}

function CameraRig({spec}: {spec: CareerCameraSpec}) {
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  useLayoutEffect(() => {
    camera.position.set(...spec.position);
    camera.lookAt(...spec.lookAt);
    camera.rotateZ(spec.roll);
    camera.fov = spec.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }, [camera, spec]);
  return null;
}

function Block({at, size, color, map, glow}: {
  at: Vec3; size: Vec3; color?: string; map?: CanvasTexture; glow?: string;
}) {
  return (
    <mesh position={at} scale={size}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} map={map} roughness={0.76} emissive={glow} emissiveIntensity={2.25} />
    </mesh>
  );
}

function Sign({at, width, texture, lit = false}: {
  at: Vec3; width: number; texture: CanvasTexture; lit?: boolean;
}) {
  return (
    <mesh position={at}>
      <planeGeometry args={[width, width / 4]} />
      <meshBasicMaterial
        map={texture}
        color={lit ? new Color(2.4, 1.8, 1.28) : '#ffffff'}
        alphaTest={0.45}
        toneMapped={false}
      />
    </mesh>
  );
}

function Tower({x, emerald = false}: {x: number; emerald?: boolean}) {
  const glass = useMemo(() => windows(emerald, emerald ? 9 : 12), [emerald]);
  const sign = useMemo(() => plaque(emerald ? 'BIG TECH B' : 'BIG TECH A', emerald ? '#a1f1d0' : '#cbe7ff'), [emerald]);
  const height = emerald ? 6.25 : 8.15;
  const metal = emerald ? '#4a7b80' : '#5c7c9f';
  return (
    <group position={[x, 0, -0.75]}>
      <Block at={[0, 0.35, 0]} size={[3.72, 0.58, 2.95]} color="#737b95" />
      <Block at={[0, height / 2 + 0.44, -0.1]} size={[3.17, height, 2.31]} map={glass} />
      <Block at={[0, height + 0.51, -0.1]} size={[3.29, 0.22, 2.45]} color={metal} />
      <Block at={[0, height + 0.78, -0.36]} size={[2.12, 0.43, 1.51]} color={metal} />
      {[-1.53, 1.53].map((edge) => (
        <Block key={edge} at={[edge, height / 2 + 0.41, 1.05]} size={[0.14, height, 0.19]} color={metal} />
      ))}
      <Block at={[0, 0.72, 1.16]} size={[1.46, 1.2, 0.2]} color="#253a54" />
      <Block at={[0, 0.72, 1.274]} size={[0.055, 1.2, 0.025]} color="#a8cbda" />
      <Block at={[0, 1.47, 1.24]} size={[2.85, 0.16, 0.82]} color={metal} />
      <Sign at={[0, 1.95, 1.12]} width={2.91} texture={sign} />
    </group>
  );
}

function Loft({ipoSign}: {ipoSign?: string}) {
  const brick = useMemo(bricks, []);
  const sign = useMemo(() => plaque('STARTUP LOFT', '#ffe1a3', '#382435'), []);
  const ipo = useMemo(() => ipoSign ? plaque(ipoSign, '#ffe287', '#52233d') : null, [ipoSign]);
  return (
    <group position={[4.2, 0, -0.75]}>
      <Block at={[0, 1.39, 0]} size={[3.45, 2.57, 2.75]} map={brick} />
      <Block at={[0, 2.73, 0]} size={[3.7, 0.21, 2.97]} color="#623942" />
      <Block at={[-0.22, 0.88, 1.4]} size={[2.0, 1.52, 0.1]} color="#3a3042" />
      {[0.53, 0.93, 1.33].map((y) => (
        <Block key={y} at={[-0.22, y, 1.46]} size={[1.8, 0.12, 0.045]} color="#596e81" />
      ))}
      <Block at={[1.29, 0.82, 1.41]} size={[0.49, 1.44, 0.13]} color="#c59057" />
      <Sign at={[0, 2.14, 1.39]} width={3.12} texture={ipo ?? sign} lit={ipo !== null} />
      <Block at={[0.57, 2.94, 0.13]} size={[0.94, 0.25, 0.82]} color="#594653" />
      <group position={[0.57, 3.09, 0.14]} rotation={[0, 0, -0.17]}>
        <mesh position={[0, 0.45, 0]}>
          <capsuleGeometry args={[0.18, 0.61, 4, 12]} />
          <meshStandardMaterial color="#f0ddaa" />
        </mesh>
        <mesh position={[0, 0.93, 0]}>
          <coneGeometry args={[0.19, 0.38, 12]} />
          <meshStandardMaterial color="#f16f60" />
        </mesh>
        <Block at={[0, 0.22, 0]} size={[0.65, 0.16, 0.12]} color="#e56866" />
        <mesh position={[0, 0.57, 0.164]}>
          <cylinderGeometry args={[0.101, 0.101, 0.07, 16]} />
          <meshBasicMaterial color={ipo ? new Color(2.1, 1.6, 0.65) : '#638ba3'} />
        </mesh>
        {ipo && <Block at={[0, -0.02, 0]} size={[0.2, 0.21, 0.19]} color="#ffe4a0" glow="#ffb24c" />}
      </group>
    </group>
  );
}

function Lamp({x, z}: {x: number; z: number}) {
  return (
    <group position={[x, 0.13, z]}>
      <Block at={[0, 0.08, 0]} size={[0.34, 0.16, 0.29]} color="#374861" />
      <Block at={[0, 1.28, 0]} size={[0.095, 2.45, 0.095]} color="#374861" />
      <Block at={[0.17, 2.51, 0]} size={[0.43, 0.13, 0.14]} color="#374861" />
      <Block at={[0.29, 2.40, 0]} size={[0.25, 0.11, 0.22]} color="#fff0cb" />
    </group>
  );
}

function Boulevard({sunset}: {sunset: boolean}) {
  return (
    <>
      <Block at={[0, -0.28, -6.5]} size={[74, 0.38, 55]} color={sunset ? '#57537d' : '#617990'} />
      <Block at={[0, 0, -0.6]} size={[16.5, 0.26, 8.65]} color={sunset ? '#a39ab0' : '#b9c9cc'} />
      <Block at={[0, 0.025, 3.65]} size={[16.5, 0.22, 0.14]} color="#d2c8bc" />
      {[-7, -4.7, -2.35, 0, 2.35, 4.7, 7].map((x) => (
        <group key={x}>
          <Block at={[x, -0.08, 6]} size={[1.07, 0.015, 0.085]} color="#cbd2c8" />
          <Block at={[x, 0.13, 2.2]} size={[0.022, 0.012, 2.8]} color="#8c9cab" />
        </group>
      ))}
      {[-5.65, -1.88, 1.89, 5.66].map((x) => (
        <Block key={x} at={[x, -0.081, 7.65]} size={[0.51, 0.02, 1.61]} color="#aabdbf" />
      ))}
      {[-6.2, -2.12, 2.16, 6.38].map((x, index) => (
        <group key={x} position={[x, 0.13, index % 2 ? 0.32 : 1.45]}>
          <Block at={[0, 0.16, 0]} size={[0.79, 0.32, 0.66]} color="#586a7d" />
          <Block at={[0, 0.52, 0]} size={[0.12, 0.7, 0.11]} color="#825c55" />
          <mesh position={[0, 0.96, 0]} scale={[0.47, 0.64, 0.43]}>
            <icosahedronGeometry args={[1, 1]} />
            <meshStandardMaterial color={index % 2 ? '#579a74' : '#8db477'} roughness={1} />
          </mesh>
          <mesh position={[0.23, 0.85, 0.15]} scale={[0.29, 0.36, 0.29]}>
            <icosahedronGeometry args={[1, 0]} />
            <meshStandardMaterial color="#6d9b63" roughness={1} />
          </mesh>
        </group>
      ))}
      <Lamp x={-5.8} z={3.44} />
      <Lamp x={-1.72} z={3.53} />
      <Lamp x={2.34} z={3.4} />
      <Lamp x={6.45} z={3.49} />
      {[-11.3, -8.5, -5.7, -2.9, 0.6, 3.4, 6.9, 9.6, 12.2].map((x, index) => {
        const height = 2.7 + ((index * 7) % 5) * 0.99;
        return (
          <group key={x}>
            <Block at={[x, height / 2, -6.6 - index % 3]} size={[2.45, height, 2.7]} color={sunset ? '#7e7094' : '#789bb6'} />
            <Block at={[x, height + 0.14, -6.6 - index % 3]} size={[1.53, 0.29, 1.6]} color={sunset ? '#987da2' : '#9db9ca'} />
          </group>
        );
      })}
    </>
  );
}

function shadowTexture() {
  return paint(64, 64, (ctx) => {
    const radial = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
    radial.addColorStop(0, 'rgba(29,30,69,0.65)');
    radial.addColorStop(1, 'rgba(29,30,69,0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, 64, 64);
  });
}

const SKIN = ['#dca179', '#996347', '#efbe91', '#b97c57'];
const HAIR = ['#45313e', '#2c2230', '#703c33', '#36282d'];

function Engineer({engineer, index, shadow}: {
  engineer: EngineerFrameState; index: number; shadow: CanvasTexture;
}) {
  const {color, callout, reaction, facing, position, stride} = engineer;
  const walk = stride === 0 ? 0 : Math.sin(stride);
  const jump = Math.max(0, reaction);
  const slump = Math.min(0, reaction);
  const badge = useMemo(
    () => callout ? plaque(callout, slump < 0 || callout.startsWith('$0') ? '#ffb1a2' : '#e5ff96') : null,
    [callout, slump < 0],
  );
  const ipo = callout?.includes('IPO');
  const badgePosition: Vec3 = ipo
    ? [position[0] + 1.0, position[1] + 0.92, position[2] + 0.23]
    : [position[0], position[1] + 1.8 + jump * 0.45, position[2] + 0.23];
  const badgeWidth = ipo ? 1.67 : 1.48;
  const skin = SKIN[index % SKIN.length];
  const hair = HAIR[index % HAIR.length];
  return (
    <>
      <mesh position={[position[0] + 0.16, position[1] + 0.005, position[2] - 0.12]}
        rotation={[-Math.PI / 2, 0, -0.35]} scale={[1.37, 0.87, 1]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadow} transparent depthWrite={false} opacity={1 - jump * 0.45} />
      </mesh>
      <group position={position} rotation={[0, facing, 0]}>
        <group position={[0, Math.abs(walk) * 0.035 + jump * 0.37 + slump * 0.08, 0]}>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * 0.122, 0.45, 0]} rotation={[side * walk * 0.56, 0, 0]}>
              <Block at={[0, -0.16, 0]} size={[0.17, 0.34, 0.19]} color="#334057" />
              <Block at={[0, -0.386, 0.053]} size={[0.19, 0.14, 0.29]} color="#212734" />
              <Block at={[0, -0.443, 0.053]} size={[0.20, 0.04, 0.30]} color="#dccabd" />
            </group>
          ))}
          <mesh position={[0, 0.68, 0]} scale={[1, 1, 0.71]}>
            <capsuleGeometry args={[0.25, 0.32, 4, 12]} />
            <meshStandardMaterial color={color} />
          </mesh>
          <Block at={[0, 0.69, -0.218]} size={[0.39, 0.46, 0.23]} color="#3e3a58" />
          <Block at={[0, 0.62, -0.348]} size={[0.3, 0.17, 0.06]} color={color} />
          {[-1, 1].map((side) => (
            <group key={side}>
              <Block at={[side * 0.146, 0.75, 0.155]} size={[0.046, 0.37, 0.058]} color="#484360" />
              <group position={[side * 0.229, 0.81, 0]} rotation={[-side * walk * 0.48 - jump * 0.45, 0, side * (0.25 + jump * 2.1)]}>
                <mesh position={[0, -0.125, 0]}>
                  <capsuleGeometry args={[0.077, 0.22, 3, 8]} />
                  <meshStandardMaterial color={color} />
                </mesh>
                <mesh position={[0, -0.31, 0]}>
                  <sphereGeometry args={[0.075, 8, 6]} />
                  <meshStandardMaterial color={skin} />
                </mesh>
              </group>
            </group>
          ))}
          <group position={[0, 1.22, 0.015]} rotation={[-slump * 0.38 - jump * 0.16, 0, 0]}>
            <mesh scale={[1, 1.06, 0.85]}>
              <sphereGeometry args={[0.305, 16, 12]} />
              <meshStandardMaterial color={skin} />
            </mesh>
            <mesh position={[0, 0.112, -0.038]} scale={[1.04, 0.71, 0.89]}>
              <sphereGeometry args={[0.309, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.68]} />
              <meshStandardMaterial color={hair} />
            </mesh>
            {[-1, 1].map((side) => (
              <group key={side} position={[side * 0.104, -0.015, 0.239]}>
                <mesh scale={[0.9, 1 + jump * 0.32, 0.5]}>
                  <sphereGeometry args={[0.042, 10, 8]} />
                  <meshBasicMaterial color="#fff1d9" />
                </mesh>
                <mesh position={[0.005, 0, 0.019]} scale={[0.85, 1.15, 0.45]}>
                  <sphereGeometry args={[0.022, 8, 6]} />
                  <meshBasicMaterial color="#251b2c" />
                </mesh>
              </group>
            ))}
            <mesh position={[0, -0.136, 0.235]} scale={[0.085, 0.022 + jump * 0.034 - slump * 0.01, 0.024]}>
              <sphereGeometry args={[1, 10, 8]} />
              <meshBasicMaterial color="#593246" />
            </mesh>
          </group>
        </group>
      </group>
      {badge && (
        <sprite position={badgePosition} scale={[badgeWidth, badgeWidth / 4, 1]}>
          <spriteMaterial map={badge} alphaTest={0.45} toneMapped={false} />
        </sprite>
      )}
    </>
  );
}

export const CareerWorld3D: React.FC<{state: CareerFrameState}> = ({state}) => {
  const sky = useMemo(() => backdrop(state.sunset), [state.sunset]);
  const shadow = useMemo(shadowTexture, []);
  return (
    <>
      <CameraRig spec={state.camera} />
      <primitive attach="background" object={sky} />
      <hemisphereLight args={state.sunset ? ['#ffe0c0', '#716bd7', 1.55] : ['#d9f2ff', '#647fbe', 1.66]} />
      <directionalLight color={state.sunset ? '#ffb46e' : '#fff3da'} intensity={state.sunset ? 2.25 : 1.92}
        position={state.sunset ? [-6, 5, 3] : [-5, 10, 6]} />
      <directionalLight color={state.sunset ? '#9593ff' : '#8cbfff'} intensity={0.58} position={[4, 4, -5]} />
      <Boulevard sunset={state.sunset} />
      <Tower x={-4.2} />
      <Tower x={0} emerald />
      <Loft ipoSign={state.ipoSign} />
      {state.engineers.map((engineer, index) => (
        <Engineer key={engineer.archetype} engineer={engineer} index={index} shadow={shadow} />
      ))}
    </>
  );
};
