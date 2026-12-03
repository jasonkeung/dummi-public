/**
 * Tiny World Episode 2 — "Startup Equity vs. Big Tech"
 *
 * Deterministic, zero-dependency career-wealth simulation:
 *   120 software engineers (30 per archetype) × 8 years.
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

/** Starting total compensation for both Big Tech paths. */
export const BIG_TECH_START_TC = 210_000
/** Starting cash comp for a single seed/Series-A bet. */
export const STARTUP_START_TC = 150_000
/** Starting cash comp for a serial startup hopper. */
export const SERIAL_START_TC = 165_000

export const BIG_TECH_SAVINGS_RATE = 0.32
export const STARTUP_SAVINGS_RATE = 0.22
export const SERIAL_SAVINGS_RATE = 0.24

export const SIGNING_BONUS = 35_000
export const HOP_YEARS = [2, 4, 6]

/**
 * Exit tiers are stratified so every 30-person cohort samples the stated
 * power-law distribution: 65% dead equity, 24% modest exit, 8% strong exit,
 * 3% unicorn.
 *
 * 30 × (0.65, 0.24, 0.08, 0.03) = 19.5 / 7.2 / 2.4 / 0.9 tickets, so the
 * whole-engineer quotas are 19 dead / 7 modest / 3 strong / 1 unicorn. The
 * strong tier keeps the 0.4 remaining engineer: rounding the 8% tail down to
 * 2 would hide the exact tail the episode is about, and it costs nothing —
 * 19 of 30 engineers still lose everything, and the median startup bettor is
 * still a dead ticket.
 *
 * Which engineer lands in which tier, the payout inside the tier, and the
 * resolution year are all seeded, so medians/means still move with the seed.
 */
export const STARTUP_TIERS = [
  { id: 'fail', quota: 19, min: 0, max: 0 },
  { id: 'modest', quota: 7, min: 180_000, max: 420_000 },
  { id: 'strong', quota: 3, min: 1_100_000, max: 2_200_000 },
  { id: 'unicorn', quota: 1, min: 7_500_000, max: 11_500_000 },
]

export const ARCHETYPES = [
  {
    id: 'loyal',
    label: 'Loyal Big Tech',
    short: 'Loyal',
    color: '#5b8cff',
    blurb: 'One tower, eight steady years',
  },
  {
    id: 'hopper',
    label: 'Big Tech Hopper',
    short: 'Hopper',
    color: '#52e58c',
    blurb: 'A new tower every two years',
  },
  {
    id: 'startup',
    label: 'Startup Bet',
    short: 'Startup',
    color: '#ff8a75',
    blurb: 'All the equity in one rocket',
  },
  {
    id: 'serial',
    label: 'Serial Hopper',
    short: 'Serial',
    color: '#f5b042',
    blurb: 'A new startup every two years',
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

// ---------------------------------------------------------------------------
// Archetype simulations
// ---------------------------------------------------------------------------

function simulateLoyal(random) {
  const growth = 0.05 + random() * 0.01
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

const TOWER_NAMES = ['Tower A', 'Tower B', 'Tower C', 'Tower D']

function simulateHopper(random) {
  const jumps = HOP_YEARS.map(() => 0.17 + random() * 0.05)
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
      comp *= 1.03
      events.push({
        year,
        type: 'raise',
        amount: round(comp),
        label: `Year ${year}: 3% raise to ${formatCompact(comp)}`,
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

/** Build the 30 startup tickets: shuffled tiers + a resolution year + payout. */
function startupTickets(seed) {
  const tierBag = []
  for (const tier of STARTUP_TIERS) {
    for (let i = 0; i < tier.quota; i++) tierBag.push(tier)
  }
  const random = engineerRandom(seed, 10_000)
  return shuffle(tierBag, random)
}

function drawPayout(tier, random) {
  if (tier.id === 'fail') return 0
  const span = tier.max - tier.min
  // Round to a clean $1k so every on-screen number is a whole salary-ish figure.
  return Math.round((tier.min + random() * span) / 1000) * 1000
}

function simulateStartup(random, tier) {
  const yearlyWealth = [0]
  const events = []
  let base = STARTUP_START_TC
  let wealth = 0
  // Seed / Series-A outcomes cluster at the four-year vesting cliff, with a
  // thin tail that drags out to year seven. `u^4` puts ~71% of exits in year 4.
  const timing = random()
  const resolutionYear = 4 + Math.floor(timing ** 4 * 4) // Years 4–7
  const payout = drawPayout(tier, random)

  for (let year = 1; year <= YEARS; year++) {
    if (year > 1) base *= 1.04
    wealth = wealth * (1 + INDEX_RETURN) + base * STARTUP_SAVINGS_RATE

    if (year === resolutionYear) {
      if (tier.id === 'fail') {
        events.push({
          year,
          type: 'fail',
          label: `Year ${year}: shutdown — equity vests to ${formatCompact(0)}`,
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

/** Serial tickets are smaller: 2-year partial vesting minus exercise friction. */
function drawSerialTicket(random) {
  const roll = random()
  let gross
  if (roll < 0.6) gross = 0
  else if (roll < 0.9) gross = 40_000 + random() * 100_000
  else if (roll < 0.99) gross = 200_000 + random() * 250_000
  else gross = 900_000 + random() * 700_000
  // Half vested after two years, then ~15% lost to exercise / AMT friction.
  return Math.round((gross * 0.5 * 0.85) / 1000) * 1000
}

function simulateSerial(random) {
  const yearlyWealth = [0]
  const events = []
  let base = SERIAL_START_TC
  let wealth = 0
  // Two early tickets are banked; the third ride only lands sometimes, which
  // is why serial hoppers own 2–3 half-vested tickets instead of a full one.
  const thirdTicket = random() < 0.65

  for (let year = 1; year <= YEARS; year++) {
    const isHop = HOP_YEARS.includes(year)
    if (isHop) base *= 1.08
    wealth = wealth * (1 + INDEX_RETURN) + base * SERIAL_SAVINGS_RATE

    if (isHop) {
      events.push({
        year,
        type: 'hop',
        amount: round(base),
        label: `Jumps to startup ${HOP_YEARS.indexOf(year) + 2} at ${formatCompact(base)}`,
      })
      const hasTicket = year !== HOP_YEARS[HOP_YEARS.length - 1] || thirdTicket
      const net = hasTicket ? drawSerialTicket(random) : 0
      if (net > 0) {
        wealth += net
        events.push({
          year,
          type: 'exit',
          amount: net,
          label: `Year ${year}: half-vested ticket clears ${formatCompact(net)}`,
        })
      } else {
        events.push({
          year,
          type: 'fail',
          label: `Year ${year}: old startup's equity is worthless`,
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
      else if (archetype.id === 'startup') simulation = simulateStartup(random, tickets[i])
      else simulation = simulateSerial(random)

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
    },
  }
}

export function demo(seed = 42) {
  return runCareerSim(seed)
}
