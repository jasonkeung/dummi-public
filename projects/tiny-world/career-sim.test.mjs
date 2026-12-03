import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ARCHETYPES,
  ARCHETYPE_IDS,
  COHORT_SIZE,
  SIGNING_BONUS,
  UNICORN_YEAR,
  YEARS,
  runCareerSim,
} from './career-sim.mjs'

const DEFAULT_SEED = 42

const cohort = (trace, archetype) => trace.engineers.filter(engineer => engineer.archetype === archetype)

test('same seed produces an identical trace', () => {
  assert.deepEqual(runCareerSim(DEFAULT_SEED), runCareerSim(DEFAULT_SEED))
  assert.deepEqual(runCareerSim(7), runCareerSim(7))
})

test('different seeds produce different traces', () => {
  const first = runCareerSim(DEFAULT_SEED)
  const second = runCareerSim(999)

  assert.notDeepEqual(first.yearly, second.yearly)
  assert.notDeepEqual(
    first.engineers.map(engineer => engineer.finalWealth),
    second.engineers.map(engineer => engineer.finalWealth),
  )
  assert.notDeepEqual(first.summary.medianByArch, second.summary.medianByArch)
})

test('runCareerSim rejects invalid seeds', () => {
  for (const seed of [-1, 1.5, 0x1_0000_0000, Number.NaN, Number.POSITIVE_INFINITY, '42', null, false]) {
    assert.throws(() => runCareerSim(seed), /Invalid seed/)
  }

  assert.doesNotThrow(() => runCareerSim(0))
  assert.doesNotThrow(() => runCareerSim(0xffff_ffff))
  // Omitting the seed is the documented default (42), not an invalid seed.
  assert.deepEqual(runCareerSim(), runCareerSim(42))
})

test('trace header exposes exactly three human archetypes', () => {
  const trace = runCareerSim(DEFAULT_SEED)

  assert.equal(trace.version, 1)
  assert.equal(trace.seed, DEFAULT_SEED)
  assert.equal(trace.years, YEARS)
  assert.equal(YEARS, 8)
  assert.deepEqual(trace.archetypes, ARCHETYPES)
  assert.deepEqual(ARCHETYPE_IDS, ['loyal', 'hopper', 'startup'])
  assert.deepEqual(trace.archetypes.map(archetype => archetype.label), [
    'Loyal Lifer',
    'Job-Hopper',
    'Startup Gambler',
  ])
  assert.deepEqual(trace.archetypes.map(archetype => archetype.color), [
    '#5b8cff',
    '#52e58c',
    '#ff8a75',
  ])
  // No fourth "Serial" path survives anywhere in the trace surface.
  assert.ok(!trace.archetypes.some(archetype => /serial/i.test(archetype.id)))
  assert.equal(trace.yearly.length, YEARS + 1)
  assert.equal(trace.yearly[0].loyal.median, 0)
})

test('cohort is 90 engineers, 30 per archetype, 9 yearly wealth points each', () => {
  const trace = runCareerSim(DEFAULT_SEED)

  assert.equal(COHORT_SIZE, 30)
  assert.equal(trace.engineers.length, ARCHETYPE_IDS.length * COHORT_SIZE)
  assert.equal(trace.engineers.length, 90)

  for (const id of ARCHETYPE_IDS) {
    assert.equal(cohort(trace, id).length, COHORT_SIZE)
  }

  const ids = new Set(trace.engineers.map(engineer => engineer.id))
  assert.equal(ids.size, trace.engineers.length)

  for (const engineer of trace.engineers) {
    assert.equal(engineer.yearlyWealth.length, YEARS + 1)
    assert.equal(engineer.yearlyWealth[0], 0)
    assert.equal(engineer.finalWealth, engineer.yearlyWealth[YEARS])
    assert.ok(Number.isInteger(engineer.finalWealth))
    assert.ok(engineer.finalWealth >= 0)
    assert.ok(Array.isArray(engineer.events))
    for (const event of engineer.events) {
      assert.ok(Number.isInteger(event.year) && event.year >= 1 && event.year <= YEARS)
      assert.ok(['hop', 'raise', 'fail', 'exit', 'unicorn'].includes(event.type))
      assert.equal(typeof event.label, 'string')
      assert.ok(event.label.length > 0)
    }
  }
})

test('per-year stats are integers with every archetype present', () => {
  const trace = runCareerSim(DEFAULT_SEED)

  for (const row of trace.yearly) {
    for (const id of ARCHETYPE_IDS) {
      const stats = row[id]
      for (const key of ['median', 'mean', 'p90', 'exits', 'failures', 'hops']) {
        assert.ok(Number.isInteger(stats[key]), `${id}.${key} must be an integer`)
        assert.ok(stats[key] >= 0)
      }
      assert.ok(stats.p90 >= stats.median)
    }
  }
})

