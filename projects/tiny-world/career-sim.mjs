/**
 * Tiny World Episode 2 — "Career Equity" (60-second character-driven edition)
 *
 * Deterministic, zero-dependency career-wealth simulation:
 *   90 software engineers (30 per archetype) × 8 years.
 *
 * Three instantly recognizable human archetypes:
 *   loyal   — Loyal Lifer:    one Big Tech tower, steady 5–6% raises, never leaves
 *   hopper  — Job-Hopper:     a new Big Tech tower every 2 years, +17–22% + $40k
 *   startup — Startup Gambler: smaller paycheck, 22% savings, one 4-year equity bet
 *
 * Every number in the episode is a pure function of `seed`. There is no
 * `Math.random()` anywhere — a seeded Mulberry32 PRNG drives every draw, so the
 * voiceover, the charts and the tests all read the exact same trace.
 *
 * Wealth model (deliberately simple and explainable on screen):
 *   net worth = index-fund balance. Each year we compound the balance at 7%
 *   and add that year's saved cash (`savingsRate × total comp`). Equity exits
 *   are paid in cash in the resolution year and compound from then on.
 */

export const YEARS = 8
export const COHORT_SIZE = 30
export const INDEX_RETURN = 0.07

/** Starting total comp for both Big Tech paths. */
export const BIG_TECH_START_TC = 210_000
/** Starting cash comp for a single seed/Series-A bet. */
export const STARTUP_START_TC = 150_000

export const BIG_TECH_SAVINGS_RATE = 0.32
export const STARTUP_SAVINGS_RATE = 0.22

/** Cash bonus paid on every Big Tech hop. */
export const SIGNING_BONUS = 40_000
/** The Job-Hopper walks across the street in years 2, 4 and 6. */
export const HOP_YEARS = [2, 4, 6]

/** Loyal raises drift inside 5–6% a year — the "safe" cost-of-living bump. */
export const LOYAL_RAISE_RANGE = [0.05, 0.06]
/** Every hop is a 17–22% comp jump on top of the signing bonus. */
export const HOP_RAISE_RANGE = [0.17, 0.22]
/** Years 2/3, 4/5, 6/7 sit between hops; comp ticks up a little. */
export const BETWEEN_HOP_RAISE_RANGE = [0.025, 0.035]

/** The Loyal Lifer's five-year-mug beat, and the year the scene spotlights. */
export const LOYALTY_TAX_YEAR = 5
/** A single unicorn IPO lands in year six — the story's fixed third act. */
export const UNICORN_YEAR = 6

/**
 * Exit tiers are stratified so every 30-person cohort samples the stated
 * power-law distribution: 63% dead equity, 23% modest exit, 10% strong exit,
 * 3% unicorn.
 *
 * 30 × (0.633, 0.233, 0.1, 0.033) = 19 / 7 / 3 / 1 tickets, so 19 of our 30
 * startup gamblers lose everything and exactly one hits the jackpot. That is
 * the story: two out of three startups run out of cash.
 */
export const STARTUP_TIERS = [
  { id: 'fail', quota: 19, min: 0, max: 0 },
  { id: 'modest', quota: 7, min: 180_000, max: 420_000 },
  { id: 'strong', quota: 3, min: 1_100_000, max: 2_200_000 },
  { id: 'unicorn', quota: 1, min: 8_500_000, max: 11_500_000 },
]

/**
 * Shutdown years for the 19 dead tickets. Equity vests over four years, so
 * nothing resolves before year 4; the bag guarantees at least one wipeout in
 * year 5 (the scene spotlights that engineer) and a couple of late deaths.
 */
const FAIL_RESOLUTION_YEARS = [
  4, 4, 4, 4, 4, 4, 4, 4,
  5, 5, 5, 5, 5,
  6, 6, 6, 6,
  7, 7,
]

export const ARCHETYPES = [
  {
    id: 'loyal',
    label: 'Loyal Lifer',
    short: 'Loyal',
    color: '#5b8cff',
    blurb: 'One tower, eight steady years',
  },
  {
    id: 'hopper',
    label: 'Job-Hopper',
    short: 'Hopper',
    color: '#52e58c',
    blurb: 'A new tower every two years',
  },
  {
    id: 'startup',
    label: 'Startup Gambler',
    short: 'Startup',
    color: '#ff8a75',
    blurb: 'One equity bet, four-year vest',
  },
]

