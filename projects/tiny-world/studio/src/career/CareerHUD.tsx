import {AbsoluteFill} from 'remotion';
import type {CareerTrace} from '../../../career-sim.mjs';
import {careerMoney} from './director';
import type {CareerFrameState, ChartMode} from './types';

const FONT = 'Arial, Helvetica, sans-serif';
const CREAM = '#fff5dd';
const CHART_WIDTH = 920;
const CHART_HEIGHT = 715;
const X0 = 34;
const X1 = 568;
const BASELINE = 622;

const pill = {
  color: CREAM,
  background: '#171c2aeb',
  border: '2px solid #fff4d541',
  borderRadius: 999,
  fontWeight: 900,
  fontVariantNumeric: 'tabular-nums',
  boxShadow: '0 8px 26px #0e102345',
} satisfies React.CSSProperties;

type Point = [number, number];

function curve(points: Point[]) {
  // Midpoint control handles keep every segment monotone between yearly samples.
  const [first, ...rest] = points;
  return rest.reduce((path, [x, y], i) => {
    const [prevX, prevY] = points[i];
    const mid = (prevX + x) / 2;
    return `${path} C ${mid} ${prevY}, ${mid} ${y}, ${x} ${y}`;
  }, `M ${first[0]} ${first[1]}`);
}

function labelLayout(series: {id: string; y: number}[]) {
  const labels = [...series].sort((a, b) => a.y - b.y).map((s) => ({...s}));
  for (let i = 0; i < labels.length; i++) {
    labels[i].y = Math.max(105, labels[i].y, i > 0 ? labels[i - 1].y + 61 : 0);
  }
  for (let i = labels.length - 1; i >= 0; i--) {
    labels[i].y = Math.min(labels[i].y, i < labels.length - 1 ? labels[i + 1].y - 61 : 585);
  }
  return new Map(labels.map(({id, y}) => [id, y]));
}

