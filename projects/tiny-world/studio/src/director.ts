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

import { DAILY_RENT, DAYS, START_CASH, shops } from '../../simulation.mjs'
import type { SimEvent, ShopDecision, WorldTrace } from '../../simulation.mjs'
import { SHOP_X, VIDEO_DURATION_FRAMES, VIDEO_FPS } from './types'
import type {
  ActiveThoughtState,
  AudioCue,
  CameraSpec,
  CaptionTone,
  CaptionWordState,
  FrameState,
  NarrationSegment,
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

const SHOP_SHORT_NAMES: readonly [string, string, string] = ['MOSS', 'PEACH', 'BLUE']
const SHOP_TONES: readonly [CaptionTone, CaptionTone, CaptionTone] = ['moss', 'peach', 'blue']

/** Agents that the hand-written `demo()` trace ships with. */
export const DEFAULT_AGENTS: readonly string[] = ['Volume', 'Adaptive', 'Premium']

/**
 * Clean, viewer-facing model label for an agent string.
 *
 * `anthropic/claude-sonnet-5.5` -> `Claude`, `openai/gpt-6.2-sol` -> `GPT`,
 * `google/gemini-3.8-flash` -> `Gemini`. Any other string falls back to its last
 * path segment (so `openrouter/~deepseek/deepseek-flash` -> `deepseek-flash`).
 */
export function shortAgentLabel(agent: string): string {
  const raw = typeof agent === 'string' ? agent.trim() : ''
  if (!raw) return 'Agent'

  const segment = raw.split('/').filter((part) => part.length > 0).pop() ?? raw
  const bare = segment.replace(/^~+/, '')
  const lower = bare.toLowerCase()

  if (lower.startsWith('claude')) return 'Claude'
  if (lower.startsWith('gpt') || lower.startsWith('chatgpt')) return 'GPT'
  if (lower.startsWith('gemini')) return 'Gemini'

  return segment
}

/**
 * True when a trace was produced by LLM agents instead of the canned demo
 * personas — either the model slugs contain a provider path, or the agent list
 * simply is not the default `['Volume', 'Adaptive', 'Premium']`.
 */
export function isLlmTrace(world: WorldTrace): boolean {
  const agents = Array.isArray(world?.agents) ? world.agents : []
  if (agents.some((agent) => typeof agent === 'string' && agent.includes('/'))) return true
  if (agents.length !== DEFAULT_AGENTS.length) return agents.length > 0
  return agents.some((agent, index) => agent !== DEFAULT_AGENTS[index])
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
// Data-driven story summary & captions (strictly honest to the world trace)
// ---------------------------------------------------------------------------

type CaptionBeat = { word: string; tone: CaptionTone }

type WorldSummary = {
  totalSold: [number, number, number]
  finalCash: [number, number, number]
  net: [number, number, number]
  busiestIndex: ShopIndex
  winnerIndex: ShopIndex
  day1Prices: [number, number, number]
  day2Prices: [number, number, number]
  /** Lowest price any shop charged on any day (the bottom of the price war). */
  minPrice: number
  /** Every shop finished below its starting cash. */
  allLost: boolean
  /** Trace came from LLM agents rather than the demo personas. */
  llm: boolean
  /** Viewer-facing name per shop: model label for LLM traces, shop name otherwise. */
  labels: [string, string, string]
}

function summarizeWorld(world: WorldTrace): WorldSummary {
  const totalSold: [number, number, number] = [0, 0, 0]
  const finalCash: [number, number, number] = [
    world.cash[0] ?? START_CASH,
    world.cash[1] ?? START_CASH,
    world.cash[2] ?? START_CASH,
  ]
  const day1Prices: [number, number, number] = [3, 6, 7]
  const day2Prices: [number, number, number] = [3, 6, 7]
  let minPrice = Number.POSITIVE_INFINITY

  for (const event of world.events) {
    if (event.type === 'open') {
      for (const decision of event.decisions) {
        const price = decision?.price
        if (Number.isFinite(price) && price < minPrice) minPrice = price
      }
      if (event.day === 1) {
        for (let i = 0; i < SHOP_COUNT; i++) {
          day1Prices[i] = event.decisions[i]?.price ?? day1Prices[i]
        }
      } else if (event.day === 2) {
        for (let i = 0; i < SHOP_COUNT; i++) {
          day2Prices[i] = event.decisions[i]?.price ?? day2Prices[i]
        }
      }
    } else if (event.type === 'close') {
      for (let i = 0; i < SHOP_COUNT; i++) {
        totalSold[i] += event.results[i]?.sold ?? 0
        if (Number.isFinite(event.results[i]?.cash)) {
          finalCash[i] = event.results[i].cash
        }
      }
    }
  }

  const net: [number, number, number] = [
    finalCash[0] - START_CASH,
    finalCash[1] - START_CASH,
    finalCash[2] - START_CASH,
  ]

  let busiestIndex: ShopIndex = 0
  let winnerIndex: ShopIndex = 0
  for (let i = 1; i < SHOP_COUNT; i++) {
    const idx = i as ShopIndex
    if (totalSold[idx] > totalSold[busiestIndex]) busiestIndex = idx
    if (finalCash[idx] > finalCash[winnerIndex]) winnerIndex = idx
  }

  const allLost = net.every((value) => value < 0)
  const llm = isLlmTrace(world)
  const labels = [0, 1, 2].map((index) => {
    const agent = world.agents?.[index]
    return llm && typeof agent === 'string' && agent.trim().length > 0
      ? shortAgentLabel(agent)
      : SHOP_SHORT_NAMES[index]
  }) as [string, string, string]

  return {
    totalSold,
    finalCash,
    net,
    busiestIndex,
    winnerIndex,
    day1Prices,
    day2Prices,
    minPrice: Number.isFinite(minPrice) ? minPrice : 0,
    allLost,
    llm,
    labels,
  }
}

/** Shop indices ordered by how they finished, best cash first. */
function finishingOrder(summary: WorldSummary): [ShopIndex, ShopIndex, ShopIndex] {
  const indices: ShopIndex[] = [0, 1, 2]
  indices.sort((a, b) => summary.net[b] - summary.net[a] || a - b)
  return indices as [ShopIndex, ShopIndex, ShopIndex]
}

function formatDollar(amount: number): string {
  return `$${Math.round(Math.abs(amount)).toLocaleString('en-US')}`
}

/** Prices are integers 3–10 (see `validateDecision`); TTS reads words faster. */
const PRICE_WORDS: Record<number, string> = {
  3: 'three',
  4: 'four',
  5: 'five',
  6: 'six',
  7: 'seven',
  8: 'eight',
  9: 'nine',
  10: 'ten',
}

function spokenPrice(price: number): string {
  return PRICE_WORDS[price] ?? formatDollar(price)
}

/** "10 grand" reads faster than "$10,000" and stays exact for round cash. */
function spokenStartCash(): string {
  const thousands = START_CASH / 1000
  return Number.isInteger(thousands) ? `${thousands} grand` : formatDollar(START_CASH)
}

function formatSignedDollar(amount: number): string {
  return `${amount >= 0 ? '+' : '-'}${formatDollar(amount)}`
}

function topHookFor(shot: ShotId, summary: WorldSummary): string | null {
  if (shot !== 'hook_in_media_res' && shot !== 'chart_payoff') return null
  // Price-war branch: volume is irrelevant when every single shop finishes down.
  if (summary.allLost) return summary.llm ? '3 AIS GOT $10K. ALL 3 LOST.' : '3 SHOPS. ALL 3 LOST.'
  if (summary.net[summary.busiestIndex] < 0) return 'MOST CUPS, STILL LOST?'
  if (summary.winnerIndex !== summary.busiestIndex) return 'BUSIEST DIDN’T WIN?'
  return '3 SHOPS. 1 WINNER.'
}

function captionPlanFor(shot: ShotId, summary: WorldSummary): readonly CaptionBeat[] {
  if (summary.allLost) return allLostCaptionPlan(shot, summary)

  const busiest = summary.busiestIndex
  const winner = summary.winnerIndex
  const busiestName = SHOP_SHORT_NAMES[busiest]
  const winnerName = SHOP_SHORT_NAMES[winner]
  const busiestTone = SHOP_TONES[busiest]
  const winnerTone = SHOP_TONES[winner]
  const busiestNet = summary.net[busiest]
  const winnerNet = summary.net[winner]

  switch (shot) {
    case 'hook_in_media_res':
      if (busiestNet < 0) {
        return [
          { word: 'THE', tone: 'default' },
          { word: 'BUSIEST', tone: busiestTone },
          { word: 'SHOP', tone: 'default' },
          { word: 'ON', tone: 'default' },
          { word: 'THE', tone: 'default' },
          { word: 'STREET', tone: 'default' },
          { word: 'LOST', tone: 'loss' },
          { word: 'MONEY.', tone: 'loss' },
        ]
      }
      if (winner !== busiest) {
        return [
          { word: 'THE', tone: 'default' },
          { word: 'BUSIEST', tone: busiestTone },
          { word: 'SHOP', tone: 'default' },
          { word: 'DID', tone: 'default' },
          { word: 'NOT', tone: 'loss' },
          { word: 'WIN.', tone: 'loss' },
        ]
      }
      return [
        { word: 'THREE', tone: 'default' },
        { word: 'SHOPS.', tone: 'default' },
        { word: 'SEVEN', tone: 'default' },
        { word: 'DAYS.', tone: 'default' },
        { word: 'ONE', tone: winnerTone },
        { word: 'WINNER.', tone: 'profit' },
      ]

    case 'medium_moss':
      return [
        { word: 'MOSS', tone: 'moss' },
        { word: 'PRICED', tone: 'default' },
        { word: 'COFFEE', tone: 'default' },
        { word: 'AT', tone: 'default' },
        { word: `$${summary.day1Prices[0]}`, tone: 'moss' },
        { word: 'AND', tone: 'default' },
        { word: 'PACKED', tone: 'default' },
        { word: 'THE', tone: 'default' },
        { word: 'LINE.', tone: 'default' },
      ]

    case 'closeup_customer':
      return [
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
        { word: `$${summary.day2Prices[1]}.`, tone: 'peach' },
      ]

    case 'wide_crowd':
      return [
        { word: 'ZOOM', tone: 'default' },
        { word: 'OUT:', tone: 'default' },
        { word: 'HUNDREDS', tone: 'default' },
        { word: 'OF', tone: 'default' },
        { word: 'CUSTOMERS.', tone: 'default' },
        { word: 'EVERY', tone: 'default' },
        { word: 'DAY.', tone: 'default' },
        { word: 'SAME', tone: 'default' },
        { word: 'GAME.', tone: 'default' },
      ]

    case 'medium_peach':
      return [
        { word: 'RENT', tone: 'loss' },
        { word: 'IS', tone: 'default' },
        { word: `$${DAILY_RENT}`, tone: 'loss' },
        { word: 'A', tone: 'default' },
        { word: 'DAY.', tone: 'default' },
        { word: 'THIN', tone: 'default' },
        { word: 'MARGINS', tone: 'default' },
        { word: 'BLEED', tone: 'loss' },
        { word: 'CASH.', tone: 'default' },
      ]

    case 'chart_payoff':
      if (busiest !== winner && busiestNet < 0) {
        return [
          { word: busiestName, tone: busiestTone },
          { word: 'SOLD', tone: 'default' },
          { word: `${summary.totalSold[busiest]}—`, tone: busiestTone },
          { word: 'LOST', tone: 'loss' },
          { word: `${formatDollar(busiestNet)}.`, tone: 'loss' },
          { word: winnerName, tone: winnerTone },
          { word: 'WON', tone: winnerNet >= 0 ? 'profit' : 'default' },
          { word: `${formatSignedDollar(winnerNet)}!`, tone: winnerNet >= 0 ? 'profit' : 'loss' },
        ]
      }
      return [
        { word: winnerName, tone: winnerTone },
        { word: 'SOLD', tone: 'default' },
        { word: `${summary.totalSold[winner]}`, tone: winnerTone },
        { word: 'CUPS', tone: 'default' },
        { word: 'AND', tone: 'default' },
        { word: 'FINISHED', tone: 'default' },
        { word: `${formatSignedDollar(winnerNet)}!`, tone: winnerNet >= 0 ? 'profit' : 'loss' },
      ]
  }
}

/**
 * Price War / "all lost" beat: the whole street undercuts itself into the red.
 * Every number here comes straight from the trace (day-1 prices, the lowest
 * price ever charged, and the three real net cash differences).
 */
function allLostCaptionPlan(shot: ShotId, summary: WorldSummary): readonly CaptionBeat[] {
  const [best, second, worst] = finishingOrder(summary)
  const label = (index: ShopIndex): string => summary.labels[index].toUpperCase()
  const tone = (index: ShopIndex): CaptionTone => SHOP_TONES[index]
  const cashPunch = `$${Math.round(START_CASH / 1000)}K`

  switch (shot) {
    case 'hook_in_media_res':
      return [
        { word: 'THREE', tone: 'default' },
        { word: summary.llm ? 'AIS' : 'SHOPS', tone: 'default' },
        { word: 'GOT', tone: 'default' },
        { word: cashPunch, tone: 'default' },
        { word: 'ALL', tone: 'default' },
        { word: 'THREE', tone: 'default' },
        { word: 'LOST', tone: 'loss' },
        { word: 'MONEY.', tone: 'loss' },
      ]

    case 'medium_moss':
      return [
        { word: 'DAY', tone: 'default' },
        { word: '1', tone: 'default' },
        { word: 'OPENED', tone: 'default' },
        { word: 'CALM', tone: 'default' },
        { word: `$${summary.day1Prices[0]}`, tone: tone(0) },
        { word: `$${summary.day1Prices[1]}`, tone: tone(1) },
        { word: 'AND', tone: 'default' },
        { word: `$${summary.day1Prices[2]}.`, tone: tone(2) },
      ]

    case 'closeup_customer':
      return [
        { word: 'THEN', tone: 'default' },
        { word: 'THEY', tone: 'default' },
        { word: 'STARTED', tone: 'default' },
        { word: 'UNDERCUTTING', tone: 'loss' },
        { word: 'ALL', tone: 'default' },
        { word: 'THE', tone: 'default' },
        { word: 'WAY', tone: 'default' },
        { word: 'DOWN', tone: 'loss' },
        { word: 'TO', tone: 'default' },
        { word: `$${summary.minPrice}.`, tone: 'loss' },
      ]

    case 'wide_crowd':
      return [
        { word: 'EVERY', tone: 'default' },
        { word: 'DAY', tone: 'default' },
        { word: 'THIN', tone: 'default' },
        { word: 'MARGINS', tone: 'default' },
        { word: 'BLED', tone: 'loss' },
        { word: 'MORE', tone: 'loss' },
        { word: 'CASH.', tone: 'loss' },
      ]

    case 'medium_peach':
      return [
        { word: 'RENT', tone: 'loss' },
        { word: 'IS', tone: 'default' },
        { word: `$${DAILY_RENT}`, tone: 'loss' },
        { word: 'A', tone: 'default' },
        { word: 'DAY.', tone: 'default' },
        { word: 'NOBODY', tone: 'default' },
        { word: 'ESCAPED', tone: 'loss' },
        { word: 'THE', tone: 'default' },
        { word: 'PRICE', tone: 'loss' },
        { word: 'WAR.', tone: 'loss' },
      ]

    case 'chart_payoff':
      // Best finisher first, then the two who lost more — all three real nets.
      return [
        { word: label(best), tone: tone(best) },
        { word: 'LOST', tone: 'loss' },
        { word: `${formatDollar(summary.net[best])}`, tone: 'loss' },
        { word: label(second), tone: tone(second) },
        { word: `${formatDollar(summary.net[second])}`, tone: 'loss' },
        { word: label(worst), tone: tone(worst) },
        { word: `${formatDollar(summary.net[worst])}.`, tone: 'loss' },
      ]
  }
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
      thought: context.decisions[index]?.thought?.trim() || null,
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

function heroAt(local: number, peachPrice: number): HeroPose {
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
    callout = `+$${peachPrice}`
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

function activeThoughtFor(
  shot: ShotId,
  local: number,
  shopStates: [ShopFrameState, ShopFrameState, ShopFrameState],
): ActiveThoughtState | null {
  let targetIndex: ShopIndex | null = null
  let start = 0
  let end = 1

  if (shot === 'medium_moss') {
    targetIndex = 0
    start = 0.14
    end = 0.92
  } else if (shot === 'wide_crowd') {
    targetIndex = 2
    start = 0.24
    end = 0.82
  } else if (shot === 'medium_peach') {
    targetIndex = 1
    start = 0.12
    end = 0.9
  }

  if (targetIndex === null || local < start || local > end) return null
  const shop = shopStates[targetIndex]
  if (!shop.thought) return null

  const fadeWindow = 0.1
  const fadeIn = clamp((local - start) / fadeWindow, 0, 1)
  const fadeOut = clamp((end - local) / fadeWindow, 0, 1)
  const opacity = Math.min(fadeIn, fadeOut)
  if (opacity <= 0.01) return null

  return {
    shopIndex: targetIndex,
    name: shop.name,
    agent: shop.agent,
    color: shop.color,
    text: shop.thought,
    opacity,
  }
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

function captionFor(
  window: ShotWindow,
  frame: number,
  summary: WorldSummary,
): CaptionWordState | null {
  const plan = captionPlanFor(window.id, summary)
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

  const summary = summarizeWorld(world)
  const window = findShot(clampedFrame)
  const local = shotProgress(clampedFrame, window)
  const { day, dayProgress } = timeline(window.id, local)

  const hero = window.id === 'closeup_customer' ? heroAt(local, summary.day2Prices[1]) : null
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
    topHook: topHookFor(window.id, summary),
    shops: shopStates,
    walkers,
    cashHistory: cashHistory(world, day, dayProgress),
    chartFocus: chartFocusFor(window.id, local),
    caption: captionFor(window, clampedFrame, summary),
    activeThought: activeThoughtFor(window.id, local, shopStates),
  }
}

// ---------------------------------------------------------------------------
// Audio cues (deterministic micro-SFX) & narration
// ---------------------------------------------------------------------------

const SFX_SRC = {
  whoosh: 'audio/sfx/whoosh.wav',
  pop: 'audio/sfx/pop.wav',
  soldout: 'audio/sfx/soldout.wav',
  chime: 'audio/sfx/chime.wav',
  tick: 'audio/sfx/tick.wav',
} as const

function localToFrame(window: ShotWindow, local: number): number {
  return window.start + Math.round(local * (window.end - 1 - window.start))
}

/** Sales inside a shot's visible day-window, mapped to frames, then thinned. */
function purchaseBeatFrames(world: WorldTrace): number[] {
  const beats: number[] = []

  const collect = (
    window: ShotWindow,
    day: number,
    minProgress: number,
    maxProgress: number,
    toLocal: (progress: number) => number,
  ): void => {
    const context = dayContext(world, day)
    for (let shop = 0; shop < SHOP_COUNT; shop++) {
      for (const progress of context.saleProgress[shop as ShopIndex]) {
        if (progress >= minProgress && progress <= maxProgress) {
          beats.push(localToFrame(window, toLocal(progress)))
        }
      }
    }
  }

  // Media-res hook and Moss close-up both show the Day 1 rush.
  collect(SHOT_WINDOWS[0], 1, 0.55, 0.95, (p) => (p - 0.55) / 0.4)
  collect(SHOT_WINDOWS[1], 1, 0.2, 0.95, (p) => (p - 0.2) / 0.75)
  // Peach close-up shows the tail of Day 6 then most of Day 7.
  collect(SHOT_WINDOWS[4], 6, 0.1, 1.0, (p) => (p - 0.1) / 1.8)
  collect(SHOT_WINDOWS[4], 7, 0.0, 0.9, (p) => (p + 0.9) / 1.8)

  return thinBeats(beats)
}

/** Keep purchase pops spaced (≈ 0.5 s apart) so they never read as noise. */
function thinBeats(beats: number[]): number[] {
  const unique = [...new Set(beats)].sort((a, b) => a - b)
  const out: number[] = []
  let last = Number.NEGATIVE_INFINITY
  for (const frame of unique) {
    if (frame - last >= 14) {
      out.push(frame)
      last = frame
    }
  }
  return out
}

/** Day boundaries (starts of Days 3, 4, 5) inside the wide-crowd time-lapse. */
function wideCrowdDayBoundaryFrames(window: ShotWindow): number[] {
  const frames: number[] = []
  let previousDay = timeline('wide_crowd', 0).day
  const last = window.end - 1
  for (let frame = window.start + 1; frame <= last; frame++) {
    const day = timeline('wide_crowd', shotProgress(frame, window)).day
    if (day !== previousDay) {
      frames.push(frame)
      previousDay = day
    }
  }
  return frames
}

/** First frame in `chart_payoff` where the cash chart is essentially revealed. */
function chartRevealFrame(window: ShotWindow): number {
  for (let frame = window.start; frame < window.end; frame++) {
    if (chartFocusFor(window.id, shotProgress(frame, window)) >= 0.95) return frame
  }
  return window.end - 1
}

export function getAudioCues(world: WorldTrace): AudioCue[] {
  const cues: AudioCue[] = []

  // Camera-cut whooshes at every shot boundary (75, 165, 300, 450, 540).
  SHOT_WINDOWS.slice(1).forEach((window, index) => {
    cues.push({ id: `whoosh-${index + 1}`, frame: window.start, src: SFX_SRC.whoosh, volume: 0.8 })
  })

  // The primer-trick close-up: SOLD OUT buzz, then the cash chime at Peach.
  const closeup = SHOT_WINDOWS[2]
  cues.push({
    id: 'soldout-hero',
    frame: localToFrame(closeup, HERO_APPROACH_END),
    src: SFX_SRC.soldout,
    volume: 0.85,
  })
  cues.push({
    id: 'chime-hero-buy',
    frame: localToFrame(closeup, HERO_TRAVEL_END),
    src: SFX_SRC.chime,
    volume: 0.85,
  })

  // Soft pops on actual purchase beats (thinned & spaced).
  purchaseBeatFrames(world).forEach((frame, index) => {
    cues.push({ id: `pop-${index + 1}`, frame, src: SFX_SRC.pop, volume: 0.38 })
  })

  // Subtle ticks at each day boundary during the wide-crowd time-lapse.
  wideCrowdDayBoundaryFrames(SHOT_WINDOWS[3]).forEach((frame, index) => {
    cues.push({ id: `tick-day-${index + 1}`, frame, src: SFX_SRC.tick, volume: 0.3 })
  })

  // Cash chime lands the final chart payoff.
  cues.push({
    id: 'chime-payoff',
    frame: chartRevealFrame(SHOT_WINDOWS[5]),
    src: SFX_SRC.chime,
    volume: 0.85,
  })

  return cues.sort((a, b) => a.frame - b.frame)
}

function narrationForShot(shot: ShotId, summary: WorldSummary): string {
  if (summary.allLost) return allLostNarrationForShot(shot, summary)

  const busiest = summary.busiestIndex
  const winner = summary.winnerIndex
  const busiestName = SHOP_SHORT_NAMES[busiest]
  const winnerName = SHOP_SHORT_NAMES[winner]
  const busiestNet = summary.net[busiest]
  const winnerNet = summary.net[winner]

  switch (shot) {
    case 'hook_in_media_res':
      if (busiestNet < 0) {
        return 'The busiest shop on Coffee Street is the one losing money.'
      }
      if (winner !== busiest) {
        return 'The busiest shop still did not win.'
      }
      return 'Three shops. Seven days. One winner.'

    case 'medium_moss':
      return `Moss & Mug priced coffee at ${formatDollar(summary.day1Prices[0])} and packed the line.`

    case 'closeup_customer':
      return `One customer hits sold out, then walks to Peach Press for ${formatDollar(summary.day2Prices[1])}.`

    case 'wide_crowd':
      return 'Zoom out: hundreds of customers, every day, running the same game.'

    case 'medium_peach':
      return `But rent is ${formatDollar(DAILY_RENT)} a day, and thin margins bleed cash.`

    case 'chart_payoff':
      if (busiest !== winner && busiestNet < 0) {
        return `${busiestName} sold ${summary.totalSold[busiest]} cups and lost ${formatDollar(busiestNet)}. ${winnerName} won ${formatSignedDollar(winnerNet)}.`
      }
      return `${winnerName} sold ${summary.totalSold[winner]} cups and finished ${formatSignedDollar(winnerNet)}.`
  }
}

/** Price-war narration (mirrored in `voiceover.mjs`). */
function allLostNarrationForShot(shot: ShotId, summary: WorldSummary): string {
  const [best] = finishingOrder(summary)

  switch (shot) {
    case 'hook_in_media_res': {
      const who = summary.llm ? 'Three AIs' : 'Three shops'
      return `${who}, ${spokenStartCash()} each, all lost money.`
    }

    case 'medium_moss':
      return `Day 1 opened at ${spokenPrice(summary.day1Prices[0])}, ${spokenPrice(
        summary.day1Prices[1],
      )}, and ${spokenPrice(summary.day1Prices[2])} dollars.`

    case 'closeup_customer':
      return `Then they started undercutting, all the way down to ${spokenPrice(
        summary.minPrice,
      )} dollars.`

    case 'wide_crowd':
      return 'Every day, thin margins bled more cash.'

    case 'medium_peach':
      return `Rent is ${formatDollar(DAILY_RENT)} a day, and nobody escaped the price war.`

    case 'chart_payoff':
      return `${summary.labels[best]} lost least, but all three lost money.`
  }
}

export function getNarrationScript(world: WorldTrace): NarrationSegment[] {
  const summary = summarizeWorld(world)
  return SHOT_WINDOWS.map((window) => ({
    shot: window.id,
    startFrame: window.start,
    endFrame: window.end,
    text: narrationForShot(window.id, summary),
  }))
}
