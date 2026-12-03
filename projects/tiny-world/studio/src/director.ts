/**
 * Tiny World · Coffee Street — deterministic video director.
 *
 * `getFrameState(world, frame)` is a pure function: the same world and frame
 * always produce the exact same frame description. There is no randomness, no
 * clock access and no mutation of the input world. The 3D scene and the 2D
 * overlay both read this single source of truth.
 *
 * World-space layout (must stay in sync with World3D.tsx):
 *   - ground plane at y = 0
 *   - shop buildings at x = -4.2 / 0 / +4.2, z = -1.2
 *   - counter / doorway at z = 0.6 (customers queue at z ≈ 0.75)
 *   - sidewalk band z = 1.6 … 2.4
 *   - road band z = 2.6 … 6.5
 *
 * Narrative clock (22 s @ 30 fps = 660 frames), six hard-cut shots:
 *   0 …  74  hook_in_media_res   Day 1 rush, wide low angle
 *  75 … 164  medium_moss        Moss & Mug medium orbit
 * 165 … 299  closeup_customer   hero hits SOLD OUT, diverts to Peach
 * 300 … 449  wide_crowd         time-lapse Days 2 → 5
 * 450 … 539  medium_peach       Days 6 → 7, Peach & Blue
 * 540 … 659  chart_payoff       Day 7 close, cash chart reveal
 */

import { DAYS, START_CASH, shops } from '../../simulation.mjs'
import type { SimEvent, ShopDecision, WorldTrace } from '../../simulation.mjs'
import { SHOP_X, VIDEO_DURATION_FRAMES, VIDEO_FPS } from './types'
import type {
  CameraSpec,
  CaptionTone,
  CaptionWordState,
  FrameState,
  ShopFrameState,
  ShotId,
  WalkerFrameState,
} from './types'

type ShopIndex = 0 | 1 | 2
type WalkerKind = WalkerFrameState['kind']
type WalkerMood = WalkerFrameState['mood']

const SHOP_COUNT = 3
/** Walkers enter/exit this far off both sides of the street. */
const STREET_EDGE = 13
/** Lane band of the sidewalk. */
const SIDEWALK_Z_MIN = 1.66
const SIDEWALK_Z_STEP = 0.11
const COUNTER_Z = 0.75
const SIDEWALK_WALK_Z = 2.05

const HERO_ID = 9001

// ---------------------------------------------------------------------------
// Shot table
// ---------------------------------------------------------------------------

type ShotWindow = { id: ShotId; start: number; end: number }

const SHOT_WINDOWS: readonly ShotWindow[] = [
  { id: 'hook_in_media_res', start: 0, end: 75 },
  { id: 'medium_moss', start: 75, end: 165 },
  { id: 'closeup_customer', start: 165, end: 300 },
  { id: 'wide_crowd', start: 300, end: 450 },
  { id: 'medium_peach', start: 450, end: 540 },
  { id: 'chart_payoff', start: 540, end: 660 },
]

const TOP_HOOKS: Record<ShotId, string | null> = {
  hook_in_media_res: 'BUSIEST SHOP = BROKE?',
  medium_moss: null,
  closeup_customer: null,
  wide_crowd: null,
  medium_peach: null,
  chart_payoff: 'BUSIEST SHOP = BROKE?',
}

const CROWD_BY_SHOT: Record<ShotId, number> = {
  hook_in_media_res: 30,
  medium_moss: 18,
  closeup_customer: 12,
  wide_crowd: 30,
  medium_peach: 20,
  chart_payoff: 14,
}

// ---------------------------------------------------------------------------
// Caption script (one highlighted word at a time)
// ---------------------------------------------------------------------------

type CaptionBeat = { word: string; tone: CaptionTone }

