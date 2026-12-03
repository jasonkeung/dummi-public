/**
 * Ambient type surface for the zero-dependency Episode 2 career simulation
 * that lives outside the studio package (`projects/tiny-world/career-sim.mjs`).
 *
 * Same convention as `simulation.d.ts`: the engine is plain ESM JavaScript and
 * a relative ambient module declaration is not resolvable by TypeScript, so we
 * match the `.mjs` specifier with a wildcard pattern and declare the complete
 * public API here. Consumers import from `../../career-sim.mjs`.
 */
declare module '*career-sim.mjs' {
  /** Three instantly recognizable human archetypes (no sub-variants). */
  export type ArchetypeId = 'loyal' | 'hopper' | 'startup'

  export interface ArchetypeDef {
    id: ArchetypeId
    label: string
    short: string
    color: string
    blurb: string
  }

  export type ExitTierId = 'fail' | 'modest' | 'strong' | 'unicorn'

  export interface StartupTier {
    id: ExitTierId
    quota: number
    min: number
    max: number
  }

  export interface CareerEvent {
    year: number
    type: 'hop' | 'raise' | 'fail' | 'exit' | 'unicorn'
    amount?: number
    label: string
  }

  export interface Engineer {
    id: string
    archetype: ArchetypeId
    /** 0-based position inside the archetype cohort (0–29). */
    cohortIndex: number
    /** Net worth at the end of each year, index 0 = Year 0 (always 0). */
    yearlyWealth: number[]
    events: CareerEvent[]
    finalWealth: number
  }

  export interface YearlyArchetypeStats {
    median: number
    mean: number
    p90: number
    /** Cumulative equity exits (strong exits + unicorns) through this year. */
    exits: number
    /** Cumulative equity failures (zeroed tickets) through this year. */
    failures: number
    /** Cumulative company hops through this year. */
    hops: number
  }

  export type YearlyStats = Record<ArchetypeId, YearlyArchetypeStats>

  export interface TopUnicorn {
    engineerId: string
    year: number
    payout: number
    finalWealth: number
  }

  export interface CareerSummary {
    medianByArch: Record<ArchetypeId, number>
    meanByArch: Record<ArchetypeId, number>
    medianWinner: ArchetypeId
    meanWinner: ArchetypeId
    unicornCount: number
    /** Share of the 30 startup gamblers whose equity went to $0 (0–1). */
    failureRateStartup: number
    topUnicorn: TopUnicorn | null
    heroHopperId: string
    heroLoyalId: string
    heroUnicornId: string | null
    /** Startup Gambler wiped out to $0 in Year 5 — the scene's broke hero. */
    heroBrokeStartupId: string | null
  }

  export interface CareerTrace {
    version: 1
    seed: number
    years: number
    archetypes: readonly ArchetypeDef[]
    /** Index 0 = Year 0 … index 8 = Year 8. */
    yearly: YearlyStats[]
    engineers: Engineer[]
    summary: CareerSummary
  }

  export const YEARS: number
  export const COHORT_SIZE: number
  export const INDEX_RETURN: number
  export const BIG_TECH_START_TC: number
  export const STARTUP_START_TC: number
  export const BIG_TECH_SAVINGS_RATE: number
  export const STARTUP_SAVINGS_RATE: number
  export const SIGNING_BONUS: number
  export const HOP_YEARS: readonly number[]
  export const LOYAL_RAISE_RANGE: readonly [number, number]
  export const HOP_RAISE_RANGE: readonly [number, number]
  export const BETWEEN_HOP_RAISE_RANGE: readonly [number, number]
  export const LOYALTY_TAX_YEAR: number
  export const UNICORN_YEAR: number
  export const STARTUP_TIERS: readonly StartupTier[]
  export const ARCHETYPES: readonly ArchetypeDef[]
  export const ARCHETYPE_IDS: readonly ArchetypeId[]

  export function runCareerSim(seed?: number): CareerTrace
  export function demo(seed?: number): CareerTrace
  export function formatCompact(amount: number): string
}
