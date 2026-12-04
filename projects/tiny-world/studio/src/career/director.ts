import {LOYALTY_TAX_YEAR} from '../../../career-sim.mjs';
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

const LOYAL_FOCAL_Z = 2.43;
// The hopper crosses eastbound behind the loyal engineer during the mug gag.
const EASTBOUND_PASS_Z = 1.59;

export const careerMoney = (value: number, precision = 2) => value >= 1e6
  ? `$${Number((value / 1e6).toFixed(precision))}M`
  : value >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`;

const voiceBeat = (shot: CareerShot, word: string, lead = 2) => {
  const match = shot.words.find((entry) => normalize(entry.word) === word);
  return match ? shot.startFrame + Math.max(0, match.startFrame - lead) : shot.endFrame;
};

const CAMERAS: Record<CareerShotId, {position: Vec3; lookAt: Vec3; fov: number; dof: number}> = {
  hook_paradox: {position: [0.58, 5.9, 15.9], lookAt: [0, 3.2, 0.9], fov: 72, dof: 0},
  meet_loyal: {position: [-3.3, 1.73, 6.05], lookAt: [-4.02, 1.37, 2.35], fov: 39, dof: 2},
  meet_hopper: {position: [0.62, 1.84, 6.95], lookAt: [0, 1.38, 2.65], fov: 44, dof: 2},
  meet_startup: {position: [4.85, 1.86, 6.25], lookAt: [4.08, 1.41, 2.35], fov: 40, dof: 2},
  gag_loyalty_tax: {position: [-4.3, 2.09, 8.65], lookAt: [-4.2, 1.45, 2.42], fov: 52, dof: 1.65},
  gag_startup_wipeout: {position: [4.64, 1.79, 6.4], lookAt: [4.13, 1.26, 2.35], fov: 43, dof: 2},
  unicorn_jackpot: {position: [4.95, 2.86, 8.3], lookAt: [4.15, 2.03, 1.23], fov: 49, dof: 0},
  final_verdict: {position: [3.7, 6.6, 15.3], lookAt: [0, 3.2, -0.4], fov: 57, dof: 0},
};

const SFX = {
  hook_paradox: [['chime', 'yacht', 0.19], ['soldout', 'missed', 0.13]],
  meet_loyal: [['pop', 'loyal', 0.14]],
  meet_hopper: [['pop', 'job-hopper', 0.15], ['tick', 'walks', 0.18], ['chime', 'bonus', 0.24]],
  meet_startup: [['pop', 'startup', 0.14], ['chime', 'grant', 0.16]],
  gag_loyalty_tax: [['tick', 'gray', 0.15], ['pop', 'mug', 0.16], ['chime', 'bonus', 0.22]],
  gag_startup_wipeout: [['soldout', 'cash', 0.21], ['pop', 'box', 0.12]],
  unicorn_jackpot: [['chime', 'hits', 0.29], ['whoosh', 'hits', 0.26], ['chime', 'million', 0.21]],
  final_verdict: [['whoosh', 'scoreboard', 0.18], ['chime', 'dock', 0.19]],
} as const;

export function getCareerFrameState(trace: CareerTrace, frame: number, manifest: CareerManifest): CareerFrameState {
  const shot = manifest.shots.find(({startFrame, endFrame}) => frame >= startFrame && frame < endFrame)
    ?? manifest.shots[manifest.shots.length - 1];
  const elapsed = frame - shot.startFrame;
  const {id} = shot;
  const beat = (word: string) => voiceBeat(shot, word);
  const wipeout = id === 'gag_startup_wipeout';
  const jackpot = id === 'unicorn_jackpot';
  const verdict = id === 'final_verdict';
  const wide = id === 'hook_paradox' || verdict;
  const loyaltyGag = id === 'gag_loyalty_tax';
  const unicorn = trace.summary.topUnicorn;
  const impactAge = frame - (wipeout ? beat('cash') : jackpot ? beat('hits') : shot.endFrame);
  const broke = wipeout && impactAge >= 0;
  const ipo = jackpot && impactAge >= 0 && unicorn !== null;
  const aged = loyaltyGag && frame >= beat('gray');
  const {hops} = trace.summary;
  const bonus = careerMoney((loyaltyGag ? hops.find(({year}) => year === LOYALTY_TAX_YEAR)! : hops[0]).bonus);
  const bonusBeat = beat('bonus');
  const hopperMeet = id === 'meet_hopper';
  const hopperCrossing = smooth((frame - beat('walks')) / 74);
  const stroll = smooth((elapsed - 74) / 112);
  const yearByShot: Record<CareerShotId, number> = {
    hook_paradox: frame >= beat('eight') ? trace.years : 1,
    meet_loyal: 1,
    meet_hopper: frame >= beat('walks') ? hops[0].year : 1,
    meet_startup: 1,
    gag_loyalty_tax: LOYALTY_TAX_YEAR,
    gag_startup_wipeout: LOYALTY_TAX_YEAR,
    unicorn_jackpot: unicorn?.year ?? trace.years,
    final_verdict: trace.years,
  };
  const year = yearByShot[id];

  const engineer = (archetype: ArchetypeId, fields: Partial<EngineerFrameState>): EngineerFrameState => ({
    id: archetype, archetype,
    color: trace.archetypes.find((entry) => entry.id === archetype)!.color,
    position: [0, 0.14, 2.35], facing: 0, stride: 0, reaction: 0, visualState: 'fresh', prop: 'none',
    ...fields,
  });
  const loyal = engineer('loyal', {
    id: trace.summary.heroLoyalId,
    position: [loyaltyGag ? -4.43 : -4.08 + (wide ? Math.sin(frame / 42) * 0.32 : 0), 0.14, LOYAL_FOCAL_Z],
    facing: loyaltyGag ? 0.23 : 0.15,
    stride: wide ? frame * 0.19 + 1 : 0,
    visualState: aged || verdict ? 'aged' : 'fresh',
    reaction: aged ? -smooth((frame - beat('gray')) / 14) : verdict ? -1 : 0,
    prop: 'mug',
    propLabel: aged ? `${year}-YR MUG` : undefined,
    callout: loyaltyGag && frame >= beat('mug') ? `${year}-YR MUG...` : undefined,
  });
  const hopper = engineer('hopper', {
    id: trace.summary.heroHopperId,
    position: [
      hopperMeet ? lerp(-4.04, -0.06, hopperCrossing)
        : loyaltyGag ? lerp(-5.4, -1.93, stroll) : -0.45 + Math.sin(frame / 40) * 0.6,
      0.14, loyaltyGag ? EASTBOUND_PASS_Z : 2.65,
    ],
    facing: hopperMeet ? 0.2 + 0.54 * Math.sin(Math.PI * hopperCrossing)
      : loyaltyGag ? 0.39 + 0.28 * Math.sin(stroll * Math.PI) : -0.12,
    stride: frame * (hopperMeet || loyaltyGag ? 0.32 : 0.23),
    visualState: 'rich',
    prop: loyaltyGag || (hopperMeet && frame >= bonusBeat) ? 'bonus_bag' : 'none',
    propLabel: `+${bonus}`,
    reaction: hopperMeet ? Math.sin(Math.PI * smooth((frame - bonusBeat) / 22)) * 0.54 : 0,
    callout: hopperMeet && frame >= bonusBeat ? `+${bonus} BONUS`
      : loyaltyGag && frame >= bonusBeat ? `+${bonus}!` : undefined,
  });
  const startup = engineer('startup', {
    id: (jackpot ? trace.summary.heroUnicornId : trace.summary.heroBrokeStartupId) ?? 'startup',
    position: [3.89 + (wide ? Math.sin(frame / 51) * 0.38 : 0), 0.14, 2.4],
    facing: wipeout ? 0.12 : 0.27,
    stride: wide ? frame * 0.23 + 3 : 0,
    visualState: ipo ? 'unicorn' : broke ? 'broke' : 'fresh',
    prop: ipo ? 'cash_burst' : broke ? 'worthless_box' : 'equity_paper',
    reaction: broke ? -smooth((impactAge + 6) / 13)
      : ipo ? Math.sin(Math.PI * smooth(impactAge / 31)) * 0.9 + Math.max(0, Math.sin(impactAge / 8)) * 0.16
      : 0,
    callout: broke ? '$0 PAPER' : undefined,
  });

  const base = CAMERAS[id];
  let {position, lookAt} = base;
  let focus: Vec3 = [startup.position[0], broke ? 1.37 : 1.64, startup.position[2] + 0.26];
  const focusOn = ({position: [x, , z]}: EngineerFrameState): Vec3 => [x, 1.59, z + 0.25];
  if (hopperMeet) {
    const x = hopper.position[0];
    position = [x + base.position[0], base.position[1], base.position[2]];
    lookAt = [x + base.lookAt[0], base.lookAt[1], base.lookAt[2]];
    focus = focusOn(hopper);
  } else if (loyaltyGag) {
    position = [position[0] + stroll * 1.10, position[1], position[2] + stroll * 0.6];
    lookAt = [lookAt[0] + stroll * 1.03, lookAt[1], lookAt[2]];
    focus = [lookAt[0], 1.45, 2.83];
  } else if (id === 'meet_loyal') {
    focus = focusOn(loyal);
  }

  const kick = ipo && impactAge < 7 ? Math.cos(impactAge * 1.25) * (1 - impactAge / 7) ** 2 : 0;
  const roll = jackpot ? (3.5 + 2.4 * kick) * Math.PI / 180 : 0;
  // Ease toward the subject throughout each shot, with an extra push on the IPO.
  const creep = 0.24 * (1 - Math.exp(-elapsed / 116)) + (ipo ? ease(impactAge / 25) * 0.045 : 0);
  position = blend(position, lookAt, creep);
  const direction = lookAt.map((v, i) => v - position[i]);
  const focusDistance = focus.reduce((dot, v, i) => dot + (v - position[i]) * direction[i], 0)
    / Math.hypot(...direction);

  const word = shot.words.find((entry) => elapsed >= entry.startFrame && elapsed < entry.endFrame);
  const wordKey = normalize(word?.word ?? '');
  let captionColor = '#fff5dd';
  if (/dead|last|brutal|worthless|cost/.test(wordKey)) captionColor = '#ff927d';
  else if (/job-hopper|^hop|bonus|rich|raise/.test(wordKey)) captionColor = hopper.color;
  else if (/yacht|jackpot|million|lucky|public|^ipo$/.test(wordKey)) captionColor = '#ffdf86';
  else if (/loyal|lifer/.test(wordKey)) captionColor = loyal.color;
  else if (/startup|gambler|equity/.test(wordKey)) captionColor = startup.color;

  const introArchetype = id === 'meet_loyal' ? 'loyal' : hopperMeet ? 'hopper'
    : id === 'meet_startup' ? 'startup' : undefined;

  return {
    shot: id, frame, camera: {position, lookAt, fov: base.fov, roll, dofStrength: base.dof, focusDistance},
    engineers: wide ? [loyal, hopper, startup] : loyaltyGag ? [loyal, hopper]
      : hopperMeet ? [hopper] : id === 'meet_loyal' ? [loyal] : [startup],
    year, years: trace.years, sunset: wipeout || jackpot || verdict,
    intro: introArchetype ? {
      archetype: introArchetype,
      opacity: smooth(elapsed / 16) * smooth((shot.endFrame - 1 - frame) / 15),
    } : undefined,
    hook: id === 'hook_paradox',
    caption: word ? {word: word.word, color: captionColor, age: elapsed - word.startFrame} : undefined,
    loftSign: ipo ? 'ipo' : broke ? 'shutdown' : 'normal',
    ipoSign: ipo ? `IPO +${careerMoney(unicorn.payout, 1)}!` : undefined,
    impactAge,
    chart: {opacity: verdict ? smooth((frame - beat('scoreboard') + 18) / 34) : 0},
  };
}

export function getCareerAudioCues(manifest: CareerManifest): CareerAudioCue[] {
  return manifest.shots.flatMap((shot) => {
    const cue = (kind: string, frame: number, volume: number): CareerAudioCue => ({
      id: `${shot.id}-${kind}-${frame}`, frame, src: `audio/sfx/${kind}.wav`, volume,
    });
    const narrationCues = SFX[shot.id].map(([kind, word, volume]) => cue(kind, voiceBeat(shot, word), volume))
      .filter(({frame}) => frame < shot.endFrame);
    return shot.startFrame > 0 ? [cue('whoosh', shot.startFrame, 0.11), ...narrationCues] : narrationCues;
  });
}