const CAPTION_PLANS: Record<ShotId, readonly CaptionBeat[]> = {
  hook_in_media_res: [
    { word: 'THE', tone: 'default' },
    { word: 'BUSIEST', tone: 'moss' },
    { word: 'COFFEE', tone: 'default' },
    { word: 'SHOP', tone: 'default' },
    { word: 'JUST', tone: 'default' },
    { word: 'WENT', tone: 'default' },
    { word: 'BROKE.', tone: 'loss' },
  ],
  medium_moss: [
    { word: 'MOSS', tone: 'moss' },
    { word: 'PRICED', tone: 'default' },
    { word: 'COFFEE', tone: 'default' },
    { word: 'AT', tone: 'default' },
    { word: '$4', tone: 'moss' },
    { word: 'AND', tone: 'default' },
    { word: 'PACKED', tone: 'default' },
    { word: 'THE', tone: 'default' },
    { word: 'LINE.', tone: 'default' },
  ],
  closeup_customer: [
    { word: 'ONE', tone: 'default' },
    { word: 'CUSTOMER', tone: 'default' },
    { word: 'HITS', tone: 'default' },
    { word: 'SOLD', tone: 'loss' },
    { word: 'OUT,', tone: 'loss' },
    { word: 'AND', tone: 'default' },
    { word: 'WALKS', tone: 'default' },
    { word: 'TO', tone: 'default' },
    { word: 'PEACH', tone: 'peach' },
    { word: 'FOR', tone: 'default' },
    { word: '$6.', tone: 'peach' },
  ],
  wide_crowd: [
    { word: 'ZOOM', tone: 'default' },
    { word: 'OUT:', tone: 'default' },
    { word: 'HUNDREDS', tone: 'default' },
    { word: 'OF', tone: 'default' },
    { word: 'CUSTOMERS.', tone: 'default' },
    { word: 'EVERY', tone: 'default' },
    { word: 'DAY.', tone: 'default' },
    { word: 'SAME', tone: 'default' },
    { word: 'TRAP.', tone: 'loss' },
  ],
  medium_peach: [
    { word: 'RENT', tone: 'loss' },
    { word: 'IS', tone: 'default' },
    { word: '$230', tone: 'loss' },
    { word: 'A', tone: 'default' },
    { word: 'DAY.', tone: 'default' },
    { word: 'LOW', tone: 'default' },
    { word: 'MARGINS', tone: 'default' },
    { word: 'BLEED', tone: 'loss' },
    { word: 'CASH.', tone: 'default' },
  ],
  chart_payoff: [
    { word: 'MOSS', tone: 'moss' },
    { word: 'SOLD', tone: 'default' },
    { word: 'THE', tone: 'default' },
    { word: 'MOST—', tone: 'profit' },
    { word: 'AND', tone: 'default' },
    { word: 'LOST', tone: 'loss' },
    { word: 'MONEY.', tone: 'loss' },
    { word: 'WAIT—', tone: 'default' },
    { word: 'WHY', tone: 'default' },
    { word: 'DID', tone: 'default' },
  ],
}

// ---------------------------------------------------------------------------
// Small deterministic helpers
// ---------------------------------------------------------------------------

const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t

const fract = (value: number): number => value - Math.floor(value)

const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

/** Deterministic 32-bit integer hash (no `Math.random()` anywhere). */
function hash32(value: number): number {
  let h = value >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  h = Math.imul(h, 0x846ca68b)
  h ^= h >>> 16
  return h >>> 0
}

// ---------------------------------------------------------------------------
// Shot / timeline
// ---------------------------------------------------------------------------

function findShot(frame: number): ShotWindow {
  for (const window of SHOT_WINDOWS) {
    if (frame < window.end) return window
  }
  return SHOT_WINDOWS[SHOT_WINDOWS.length - 1]
}

function shotProgress(frame: number, window: ShotWindow): number {
  const last = window.end - 1
  if (last <= window.start) return 0
  return clamp((frame - window.start) / (last - window.start), 0, 1)
}

/**
 * Day + intra-day progress for each shot. All values are honest fractions of
 * the simulation clock, so shop state, cash and walkers always agree.
 */
function timeline(shot: ShotId, local: number): { day: number; dayProgress: number } {
  switch (shot) {
    case 'hook_in_media_res':
      // In media res: the Day 1 rush is already underway.
      return { day: 1, dayProgress: lerp(0.55, 0.95, local) }
    case 'medium_moss':
      return { day: 1, dayProgress: lerp(0.2, 0.95, local) }
    case 'closeup_customer':
      return { day: 2, dayProgress: lerp(0.12, 0.62, local) }
    case 'wide_crowd': {
      // Days 2 → 5 flow past in one elevated sweep.
      const absolute = lerp(2.15, 5.5, local)
      const day = clamp(Math.floor(absolute), 1, DAYS)
      return { day, dayProgress: clamp(absolute - day, 0, 1) }
    }
    case 'medium_peach': {
      // Days 6 → 7, settling just before the final close.
      const absolute = lerp(6.1, 7.9, local)
      const day = clamp(Math.floor(absolute), 1, DAYS)
      return { day, dayProgress: clamp(absolute - day, 0, 1) }
    }
    case 'chart_payoff':
      return { day: DAYS, dayProgress: 1 }
  }
}

