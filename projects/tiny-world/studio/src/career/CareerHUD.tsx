import {AbsoluteFill} from 'remotion';
import type {CareerTrace} from '../../../career-sim.mjs';
import {ArchetypeStatCard} from '../shared/TinyHUD';
import {careerMoney} from './director';
import type {CareerFrameState} from './types';

const CREAM = '#fff5dd';
const CHART_WIDTH = 920;
const CHART_HEIGHT = 788;
const START_X = 38;
const END_X = 548;
const BASELINE = 695;

const pill = {
  color: CREAM,
  background: '#171c2af5',
  border: '2px solid #fff4d541',
  borderRadius: 999,
  fontWeight: 900,
  fontVariantNumeric: 'tabular-nums',
  boxShadow: '0 8px 26px #0e102345',
} satisfies React.CSSProperties;

type Point = [number, number];

function curve(points: Point[]) {
  const [first, ...rest] = points;
  return rest.reduce((path, [x, y], i) => {
    const [prevX, prevY] = points[i];
    const mid = (prevX + x) / 2;
    return `${path} C ${mid} ${prevY}, ${mid} ${y}, ${x} ${y}`;
  }, `M ${first[0]} ${first[1]}`);
}

function WealthChart({trace, opacity}: {trace: CareerTrace; opacity: number}) {
  if (!opacity) return null;
  const maxWealth = Math.max(1, ...trace.yearly.flatMap((year) => trace.archetypes.map(({id}) => year[id].median)));
  const yFor = (value: number) => BASELINE - value / maxWealth * 540;
  const series = trace.archetypes.map(({id, label, color}) => {
    const points = trace.yearly.map((year, i): Point => [
      START_X + (END_X - START_X) * i / trace.years, yFor(year[id].median),
    ]);
    const y = points[trace.years][1];
    return {id, label: id === 'startup' ? 'Startup' : label, color, points, y, labelY: y,
      value: trace.yearly[trace.years][id].median};
  }).sort((a, b) => a.y - b.y);
  series.forEach((line, i) => {
    if (i > 0) line.labelY = Math.max(line.labelY, series[i - 1].labelY + 53);
  });
  const lucky = trace.summary.topUnicorn;
  return (
    <div style={{
      position: 'absolute', width: CHART_WIDTH, height: CHART_HEIGHT, top: 620, left: 36,
      opacity, transform: `translateY(${(1 - opacity) * 55}px) scale(${0.87 + 0.13 * opacity})`,
      borderRadius: 38, overflow: 'hidden',
      background: 'linear-gradient(145deg, #24283afa, #101523 72%)',
      boxShadow: '0 26px 78px #0809219c, inset 0 0 0 2px #f7e6bf36',
    }}>
      {lucky && (
        <div style={{
          ...pill, position: 'absolute', top: 30, right: 33, color: '#ffdf86', borderColor: '#f6c47290',
          background: '#342818', fontSize: 26, padding: '10px 18px',
        }}>
          ★ {trace.summary.unicornCount} LUCKY GUY: {careerMoney(lucky.finalWealth, 1)}
        </div>
      )}
      <svg width={CHART_WIDTH} height={CHART_HEIGHT} style={{position: 'absolute', inset: 0}}>
        <line x1={START_X} x2={END_X} y1={BASELINE} y2={BASELINE}
          stroke="#cdbac57d" strokeWidth={2} strokeDasharray="9 10" />
        <text x={START_X} y={BASELINE + 40} fill="#e1d5df" fontSize={24} fontWeight={800}>YEAR 0</text>
        <text x={END_X} y={BASELINE + 40} fill="#e1d5df" textAnchor="end" fontSize={24} fontWeight={800}>
          YEAR {trace.years}
        </text>
        {series.map(({id, label, color, points, y, labelY, value}) => (
          <g key={id}>
            <path d={curve(points)} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" />
            <circle cx={END_X} cy={y} r={8} fill={color} />
            <text x={END_X + 15} y={labelY + 12} fill={color} fontSize={36} fontWeight={900}>{label}</text>
            <rect x={777} y={labelY - 23} width={116} height={46} rx={23} fill={color} />
            <text x={835} y={labelY + 9} fill="#15202a" textAnchor="middle" fontSize={26} fontWeight={900}>
              {careerMoney(value)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function CareerHUD({state, trace}: {state: CareerFrameState; trace: CareerTrace}) {
  const {caption, chart, hook, intro} = state;
  const archetype = intro && trace.archetypes.find(({id}) => id === intro.archetype);
  const age = caption?.age ?? 0;
  const scale = 1 - 0.1 * Math.max(0, 1 - age / 3) + 0.035 * Math.max(0, 1 - Math.abs(age - 3) / 5);
  const captionSize = Math.min(84, 1380 / (caption?.word.length || 1));
  return (
    <AbsoluteFill style={{fontFamily: 'Arial, Helvetica, sans-serif', pointerEvents: 'none'}}>
      <AbsoluteFill style={{background: 'linear-gradient(#121a2f38, transparent 26%, transparent 68%, #10152757)'}} />
      <div style={{...pill, position: 'absolute', left: 36, top: 132, padding: '12px 19px', fontSize: 28, letterSpacing: 1.4}}>
        YEAR {state.year} / {state.years}
      </div>
      {hook && (
        <div style={{
          ...pill, position: 'absolute', top: 130, left: 262, right: 124,
          textAlign: 'center', padding: '12px 16px', fontSize: 37, letterSpacing: 0.2,
          borderColor: '#f6c472', background: '#211d2b',
        }}>
          {trace.summary.unicornCount} IN {trace.summary.startupCount} HIT BIG
        </div>
      )}
      {chart.opacity > 0 && <AbsoluteFill style={{background: '#121726', opacity: chart.opacity * 0.44}} />}
      <WealthChart opacity={chart.opacity} trace={trace} />
      {intro && archetype && (
        <>
          <ArchetypeStatCard
            rows={trace.summary.compBreakdown[intro.archetype]}
            accent={archetype.color}
            layout="columns"
            progress={intro.opacity}
            opacity={intro.opacity}
            style={{
              top: intro.archetype === 'hopper' ? 192 : 533,
              bottom: 'auto', left: 0, right: 0, marginInline: 'auto',
              padding: '9px 24px',
            }}
          />
          <div style={{
            ...pill, position: 'absolute', left: '50%', top: 1250, transform: 'translateX(-50%)',
            color: archetype.color, textTransform: 'uppercase', opacity: intro.opacity,
            fontSize: 36, letterSpacing: 1.6, padding: '12px 24px',
          }}>
            {archetype.label}
          </div>
        </>
      )}
      {caption && (
        <div style={{
          position: 'absolute', left: 36, right: 124, top: state.shot === 'final_verdict' ? 485 : 1470,
          textAlign: 'center', color: caption.color, fontSize: captionSize, fontWeight: 900,
          letterSpacing: -1.5, lineHeight: 1.1, whiteSpace: 'nowrap', textTransform: 'uppercase',
          transform: `scale(${scale})`, paintOrder: 'stroke fill', WebkitTextStroke: '9px #11101d',
          textShadow: '0 12px 22px #090813a6',
        }}>
          {caption.word}
        </div>
      )}
    </AbsoluteFill>
  );
}
