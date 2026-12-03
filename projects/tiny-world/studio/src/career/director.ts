import {BIG_TECH_START_TC, HOP_YEARS} from '../../../career-sim.mjs';
import type {ArchetypeId, CareerTrace} from '../../../career-sim.mjs';
import type {
  CareerAudioCue, CareerFrameState, CareerManifest, CareerShot, CareerShotId, EngineerFrameState, Vec3,
} from './types';

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (n: number) => 1 - (1 - clamp(n)) ** 3;
const smooth = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const blend = (a: Vec3, b: Vec3, t: number): Vec3 => [
  lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t),
];

const normalize = (word: string) => word.toLowerCase().replace(/[^a-z0-9$ -]/g, '');

export const careerMoney = (value: number, precision = 2) => value >= 1e6
  ? `$${Number((value / 1e6).toFixed(precision))}M`
  : value >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`;

const voiceBeat = (shot: CareerShot, word: string, lead = 0) => {
  const match = shot.words.find((entry) => normalize(entry.word).startsWith(word));
  return match ? shot.startFrame + Math.max(0, match.startFrame - lead) : shot.endFrame;
};

const hopBeats = (shot: CareerShot) => ['two', 'raises', 'hopper'].map((word) => voiceBeat(shot, word, 2));
const failureBeat = (shot: CareerShot) => voiceBeat(shot, 'zero', 2);
const unicornBeat = (shot: CareerShot) => voiceBeat(shot, 'unicorn', 2);

const CAMERAS: Record<CareerShotId, {position: Vec3; lookAt: Vec3; fov: number; dof: number}> = {
  hook_paradox: {position: [0.8, 5.5, 17.3], lookAt: [0.05, 3.5, 0], fov: 78, dof: 0},
  archetypes_intro: {position: [-0.8, 2.45, 9.3], lookAt: [-0.3, 1.65, 2.25], fov: 62, dof: 0},
  hopper_vs_loyal: {position: [-4.6, 2.1, 7.3], lookAt: [-2.4, 1.17, 2.4], fov: 50, dof: 2.3},
  startup_lottery: {position: [6.35, 2.95, 8.3], lookAt: [4.05, 1.83, 1.3], fov: 58, dof: 3.15},
  median_vs_mean: {position: [6, 6.9, 15.8], lookAt: [0, 3.3, -0.5], fov: 57, dof: 0},
  payoff_verdict: {position: [3.7, 6.6, 15.3], lookAt: [0, 3.2, -0.4], fov: 57, dof: 0},
};

const INTRO_BEATS = ['loyal', 'hopper', 'startup', 'serial'] as const;

export function getCareerFrameState(trace: CareerTrace, frame: number, manifest: CareerManifest): CareerFrameState {
  const shot = manifest.shots.find(({startFrame, endFrame}) => frame >= startFrame && frame < endFrame)
    ?? manifest.shots[manifest.shots.length - 1];
  const elapsed = frame - shot.startFrame;
  const {id} = shot;
  const color = (arch: ArchetypeId) => trace.archetypes.find(({id}) => id === arch)!.color;
  const hops = id === 'hopper_vs_loyal' ? hopBeats(shot) : [];
  const completedHops = hops.filter((beat) => frame >= beat).length;
  const failureAge = id === 'startup_lottery' ? frame - failureBeat(shot) : -1;
  const unicornAge = id === 'startup_lottery' ? frame - unicornBeat(shot) : -1;
  const failure = failureAge >= 0 && unicornAge < 0;
  const unicorn = trace.summary.topUnicorn;
  const ipo = unicornAge >= 0 && unicorn !== null;
  const chartShot = id === 'median_vs_mean' || id === 'payoff_verdict';
  const sunset = chartShot || id === 'startup_lottery';

  const introIndex = id === 'archetypes_intro'
    ? INTRO_BEATS.filter((word) => frame >= voiceBeat(shot, word, 1)).length - 1 : -1;
  const introArchetype = INTRO_BEATS[introIndex];
  const introX = [-3.15, -1.05, 1.05, 3.15];
  const introAge = introArchetype ? frame - voiceBeat(shot, introArchetype, 1) : 0;
  const introFocus = introArchetype
    ? lerp(introX[introIndex - 1] ?? -0.3, introX[introIndex], ease(introAge / 22)) : -0.3;
  const hopProgress = hops.reduce((sum, beat) => sum + ease((frame - beat) / 26), 0);
  const hopperX = -2.95 + 2.1 * (1 - Math.cos(hopProgress * Math.PI)) / 2 + 0.43 * hopProgress;
  const hopper = trace.engineers.find(({id}) => id === trace.summary.heroHopperId);
  const firstHop = (amount: number) => Math.round((amount - BIG_TECH_START_TC) / 1000);
  // Select a real draw near the opening raise shown on the boulevard.
  const hopHero = trace.engineers.find((engineer) => engineer.archetype === 'hopper'
    && engineer.events.some((event) => event.type === 'hop' && event.year === HOP_YEARS[0]
      && firstHop(event.amount ?? 0) === 45)) ?? hopper;
  const firstRaise = (hopHero?.events.find((event) => event.type === 'hop')?.amount ?? BIG_TECH_START_TC)
    - BIG_TECH_START_TC;
  const hopAge = completedHops ? frame - hops[completedHops - 1] : -1;

  const failedEngineer = trace.engineers.find((engineer) => engineer.archetype === 'startup'
    && engineer.events.some((event) => event.type === 'fail'));
  const lineup = [
    {archetype: 'loyal', hero: trace.summary.heroLoyalId},
    {archetype: 'hopper', hero: hopHero?.id},
    {archetype: 'startup', hero: failure ? failedEngineer?.id : unicorn?.engineerId},
    {archetype: 'serial', hero: trace.engineers.find(({archetype}) => archetype === 'serial')?.id},
  ] as const;

  const engineers: EngineerFrameState[] = lineup.map(({archetype, hero}, index) => {
    const lottery = id === 'startup_lottery' && archetype === 'startup';
    const hopping = id === 'hopper_vs_loyal' && archetype === 'hopper';
    const walking = id !== 'archetypes_intro' && !lottery;
    const stride = walking ? frame * (hopping ? 0.36 : 0.22) + index * 2.3 : 0;
    let x = [-4.15, -1.65, 3.65, 5.35][index] + (walking ? Math.sin(frame / 53 + index) * 0.48 : 0);
    let z = 2.25 + 0.22 * Math.sin(frame / 33 + index);
    if (hopping) {
      x = hopperX;
      z = 2.9;
    }
    if (id === 'archetypes_intro') {
      x = introX[index];
      z = 2.8;
    }
    if (id === 'startup_lottery' && archetype === 'serial') x = 6.75;
    if (lottery) {
      x = 3.77;
      z = 2.35;
    }
    const callout = lottery && ipo ? `+${careerMoney(unicorn.payout, 1)} IPO!`
      : lottery && failure && failedEngineer ? '$0 WIPED'
      : hopping && completedHops === 1 && hopAge < 32 ? `+${careerMoney(firstRaise)} HOP` : undefined;
    const reaction = lottery && ipo ? Math.sin(Math.PI * smooth(unicornAge / 20))
      : lottery && failure ? -smooth(failureAge / 9)
      : callout ? Math.sin(Math.PI * smooth(hopAge / 22)) : 0;
    return {
      id: hero ?? archetype, archetype, color: color(archetype), position: [x, 0.14, z],
      facing: hopping ? 0.6 - Math.sin(hopProgress * Math.PI) * 0.65 : lottery ? 0.31 : index % 2 ? -0.28 : 0.3,
      stride, reaction, callout,
    };
  });

  const base = CAMERAS[id];
  let position = base.position;
  let lookAt = base.lookAt;
  let focus = lookAt;
  let roll = 0;
  if (id === 'archetypes_intro') {
    position = [introFocus * 0.77, 2.45, 9.3 - ease(elapsed / 35) * 1.55];
    lookAt = [introFocus * 0.82, 1.65, 2.25];
    if (introIndex >= 0 && frame >= voiceBeat(shot, 'thirty')) {
      const reveal = ease((frame - voiceBeat(shot, 'thirty')) / 27);
      position = blend(position, [0.1, 2.7, 10.1], reveal);
      lookAt = blend(lookAt, [0, 1.65, 2.35], reveal);
    }
  } else if (id === 'hopper_vs_loyal') {
    const loyal = ease((frame - voiceBeat(shot, 'loyal', 2)) / 30);
    position = blend([hopperX - 1.35, 2.15, 7.3], [-5.1, 2.25, 7.5], loyal);
    lookAt = blend([hopperX, 1.17, 2.75], engineers[0].position, loyal);
    lookAt[1] = 1.22;
    focus = lookAt;
  } else if (id === 'startup_lottery') {
    const punch = ease(unicornAge / 21);
    position = blend(position, [5.85, 2.68, 7.6], punch);
    lookAt = blend(lookAt, [4.08, 1.83, 1.35], punch);
    focus = [3.77, 1.56, 2.35];
    if (ipo) {
      const kick = unicornAge < 7 ? Math.cos(unicornAge * 1.25) * (1 - unicornAge / 7) ** 2 : 0;
      roll = (3.5 + 2.4 * kick) * Math.PI / 180;
    }
  }

  // Local easing adds parallax during beats. The asymptotic dolly keeps even
  // the longest establishing shot moving without overrunning the subject.
  const creep = 0.24 * (1 - Math.exp(-elapsed / 116));
  position = blend(position, lookAt, creep);
  const direction = lookAt.map((v, i) => v - position[i]);
  const focusDistance = focus.reduce((dot, v, i) => dot + (v - position[i]) * direction[i], 0)
    / Math.hypot(...direction);

  const word = [...shot.words].reverse().find((w) => elapsed >= w.startFrame && elapsed < w.endFrame);
  const spoken = word?.word.split(' ') ?? [];
  const wordProgress = word ? (elapsed - word.startFrame) / Math.max(1, word.endFrame - word.startFrame) : 0;
  const chunk = Math.floor(wordProgress * spoken.length);
  const wordKey = normalize(word?.word ?? '');
  let captionColor = '#fff5dd';
  if (/lost|zero|last|stalls|wiped/.test(wordKey)) captionColor = '#ff927d';
  else if (/unicorn|wealth|raises|highest|winner|^\$10/.test(wordKey)) captionColor = '#e0ff7c';
  else if (/serial/.test(wordKey)) captionColor = color('serial');
  else if (/hopper|hopping|^hop$/.test(wordKey)) captionColor = color(introArchetype === 'serial' ? 'serial' : 'hopper');
  else if (/loyal/.test(wordKey)) captionColor = color('loyal');
  else if (/startup|bet/.test(wordKey)) captionColor = color(introArchetype === 'serial' ? 'serial' : 'startup');

  const averageAt = voiceBeat(shot, 'average', 2);
  const middleAt = voiceBeat(shot, 'middle', 2);
  const meanAt = voiceBeat(shot, 'mean', 2);
  const meanMix = id === 'median_vs_mean'
    ? smooth((frame - averageAt) / 18) * (1 - smooth((frame - middleAt) / 18))
    : id === 'payoff_verdict' ? smooth((frame - meanAt) / 18) : 0;
  const mode = id === 'median_vs_mean' && frame >= averageAt && frame < middleAt
    || id === 'payoff_verdict' && frame >= meanAt ? 'mean' : 'median';

  let year = trace.years;
  if (id === 'archetypes_intro') year = 1;
  if (id === 'hopper_vs_loyal' && frame < voiceBeat(shot, '$1')) year = HOP_YEARS[completedHops - 1] ?? 1;
  if (id === 'startup_lottery') year = ipo ? unicorn.year
    : failure ? failedEngineer?.events.find(({type}) => type === 'fail')?.year ?? 4 : 1;

  return {
    shot: id, camera: {position, lookAt, fov: base.fov, roll, dofStrength: base.dof, focusDistance},
    engineers, year, years: trace.years, sunset,
    introLabel: introArchetype && frame < voiceBeat(shot, 'thirty')
      ? trace.archetypes.find(({id}) => id === introArchetype)?.label : undefined,
    hook: id === 'hook_paradox' || id === 'payoff_verdict',
    caption: word ? {
      word: spoken[chunk], color: captionColor,
      age: (wordProgress * spoken.length - chunk) * (word.endFrame - word.startFrame) / spoken.length,
    } : undefined,
    ipoSign: ipo ? `IPO +${careerMoney(unicorn.payout, 1)}!` : undefined,
    chart: {mode, meanMix, opacity: id === 'payoff_verdict' ? 1 : chartShot ? ease((elapsed + 1) / 19) : 0},
  };
}

export function getCareerAudioCues(trace: CareerTrace, manifest: CareerManifest): CareerAudioCue[] {
  const cues: CareerAudioCue[] = [];
  for (const shot of manifest.shots) {
    const add = (kind: 'whoosh' | 'pop' | 'soldout' | 'chime' | 'tick', frame: number, volume: number) => {
      if (frame < shot.endFrame) cues.push({id: `${shot.id}-${kind}-${frame}`, frame, src: `audio/sfx/${kind}.wav`, volume});
    };
    if (shot.startFrame > 0) add('whoosh', shot.startFrame, 0.11);
    if (shot.id === 'archetypes_intro') {
      for (const word of INTRO_BEATS) add('pop', voiceBeat(shot, word, 1), 0.12);
    }
    if (shot.id === 'hopper_vs_loyal') {
      for (const beat of hopBeats(shot)) add('tick', beat, 0.16);
      add('chime', voiceBeat(shot, '$1', 1), 0.15);
    }
    if (shot.id === 'startup_lottery') {
      if (trace.summary.failureRateStartup > 0) add('soldout', failureBeat(shot), 0.17);
      if (trace.summary.topUnicorn) add('chime', unicornBeat(shot), 0.3);
    }
    if (shot.id === 'median_vs_mean') {
      add('whoosh', voiceBeat(shot, 'average', 2), 0.18);
      add('tick', voiceBeat(shot, 'middle', 2), 0.18);
    }
    if (shot.id === 'payoff_verdict') add('chime', voiceBeat(shot, 'mean', 2), 0.17);
  }
  return cues.sort((a, b) => a.frame - b.frame);
}