// ---------------------------------------------------------------------------
// Simulation reads
// ---------------------------------------------------------------------------

type DayContext = {
  decisions: ShopDecision[]
  prices: number[]
  cups: number[]
  visitors: number
  saleProgress: [number[], number[], number[]]
}

const DEFAULT_DECISIONS: readonly ShopDecision[] = [
  { price: 4, cups: 0 },
  { price: 6, cups: 0 },
  { price: 8, cups: 0 },
]

function lastKnownDecisions(world: WorldTrace, day: number): ShopDecision[] {
  for (let d = day - 1; d >= 1; d--) {
    for (let index = world.events.length - 1; index >= 0; index--) {
      const event = world.events[index]
      if (event.type === 'open' && event.day === d) {
        return event.decisions.map((decision) => ({ ...decision }))
      }
    }
  }
  return DEFAULT_DECISIONS.map((decision) => ({ ...decision }))
}

function dayContext(world: WorldTrace, day: number): DayContext {
  const dayEvents: SimEvent[] = []
  for (const event of world.events) {
    if (event.day === day) dayEvents.push(event)
  }

  let total = 0
  for (const event of dayEvents) {
    if (event.type === 'sale' || event.type === 'walk') total++
  }

  const saleProgress: [number[], number[], number[]] = [[], [], []]
  let decisions: ShopDecision[] | null = null
  let visitors = 0
  let cursor = 0

  for (const event of dayEvents) {
    if (event.type === 'open') {
      decisions = event.decisions.map((decision) => ({ ...decision }))
      visitors = event.visitors
      continue
    }
    if (event.type !== 'sale' && event.type !== 'walk') continue
    cursor++
    const progress = cursor / Math.max(1, total)
    if (event.type === 'sale' && event.shop >= 0 && event.shop < SHOP_COUNT) {
      saleProgress[event.shop as ShopIndex].push(progress)
    }
  }

  const resolved = decisions ?? lastKnownDecisions(world, day)
  return {
    decisions: resolved,
    prices: resolved.map((decision) => decision.price),
    cups: resolved.map((decision) => decision.cups),
    visitors,
    saleProgress,
  }
}

function closeCash(world: WorldTrace, day: number): number[] | null {
  for (const event of world.events) {
    if (event.type === 'close' && event.day === day) {
      return event.results.map((result) => result.cash)
    }
  }
  return null
}

function startCashFor(world: WorldTrace, day: number, shop: ShopIndex): number {
  if (day <= 1) return START_CASH
  for (let d = day - 1; d >= 1; d--) {
    const cash = closeCash(world, d)
    if (cash && Number.isFinite(cash[shop])) return cash[shop]
  }
  return START_CASH
}

function liveCash(world: WorldTrace, day: number, dayProgress: number, shop: ShopIndex): number {
  const start = startCashFor(world, day, shop)
  const end = closeCash(world, day)?.[shop]
  if (end === undefined || !Number.isFinite(end)) return start
  return lerp(start, end, clamp(dayProgress, 0, 1))
}

/** Day-boundary cash points plus one linearly interpolated live point. */
function cashHistory(
  world: WorldTrace,
  day: number,
  dayProgress: number,
): [number[], number[], number[]] {
  const clampedDay = clamp(day, 1, DAYS)
  const history: [number[], number[], number[]] = [[], [], []]

  for (let shop = 0; shop < SHOP_COUNT; shop++) {
    const series = history[shop as ShopIndex]
    let last = START_CASH
    series.push(last)
    for (let d = 1; d < clampedDay; d++) {
      const cash = closeCash(world, d)
      if (cash && Number.isFinite(cash[shop])) last = cash[shop]
      series.push(last)
    }
    const end = closeCash(world, clampedDay)?.[shop]
    series.push(end === undefined ? last : lerp(last, end, clamp(dayProgress, 0, 1)))
  }

  return history
}

function soldBy(sales: readonly number[], dayProgress: number): number {
  let count = 0
  for (const progress of sales) {
    if (progress <= dayProgress) count++
  }
  return count
}