test('event counts match the three archetype mechanics', () => {
  const trace = runCareerSim(DEFAULT_SEED)

  const hopCount = id => cohort(trace, id)
    .reduce((sum, engineer) => sum + engineer.events.filter(event => event.type === 'hop').length, 0)

  // Only the Job-Hopper moves, and always in years 2, 4 and 6.
  assert.equal(hopCount('loyal'), 0)
  assert.equal(hopCount('startup'), 0)
  assert.equal(hopCount('hopper'), COHORT_SIZE * 3)

  for (const engineer of cohort(trace, 'hopper')) {
    const hopYears = engineer.events.filter(event => event.type === 'hop').map(event => event.year)
    assert.deepEqual(hopYears, [2, 4, 6])
  }

  // The Loyal Lifer raises every year and never walks.
  for (const engineer of cohort(trace, 'loyal')) {
    assert.equal(engineer.events.filter(event => event.type === 'raise').length, YEARS)
  }

  // Startup equity resolves exactly once per engineer, never before year 4.
  for (const engineer of cohort(trace, 'startup')) {
    const resolutions = engineer.events.filter(event => ['fail', 'exit', 'unicorn'].includes(event.type))
    assert.equal(resolutions.length, 1)
    assert.ok(resolutions[0].year >= 4 && resolutions[0].year <= 7)
  }
})

test('default seed: hopper beats loyal beats startup on median wealth', () => {
  const { summary } = runCareerSim(DEFAULT_SEED)

  assert.ok(
    summary.medianByArch.hopper > summary.medianByArch.loyal,
    `hopper median (${summary.medianByArch.hopper}) should beat loyal median (${summary.medianByArch.loyal})`,
  )
  assert.ok(
    summary.medianByArch.loyal > summary.medianByArch.startup,
    `loyal median (${summary.medianByArch.loyal}) should beat startup median (${summary.medianByArch.startup})`,
  )
  assert.equal(summary.medianWinner, 'hopper')
})

test('default seed: staying loyal costs more than $180k (the "loyalty tax")', () => {
  const { summary } = runCareerSim(DEFAULT_SEED)
  const gap = summary.medianByArch.hopper - summary.medianByArch.loyal

  assert.ok(gap > 180_000, `hopper − loyal median gap (${gap}) should clear $180k`)
})

test('default seed: exactly one unicorn, two out of three gamblers wiped out', () => {
  const trace = runCareerSim(DEFAULT_SEED)
  const { summary } = trace

  assert.equal(summary.unicornCount, 1)
  assert.ok(summary.failureRateStartup >= 0.6, `failure rate (${summary.failureRateStartup}) should be >= 0.6`)
  assert.equal(summary.failureRateStartup, 19 / 30)
  assert.ok(summary.topUnicorn)
  assert.ok(summary.topUnicorn.payout >= 7_000_000, `unicorn payout (${summary.topUnicorn.payout}) should clear $7M`)
  assert.equal(summary.topUnicorn.year, UNICORN_YEAR)
  assert.equal(summary.heroUnicornId, summary.topUnicorn.engineerId)

  // One winner lifts the mean; the typical gambler is still a dead ticket.
  assert.ok(summary.meanByArch.startup > summary.medianByArch.startup * 2)
})

test('the scene has a real year-five wipeout to spotlight', () => {
  const trace = runCareerSim(DEFAULT_SEED)
  const broke = trace.engineers.find(engineer => engineer.id === trace.summary.heroBrokeStartupId)

  assert.ok(broke, 'heroBrokeStartupId must resolve to a real engineer')
  assert.equal(broke.archetype, 'startup')
  assert.ok(
    broke.events.some(event => event.type === 'fail' && event.year === 5),
    'broke hero should be wiped out to $0 in year five',
  )
  assert.equal(broke.events.find(event => event.type === 'fail').year, 5)
})

test('summary heroes belong to their archetypes and sit near the median', () => {
  const trace = runCareerSim(DEFAULT_SEED)
  const { summary } = trace
  const byId = new Map(trace.engineers.map(engineer => [engineer.id, engineer]))

  assert.equal(byId.get(summary.heroHopperId).archetype, 'hopper')
  assert.equal(byId.get(summary.heroLoyalId).archetype, 'loyal')
  assert.equal(byId.get(summary.heroUnicornId).archetype, 'startup')

  for (const [arch, heroId] of [['hopper', summary.heroHopperId], ['loyal', summary.heroLoyalId]]) {
    const distance = Math.abs(byId.get(heroId).finalWealth - summary.medianByArch[arch])
    const closest = Math.min(...cohort(trace, arch).map(engineer => Math.abs(engineer.finalWealth - summary.medianByArch[arch])))
    assert.equal(distance, closest)
  }
})

test('signing bonus is $40k and shows up in the hopper trace', () => {
  const trace = runCareerSim(DEFAULT_SEED)
  const hopper = trace.engineers.find(engineer => engineer.id === trace.summary.heroHopperId)
  const hops = hopper.events.filter(event => event.type === 'hop')

  assert.equal(SIGNING_BONUS, 40_000)
  assert.equal(hops.length, 3)
  for (const hop of hops) {
    assert.match(hop.label, /\$40k signing/)
  }
})

test('seed 42 numbers are stable (regression guard for the episode)', () => {
  const { summary } = runCareerSim(DEFAULT_SEED)

  assert.deepEqual(summary.medianByArch, {
    loyal: 822_120,
    hopper: 1_051_120,
    startup: 395_451,
  })
  assert.deepEqual(summary.meanByArch, {
    loyal: 822_427,
    hopper: 1_050_591,
    startup: 1_069_270,
  })
  assert.deepEqual(summary.topUnicorn, {
    engineerId: 'startup-26',
    year: 6,
    payout: 10_586_000,
    finalWealth: 12_500_808,
  })
  assert.equal(summary.heroLoyalId, 'loyal-05')
  assert.equal(summary.heroHopperId, 'hopper-06')
  assert.equal(summary.heroUnicornId, 'startup-26')
  assert.equal(summary.heroBrokeStartupId, 'startup-08')
})