export const ARCHETYPE_IDS = ARCHETYPES.map((archetype) => archetype.id)

// ---------------------------------------------------------------------------
// Seeded PRNG
// ---------------------------------------------------------------------------

/** Mulberry32 — tiny, fast, deterministic. */
function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function assertSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid seed')
}

/** Per-engineer stream, keyed by the master seed plus a stable index. */
function engineerRandom(seed, index) {
  return mulberry32((seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0)
}

function shuffle(list, random) {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = out[i]
    out[i] = out[j]
    out[j] = swap
  }
  return out
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function round(value) {
  return Math.round(value)
}

/** Compact label money used inside event text, e.g. `$210k`. */
export function formatCompact(amount) {
  const abs = Math.abs(amount)
  if (abs >= 1_000_000) {
    const millions = abs / 1_000_000
    return `$${millions >= 10 ? millions.toFixed(0) : millions.toFixed(1).replace(/\.0$/, '')}M`
  }
  if (abs >= 1_000) return `$${Math.round(abs / 1_000)}k`
  return `$${Math.round(abs)}`
}

function median(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

function mean(values) {
  if (values.length === 0) return 0
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
}

/** Nearest-rank p90 (index 26 of 30) — stable and easy to explain. */
function p90(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)]
}

function countEvents(events, year, types) {
  return events.filter((event) => event.year <= year && types.includes(event.type)).length
}

function lerpRange([min, max], unit) {
  return min + unit * (max - min)
}

const TOWER_NAMES = ['Tower A', 'Tower B', 'Tower C', 'Tower D']

// ---------------------------------------------------------------------------
// Archetype simulations
// ---------------------------------------------------------------------------

/** Loyal Lifer: same desk, same tower, same mug for eight years. */
function simulateLoyal(random) {
  const growth = lerpRange(LOYAL_RAISE_RANGE, random())
  const yearlyWealth = [0]
  const events = []
  let comp = BIG_TECH_START_TC
  let wealth = 0

  for (let year = 1; year <= YEARS; year++) {
    if (year > 1) comp *= 1 + growth
    wealth = wealth * (1 + INDEX_RETURN) + comp * BIG_TECH_SAVINGS_RATE
    yearlyWealth.push(round(wealth))
    events.push({
      year,
      type: 'raise',
      amount: round(comp),
      label: year === 1
        ? `Starts at ${TOWER_NAMES[0]} for ${formatCompact(comp)}`
        : `Year ${year}: ${(growth * 100).toFixed(1)}% raise to ${formatCompact(comp)}`,
    })
  }

  return { yearlyWealth, events, cashWealth: round(wealth) }
}

/** Job-Hopper: a new tower every two years, and a bonus bag each time. */
function simulateHopper(random) {
  const jumps = HOP_YEARS.map(() => lerpRange(HOP_RAISE_RANGE, random()))
  const between = HOP_YEARS.map(() => lerpRange(BETWEEN_HOP_RAISE_RANGE, random()))
  let betweenIndex = 0
  const yearlyWealth = [0]
  const events = []
  let comp = BIG_TECH_START_TC
  let wealth = 0

  for (let year = 1; year <= YEARS; year++) {
    let bonus = 0
    const hopIndex = HOP_YEARS.indexOf(year)
    if (hopIndex !== -1) {
      comp *= 1 + jumps[hopIndex]
      bonus = SIGNING_BONUS
      events.push({
        year,
        type: 'hop',
        amount: round(comp),
        label: `Hops to ${TOWER_NAMES[hopIndex + 1]} for ${formatCompact(comp)} + ${formatCompact(bonus)} signing`,
      })
    } else if (year > 1) {
      const raise = between[Math.min(betweenIndex++, between.length - 1)]
      comp *= 1 + raise
      events.push({
        year,
        type: 'raise',
        amount: round(comp),
        label: `Year ${year}: ${(raise * 100).toFixed(1)}% raise to ${formatCompact(comp)}`,
      })
    } else {
      events.push({
        year,
        type: 'raise',
        amount: round(comp),
        label: `Starts at ${TOWER_NAMES[0]} for ${formatCompact(comp)}`,
      })
    }

    wealth = wealth * (1 + INDEX_RETURN) + (comp + bonus) * BIG_TECH_SAVINGS_RATE
    yearlyWealth.push(round(wealth))
  }

  return { yearlyWealth, events, cashWealth: round(wealth) }
}