/** Fast decaying sale flash, 1 at the sale frame → 0 shortly after. */
function pulseAt(sales: readonly number[], dayProgress: number): number {
  // A closed day has no live register animation; avoid freezing a glow on screen.
  if (dayProgress >= 1 - 1e-9) return 0
  let pulse = 0
  for (const progress of sales) {
    if (progress <= dayProgress) {
      const decay = 1 - (dayProgress - progress) / 0.08
      if (decay > pulse) pulse = decay
    }
  }
  return clamp(pulse, 0, 1)
}

function dimmedFor(shot: ShotId, index: ShopIndex): boolean {
  switch (shot) {
    case 'medium_moss':
      return index !== 0
    case 'closeup_customer':
      return index === 2
    case 'medium_peach':
      return index === 0
    default:
      return false
  }
}

function buildShops(
  world: WorldTrace,
  context: DayContext,
  day: number,
  dayProgress: number,
  shot: ShotId,
): [ShopFrameState, ShopFrameState, ShopFrameState] {
  const progress = clamp(dayProgress, 0, 1)

  const build = (index: ShopIndex): ShopFrameState => {
    const shop = shops[index]
    const price = context.prices[index] ?? 0
    const cupsPrepared = context.cups[index] ?? 0
    const liveSold = soldBy(context.saleProgress[index], progress)
    let sold = liveSold
    let cupsLeft = Math.max(0, cupsPrepared - sold)

    // The close-up is a stylised "primer" beat: Moss & Mug has just flipped its
    // SOLD OUT sign, so the hero (and the crowd) visibly divert to Peach Press.
    if (shot === 'closeup_customer' && index === 0) {
      sold = cupsPrepared
      cupsLeft = 0
    }

    const start = startCashFor(world, day, index)
    const cash = liveCash(world, day, progress, index)

    return {
      index,
      id: shop.id,
      name: shop.name,
      agent: world.agents[index] ?? 'Agent',
      color: shop.color,
      x: SHOP_X[index],
      price,
      cupsPrepared,
      cupsLeft,
      sold,
      cash,
      dailyNet: cash - start,
      soldOut: cupsLeft === 0,
      dimmed: dimmedFor(shot, index),
      pulse: pulseAt(context.saleProgress[index], progress),
    }
  }

  return [build(0), build(1), build(2)]
}

// ---------------------------------------------------------------------------
// Crowd (deterministic, no Math.random)
// ---------------------------------------------------------------------------

const SHIRT_COLORS: readonly string[] = [
  '#f2c14e',
  '#7ac6a8',
  '#e58080',
  '#8ba3e8',
  '#e5a06a',
  '#b9a0e0',
  '#7fc9d8',
  '#d6d0c4',
  '#a8b86a',
  '#e08fb4',
]

const ALT_SHOP: readonly [ShopIndex, ShopIndex, ShopIndex] = [1, 2, 0]

function buildCrowd(
  world: WorldTrace,
  day: number,
  dayProgress: number,
  shopStates: [ShopFrameState, ShopFrameState, ShopFrameState],
  shot: ShotId,
): WalkerFrameState[] {
  const count = CROWD_BY_SHOT[shot]
  const clock = day + clamp(dayProgress, 0, 1)
  const walkers: WalkerFrameState[] = []

  for (let index = 0; index < count; index++) {
    const base = hash32((world.seed >>> 0) ^ Math.imul(index + 1, 0x9e3779b1))

    const direction = (base & 1) === 0 ? 1 : -1
    const lane = SIDEWALK_Z_MIN + ((base >>> 3) % 6) * SIDEWALK_Z_STEP
    // Near-uniform speeds keep the stratified spacing stable over a whole day.
    const speed = 1.22 + ((base >>> 6) % 3) * 0.02
    // Stratified per-walker phase slots (± a little jitter) so the crowd covers
    // the street evenly instead of clumping at any given frame.
    const jitter = ((base >>> 10) % 97) / 97
    const offset = fract((index + 0.5) / count + (jitter - 0.5) * (0.6 / count))
    const shirtColor = SHIRT_COLORS[(base >>> 22) % SHIRT_COLORS.length]

    const phase = fract(clock * speed + offset)
    const x = direction > 0
      ? -STREET_EDGE + 2 * STREET_EDGE * phase
      : STREET_EDGE - 2 * STREET_EDGE * phase

    let shopIndex = ((base >>> 16) % SHOP_COUNT) as ShopIndex
    let kind: WalkerKind = 'walk'
    let hasCup = false
    let mood: WalkerMood = 'neutral'

    // Roughly 60 % of the crowd intends to buy; the rest just passes through.
    if ((base >>> 13) % 10 < 6) {
      if (shopStates[shopIndex].cupsLeft > 0) {
        kind = 'sale'
        hasCup = true
        mood = 'happy'
      } else {
        const alternative = ALT_SHOP[shopIndex]
        if (shopStates[alternative].cupsLeft > 0) {
          kind = 'diverted'
          shopIndex = alternative
          hasCup = true
          mood = 'happy'
        } else {
          mood = 'sad'
        }
      }
    }

    walkers.push({
      id: index,
      x,
      y: 0,
      z: lane,
      facingY: direction > 0 ? Math.PI / 2 : -Math.PI / 2,
      kind,
      shopIndex,
      hasCup,
      mood,
      callout: null,
      calloutColor: shops[shopIndex].color,
      isHero: false,
      shirtColor,
    })
  }

  return walkers
}