function WealthChart({trace, chart}: {trace: CareerTrace; chart: CareerFrameState['chart']}) {
  const {opacity, mode, meanMix} = chart;
  if (!opacity) return null;
  const maxWealth = Math.max(...trace.yearly.flatMap((year) => trace.archetypes.flatMap(({id}) => [
    year[id].median, year[id].mean,
  ])));
  const yFor = (value: number) => BASELINE - value / Math.max(1, maxWealth) * 497;
  const endpoint = (id: typeof trace.archetypes[number]['id'], mode: ChartMode) => trace.yearly[trace.years][id][mode];
  const layout = (mode: ChartMode) => labelLayout(trace.archetypes.map(({id}) => ({id, y: yFor(endpoint(id, mode))})));
  const medianLabels = layout('median');
  const meanLabels = layout('mean');
  const series = trace.archetypes.map(({id, short, color}) => {
    const points = trace.yearly.map((year, i): Point => [
      X0 + (X1 - X0) * i / trace.years,
      yFor(year[id].median + (year[id].mean - year[id].median) * meanMix),
    ]);
    const result = meanMix < 0.5 ? 'median' : 'mean';
    return {
      id, short, color, points,
      dot: points[trace.years][1],
      label: (result === 'mean' ? meanLabels : medianLabels).get(id)!,
      value: endpoint(id, result),
    };
  });

  // Let the curves cross unobstructed while the labels trade places.
  const labelOpacity = Math.min(1, Math.abs(meanMix - 0.5) * 5 + 0.08);
  const average = mode === 'mean';
  return (
    <div style={{
      position: 'absolute', width: CHART_WIDTH, height: CHART_HEIGHT, top: 683, left: 36,
      opacity, transform: `translateY(${(1 - opacity) * 28}px)`,
      borderRadius: 38, overflow: 'hidden', boxSizing: 'border-box',
      background: 'linear-gradient(145deg, #24283af5, #101523fa 72%)',
      boxShadow: '0 24px 70px #08092185, inset 0 0 0 2px #f7e6bf36',
    }}>
      <svg width={CHART_WIDTH} height={CHART_HEIGHT} style={{position: 'absolute', inset: 0}}>
        <line x1={X0} x2={X1} y1={BASELINE} y2={BASELINE}
          stroke="#cdbac57d" strokeWidth={2} strokeDasharray="9 10" />
        <text x={X0} y={BASELINE + 41} fill="#e1d5df" fontSize={24} fontWeight={800}>$0 START</text>
        {series.map((line) => (
          <g key={line.id}>
            <path d={curve(line.points)} stroke={line.color} strokeWidth={9} fill="none" strokeLinecap="round" />
            <path d={`M ${X1} ${line.dot} C ${X1 + 18} ${line.dot}, ${X1 + 25} ${line.label}, ${X1 + 46} ${line.label}`}
              opacity={labelOpacity * 0.74} stroke={line.color} strokeWidth={2.2} fill="none" />
            <circle cx={X1} cy={line.dot} r={8} fill={line.color} stroke="#151a29" strokeWidth={2.5} />
          </g>
        ))}
      </svg>
      <div style={{
        ...pill, position: 'absolute', left: 32, top: 26, padding: '10px 19px',
        background: average ? '#ffdb91' : '#cce0ff', color: '#222033',
        fontSize: 28, letterSpacing: 1.1, boxShadow: 'none',
      }}>
        {average ? 'AVERAGE · MEAN' : 'MEDIAN · TYPICAL'}
      </div>
      {series.map((line) => (
        <div key={line.id} style={{
          position: 'absolute', top: line.label, left: X1 + 54, transform: 'translateY(-50%)',
          display: 'flex', alignItems: 'center', gap: 12, fontWeight: 900, fontSize: 36,
          color: line.color, opacity: labelOpacity, whiteSpace: 'nowrap',
        }}>
          {line.short}
          <span style={{
            background: line.color, color: '#151b29', borderRadius: 999,
            padding: '5px 13px', fontVariantNumeric: 'tabular-nums', fontSize: 34,
          }}>
            {careerMoney(line.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function CareerHUD({state, trace}: {state: CareerFrameState; trace: CareerTrace}) {
  const {caption, chart, hook, introLabel} = state;
  const age = caption?.age ?? 0;
  const scale = age < 3 ? 0.91 + age * 0.045 : 1 + 0.045 * Math.max(0, 1 - (age - 3) / 5);
  const chartShot = chart.opacity > 0;
  return (
    <AbsoluteFill style={{fontFamily: FONT, pointerEvents: 'none'}}>
      <AbsoluteFill style={{background: 'linear-gradient(#121a2f38, transparent 26%, transparent 68%, #10152757)'}} />
      <div style={{...pill, position: 'absolute', left: 36, top: 132, padding: '12px 19px', fontSize: 28, letterSpacing: 1.4}}>
        {[`YEAR ${state.year}`, ' / ', state.years].join('')}
      </div>
      {hook && (
        <div style={{
          ...pill, position: 'absolute', top: 130, left: 282, right: 124,
          textAlign: 'center', padding: '12px 16px', fontSize: 37, letterSpacing: -0.5,
          borderColor: '#f6c472', background: '#211d2b',
        }}>
          STARTUPS WIN ON AVERAGE?
        </div>
      )}
      <WealthChart chart={chart} trace={trace} />
      {introLabel && (
        <div style={{
          ...pill, position: 'absolute', left: '50%', top: 1018, transform: 'translateX(-50%)',
          textTransform: 'uppercase', fontSize: 34, letterSpacing: 1.6, padding: '12px 24px',
        }}>
          {introLabel}
        </div>
      )}
      {caption && (
        <div style={{
          position: 'absolute', left: 30, right: 118, top: chartShot ? 542 : state.shot === 'startup_lottery' ? 1474 : 1352, textAlign: 'center',
          color: caption.color, fontSize: 84, fontWeight: 900, letterSpacing: -1.5, lineHeight: 1.1,
          whiteSpace: 'nowrap', textTransform: 'uppercase', transform: `scale(${scale})`,
          paintOrder: 'stroke fill', WebkitTextStroke: '9px #11101d',
          textShadow: '0 12px 22px #090813a6',
        }}>
          {caption.word}
        </div>
      )}
    </AbsoluteFill>
  );
}