/**
 * Build the 30 startup tickets: a shuffled tier bag (19 fail / 7 modest /
 * 3 strong / 1 unicorn) and a shuffled shutdown-year bag for the dead ones.
 */
function startupTickets(seed) {
  const tierBag = []
  for (const tier of STARTUP_TIERS) {
    for (let i = 0; i < tier.quota; i++) tierBag.push(tier)
  }
  const random = engineerRandom(seed, 10_000)
  const failYears = shuffle(FAIL_RESOLUTION_YEARS, random)

  let failIndex = 0
  return shuffle(tierBag, random).map((tier) => ({
    tier,
    shutdownYear: tier.id === 'fail' ? failYears[failIndex++] : undefined,
  }))
}

function drawPayout(tier, random) {
  if (tier.id === 'fail') return 0
  const span = tier.max - tier.min
  // Round to a clean $1k so every on-screen number is a whole salary-ish figure.
  return Math.round((tier.min + random() * span) / 1000) * 1000
}

/** Startup Gambler: smaller paycheck, one four-year vest, one lottery ticket. */
function simulateStartup(random, ticket) {
  const yearlyWealth = [0]
  const events = []
  const { tier } = ticket
  // A little cohort spread so the 30 startup lines are not one flat ribbon.
  let base = STARTUP_START_TC * (1 + (random() - 0.5) * 0.06)
  const growth = 0.035 + random() * 0.01
  let wealth = 0
  const timing = random()
  const resolutionYear = tier.id === 'fail'
    ? ticket.shutdownYear
    : tier.id === 'unicorn'
      ? UNICORN_YEAR
      // Seed / Series-A exits cluster at the four-year cliff with a thin tail.
      : 4 + Math.floor(timing ** 4 * 4) // Years 4–7
  const payout = drawPayout(tier, random)

  for (let year = 1; year <= YEARS; year++) {
    if (year > 1) base *= 1 + growth
    wealth = wealth * (1 + INDEX_RETURN) + base * STARTUP_SAVINGS_RATE

    if (year === resolutionYear) {
      if (tier.id === 'fail') {
        events.push({
          year,
          type: 'fail',
          label: `Year ${year}: out of cash — equity vests to ${formatCompact(0)}`,
        })
      } else {
        wealth += payout
        events.push({
          year,
          type: tier.id === 'unicorn' ? 'unicorn' : 'exit',
          amount: payout,
          label: tier.id === 'unicorn'
            ? `Year ${year}: unicorn IPO — ${formatCompact(payout)} net equity`
            : `Year ${year}: ${tier.id} exit — ${formatCompact(payout)} net equity`,
        })
      }
    }

    yearlyWealth.push(round(wealth))
  }

  return { yearlyWealth, events, cashWealth: round(wealth) }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function buildEngineers(seed) {
  const engineers = []
  const tickets = startupTickets(seed)

  for (const archetype of ARCHETYPES) {
    for (let i = 0; i < COHORT_SIZE; i++) {
      const index = engineers.length
      const random = engineerRandom(seed, index)
      let simulation

      if (archetype.id === 'loyal') simulation = simulateLoyal(random)
      else if (archetype.id === 'hopper') simulation = simulateHopper(random)
      else simulation = simulateStartup(random, tickets[i])

      const id = `${archetype.id}-${String(i + 1).padStart(2, '0')}`
      engineers.push({
        id,
        archetype: archetype.id,
        cohortIndex: i,
        yearlyWealth: simulation.yearlyWealth,
        events: simulation.events,
        finalWealth: simulation.yearlyWealth[YEARS],
      })
    }
  }

  return engineers
}

function yearlyBreakdown(engineers) {
  const series = []
  for (let year = 0; year <= YEARS; year++) {
    const row = {}
    for (const archetype of ARCHETYPES) {
      const cohort = engineers.filter((engineer) => engineer.archetype === archetype.id)
      const wealth = cohort.map((engineer) => engineer.yearlyWealth[year])
      row[archetype.id] = {
        median: median(wealth),
        mean: mean(wealth),
        p90: p90(wealth),
        exits: cohort.reduce((sum, engineer) => sum + countEvents(engineer.events, year, ['exit', 'unicorn']), 0),
        failures: cohort.reduce((sum, engineer) => sum + countEvents(engineer.events, year, ['fail']), 0),
        hops: cohort.reduce((sum, engineer) => sum + countEvents(engineer.events, year, ['hop']), 0),
      }
    }
    series.push(row)
  }
  return series
}

function pickHero(cohort) {
  const target = median(cohort.map((engineer) => engineer.finalWealth))
  let best = cohort[0]
  let bestDistance = Number.POSITIVE_INFINITY
  for (const engineer of cohort) {
    const distance = Math.abs(engineer.finalWealth - target)
    if (distance < bestDistance) {
      best = engineer
      bestDistance = distance
    }
  }
  return best
}

/**
 * Run the whole cohort.
 * @param {number} [seed=42]
 * @returns {object} CareerTrace
 */
export function runCareerSim(seed = 42) {
  assertSeed(seed)

  const engineers = buildEngineers(seed)
  const yearly = yearlyBreakdown(engineers)

  const byArchetype = (id) => engineers.filter((engineer) => engineer.archetype === id)
  const finalYear = yearly[YEARS]

  const medianByArch = {}
  const meanByArch = {}
  for (const archetype of ARCHETYPES) {
    medianByArch[archetype.id] = finalYear[archetype.id].median
    meanByArch[archetype.id] = finalYear[archetype.id].mean
  }

  const medianWinner = ARCHETYPE_IDS.reduce((best, id) =>
    medianByArch[id] > medianByArch[best] ? id : best, ARCHETYPE_IDS[0])
  const meanWinner = ARCHETYPE_IDS.reduce((best, id) =>
    meanByArch[id] > meanByArch[best] ? id : best, ARCHETYPE_IDS[0])

  const startupCohort = byArchetype('startup')
  const unicorns = startupCohort
    .map((engineer) => ({
      engineer,
      event: engineer.events.find((event) => event.type === 'unicorn'),
    }))
    .filter(({ event }) => event !== undefined)
    .sort((a, b) => (b.event.amount ?? 0) - (a.event.amount ?? 0))

  const top = unicorns[0]
  const startupFailures = startupCohort.filter((engineer) =>
    engineer.events.some((event) => event.type === 'fail'))

  // The scene spotlights one gambler who got wiped out in year five: pick the
  // first year-five casualty (engineers are ordered, so this is deterministic).
  const brokeInYearFive = startupCohort.find((engineer) =>
    engineer.events.some((event) => event.type === 'fail' && event.year === LOYALTY_TAX_YEAR))
    ?? startupFailures[0]

  return {
    version: 1,
    seed,
    years: YEARS,
    archetypes: ARCHETYPES,
    yearly,
    engineers,
    summary: {
      medianByArch,
      meanByArch,
      medianWinner,
      meanWinner,
      unicornCount: unicorns.length,
      failureRateStartup: startupFailures.length / startupCohort.length,
      topUnicorn: top
        ? {
            engineerId: top.engineer.id,
            year: top.event.year,
            payout: top.event.amount,
            finalWealth: top.engineer.finalWealth,
          }
        : null,
      heroHopperId: pickHero(byArchetype('hopper')).id,
      heroLoyalId: pickHero(byArchetype('loyal')).id,
      heroUnicornId: top ? top.engineer.id : null,
      heroBrokeStartupId: brokeInYearFive ? brokeInYearFive.id : null,
    },
  }
}

export function demo(seed = 42) {
  return runCareerSim(seed)
}