// ---------------------------------------------------------------------------
// Hero customer (the "primer trick" close-up)
// ---------------------------------------------------------------------------

type HeroPose = {
  x: number
  y: number
  z: number
  facingY: number
  kind: WalkerKind
  shopIndex: ShopIndex
  hasCup: boolean
  mood: WalkerMood
  callout: string | null
  calloutColor: string
}

const HERO_START_X = -6.6
const HERO_APPROACH_END = 0.36
const HERO_SHOCK_END = 0.47
const HERO_TRAVEL_END = 0.8

const CALL_OUT_LOSS = '#ef4444'
const CALL_OUT_PROFIT = '#34d399'

function heroAt(local: number): HeroPose {
  const t = clamp(local, 0, 1)

  let x: number
  let y = 0
  let z: number
  let facingY: number
  let kind: WalkerKind = 'walk'
  let shopIndex: ShopIndex = 0
  let hasCup = false
  let mood: WalkerMood = 'neutral'
  let callout: string | null = null
  let calloutColor = CALL_OUT_LOSS

  if (t < HERO_APPROACH_END) {
    // Walk diagonally off the sidewalk up to the Moss & Mug counter.
    const u = easeInOutCubic(t / HERO_APPROACH_END)
    x = lerp(HERO_START_X, SHOP_X[0], u)
    z = lerp(SIDEWALK_WALK_Z, COUNTER_Z, u)
    facingY = Math.PI / 2
  } else if (t < HERO_SHOCK_END) {
    // SOLD OUT! — hop backwards, facing the camera.
    const u = clamp((t - HERO_APPROACH_END) / (HERO_SHOCK_END - HERO_APPROACH_END), 0, 1)
    x = SHOP_X[0]
    z = COUNTER_Z + 0.55 * easeInOutCubic(u)
    y = 0.35 * Math.sin(Math.PI * u)
    facingY = 0
    mood = 'shocked'
    callout = 'SOLD OUT!'
    calloutColor = CALL_OUT_LOSS
  } else if (t < HERO_TRAVEL_END) {
    // Visibly turn and walk across to Peach Press.
    const u = clamp((t - HERO_SHOCK_END) / (HERO_TRAVEL_END - HERO_SHOCK_END), 0, 1)
    const eased = easeInOutCubic(u)
    x = lerp(SHOP_X[0], SHOP_X[1], eased)
    z = lerp(COUNTER_Z + 0.55, COUNTER_Z, eased)
    facingY = Math.PI / 2
    kind = 'diverted'
    shopIndex = 1
  } else {
    // Buys the $6 cup at Peach Press.
    const u = clamp((t - HERO_TRAVEL_END) / (1 - HERO_TRAVEL_END), 0, 1)
    x = SHOP_X[1]
    z = COUNTER_Z
    y = 0.16 * Math.sin(Math.PI * clamp(u / 0.3, 0, 1))
    facingY = 0
    kind = 'sale'
    shopIndex = 1
    hasCup = true
    mood = 'happy'
    callout = '+$6'
    calloutColor = CALL_OUT_PROFIT
  }

  // Keep the SOLD OUT reaction on screen long enough to read.
  if (t >= HERO_APPROACH_END && t < 0.5) {
    callout = 'SOLD OUT!'
    calloutColor = CALL_OUT_LOSS
  }

  return { x, y, z, facingY, kind, shopIndex, hasCup, mood, callout, calloutColor }
}

function heroWalker(pose: HeroPose): WalkerFrameState {
  return {
    id: HERO_ID,
    x: pose.x,
    y: pose.y,
    z: pose.z,
    facingY: pose.facingY,
    kind: pose.kind,
    shopIndex: pose.shopIndex,
    hasCup: pose.hasCup,
    mood: pose.mood,
    callout: pose.callout,
    calloutColor: pose.calloutColor,
    isHero: true,
    shirtColor: '#f79009',
  }
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

function cameraFor(shot: ShotId, local: number, heroX: number, heroZ: number): CameraSpec {
  const t = easeInOutCubic(clamp(local, 0, 1))

  switch (shot) {
    case 'hook_in_media_res':
      return {
        position: [lerp(-6.2, -5.2, t), lerp(3.4, 3.2, t), lerp(7.8, 7.2, t)],
        lookAt: [-1.2, 1.0, -0.4],
        fov: 44,
      }
    case 'medium_moss':
      return {
        position: [lerp(-5.6, -2.6, t), lerp(2.5, 2.3, t), lerp(4.4, 4.2, t)],
        lookAt: [SHOP_X[0], 1.1, -0.8],
        fov: 40,
      }
    case 'closeup_customer':
      // Track the hero's X and Z so they stay centered with the shop awning & SOLD OUT sign behind them.
      return {
        position: [heroX - 0.5, 2.15, heroZ + 4.3],
        lookAt: [heroX, 1.15, heroZ - 0.8],
        fov: 42,
      }
    case 'wide_crowd':
      return {
        position: [lerp(0.0, 2.2, t), lerp(7.6, 6.8, t), lerp(11.2, 10.6, t)],
        lookAt: [0, 0.6, 0.2],
        fov: 44,
      }
    case 'medium_peach':
      return {
        position: [lerp(3.2, 1.4, t), lerp(3.0, 2.7, t), lerp(5.8, 5.2, t)],
        lookAt: [1.6, 1.0, -0.6],
        fov: 40,
      }
    case 'chart_payoff':
      return {
        position: [lerp(-1.2, 0.0, t), lerp(8.2, 8.8, t), lerp(12.2, 12.8, t)],
        lookAt: [0, 0.5, 0],
        fov: 46,
      }
  }
}

function chartFocusFor(shot: ShotId, local: number): number {
  switch (shot) {
    case 'wide_crowd':
      return 0.35
    case 'medium_peach':
      return 0.45
    case 'chart_payoff':
      return lerp(0.45, 1.0, easeInOutCubic(clamp(local, 0, 1)))
    default:
      return 0
  }
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

function captionFor(window: ShotWindow, frame: number): CaptionWordState | null {
  const plan = CAPTION_PLANS[window.id]
  if (plan.length === 0) return null

  const span = window.end - window.start
  for (let index = 0; index < plan.length; index++) {
    const start = window.start + Math.floor((index * span) / plan.length)
    const end = window.start + Math.floor(((index + 1) * span) / plan.length)
    const isLast = index === plan.length - 1
    if (frame < end || isLast) {
      const beat = plan[index]
      const progress = clamp((frame - start) / Math.max(1, end - start), 0, 1)
      return { word: beat.word, tone: beat.tone, wordProgress: progress }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function getFrameState(world: WorldTrace, frame: number, fps = VIDEO_FPS): FrameState {
  const safeFrame = Number.isFinite(frame) ? Math.floor(frame) : 0
  const clampedFrame = clamp(safeFrame, 0, VIDEO_DURATION_FRAMES - 1)
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : VIDEO_FPS

  const window = findShot(clampedFrame)
  const local = shotProgress(clampedFrame, window)
  const { day, dayProgress } = timeline(window.id, local)

  const hero = window.id === 'closeup_customer' ? heroAt(local) : null
  const camera = cameraFor(window.id, local, hero ? hero.x : 0, hero ? hero.z : 1.0)

  const context = dayContext(world, day)
  const shopStates = buildShops(world, context, day, dayProgress, window.id)
  const walkers = buildCrowd(world, day, dayProgress, shopStates, window.id)
  if (hero) walkers.push(heroWalker(hero))

  return {
    frame: clampedFrame,
    timeMs: (clampedFrame / safeFps) * 1000,
    day,
    dayProgress,
    shot: window.id,
    camera,
    topHook: TOP_HOOKS[window.id],
    shops: shopStates,
    walkers,
    cashHistory: cashHistory(world, day, dayProgress),
    chartFocus: chartFocusFor(window.id, local),
    caption: captionFor(window, clampedFrame),
  }
}
