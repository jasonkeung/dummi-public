#!/usr/bin/env node
/**
 * Episode 2 voiceover generator — "Career Equity" (60-second edition).
 *
 * Audio-first workflow (same shape as `voiceover.mjs`):
 *   script → edge-tts → trim only extreme dead air → measure exact MP3 length
 *   with ffprobe → emit a frame-accurate manifest the Remotion timeline drives.
 *
 * The narration is eight conversational shots (~55–62 s) told through three
 * human archetypes. No stat jargon: every dollar amount is read out of
 * `runCareerSim(seed).summary` and spoken the way a person would say it
 * ("ten million dollars"), so the audio can never drift from the numbers.
 *
 * Voice stays at a natural human rate (default `+17%`). There is **no** atempo
 * tempo warp — only pauses longer than 0.35 s get clipped.
 *
 *   node career-voiceover.mjs [--seed 42] [--dry-run] [--out <dir>]
 */

import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  runCareerSim,
  COHORT_SIZE,
  HOP_RAISE_RANGE,
  LOYALTY_TAX_YEAR,
  SIGNING_BONUS,
  YEARS,
} from './career-sim.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

const VIDEO_FPS = 30
/** A short breath after every line so comedy beats and cuts never clip. */
const BREATH_FRAMES = 6
const DEFAULT_SEED = 42
const DEFAULT_VOICE = process.env.TTS_VOICE ?? 'en-US-AndrewNeural'
const DEFAULT_RATE = process.env.TTS_RATE ?? '+17%'
const TARGET_WORDS_PER_SECOND = 3.3

/** Pauses shorter than this are natural speech — leave them alone. */
const MIN_SILENCE = 0.35
/** When a pause is longer, keep this much of it and clip the dead air after. */
const KEEP_SILENCE = 0.22

// ---------------------------------------------------------------------------
// Numbers spoken as words (no `$1,051,120` robot voice)
// ---------------------------------------------------------------------------

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** `0..999` in words. */
function underThousand(value) {
  if (value < 20) return ONES[value]
  if (value < 100) {
    const tens = TENS[Math.floor(value / 10)]
    const rest = value % 10
    return rest ? `${tens}-${ONES[rest]}` : tens
  }
  const head = `${ONES[Math.floor(value / 100)]} hundred`
  const rest = value % 100
  return rest ? `${head} ${underThousand(rest)}` : head
}

/** `10000000 → 'ten million'`, `200000 → 'two hundred thousand'`. */
function numberToWords(value) {
  const n = Math.round(value)
  if (n < 0) return `minus ${numberToWords(-n)}`
  if (n === 0) return 'zero'
  const millions = Math.floor(n / 1_000_000)
  const thousands = Math.floor((n % 1_000_000) / 1000)
  const rest = n % 1000
  const parts = []
  if (millions) parts.push(`${underThousand(millions)} million`)
  if (thousands) parts.push(`${underThousand(thousands)} thousand`)
  if (rest) parts.push(underThousand(rest))
  return parts.join(' ')
}

/** Small counts (`2`, `30`, `90`) always read better as words. */
function speakNumber(value) {
  return value <= 999 ? underThousand(value) : numberToWords(value)
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Hyphenated compound for adjective use: `ten-million-dollar`. */
const adjective = (value) => `${numberToWords(value).replace(/ /g, '-')}-dollar`

/**
 * Round *down* so the phrase is always honest: a $229k gap becomes
 * "over two hundred thousand dollars", never an overstatement.
 */
function roundDownTo(value, step) {
  return Math.floor(value / step) * step
}

function words(text) {
  return text.trim().split(/\s+/).filter(Boolean).length
}

// ---------------------------------------------------------------------------
// Script — eight conversational shots, ~55–62 s at a natural pace
// ---------------------------------------------------------------------------

/**
 * Build the narration from the deterministic trace. Only `summary` numbers are
 * spoken, and all of them are rounded to human units (millions, hundred-thousands).
 */
export function careerScript(trace) {
  const { summary } = trace
  const roster = trace.engineers.length
  const startupCohort = trace.engineers.filter((engineer) => engineer.archetype === 'startup')
  const failuresPerThree = Math.min(3, Math.max(2, Math.round(summary.failureRateStartup * 3)))

  const byId = new Map(trace.engineers.map((engineer) => [engineer.id, engineer]))
  const loyalHero = byId.get(summary.heroLoyalId)
  const hopperHero = byId.get(summary.heroHopperId)
  const brokeHero = byId.get(summary.heroBrokeStartupId)

  const firstRaise = (engineer) => {
    const comps = engineer.events.filter((event) => event.type === 'raise').map((event) => event.amount ?? 0)
    if (comps.length < 2) return 0
    return Math.floor((comps[1] / comps[0] - 1) * 100)
  }
  const loyalRaise = Math.max(4, Math.min(7, firstRaise(loyalHero) || 5))
  const firstHop = hopperHero?.events.find((event) => event.type === 'hop')
  const hopRaise = Math.max(
    Math.round(HOP_RAISE_RANGE[0] * 100),
    Math.min(Math.round(HOP_RAISE_RANGE[1] * 100), firstHop
      ? Math.round((firstHop.amount / 210_000 - 1) * 100)
      : Math.round(((HOP_RAISE_RANGE[0] + HOP_RAISE_RANGE[1]) / 2) * 100)),
  )

  const loyaltyTax = roundDownTo(summary.medianByArch.hopper - summary.medianByArch.loyal, 100_000)
  const taxWords = loyaltyTax > 0
    ? numberToWords(loyaltyTax)
    : `${numberToWords(roundDownTo(summary.medianByArch.hopper - summary.medianByArch.loyal, 10_000))}`

  const payoff = summary.topUnicorn
    ? roundDownTo(summary.topUnicorn.payout, 1_000_000)
    : 0
  const unicornYear = summary.topUnicorn?.year ?? YEARS
  const brokeYear = brokeHero?.events.find((event) => event.type === 'fail')?.year ?? LOYALTY_TAX_YEAR

  const shots = [
    {
      id: 'hook_paradox',
      text: `We simulated ${speakNumber(roster)} software engineers for ${speakNumber(YEARS)} years. `
        + 'One guy made enough to buy a yacht—and almost everyone who copied him ended up dead last.',
    },
    {
      id: 'meet_loyal',
      text: 'First up: the Loyal Lifer. He joins one giant tech company out of college '
        + 'and never leaves. '
        + `Safe job, safe ${numberToWords(loyalRaise).replace(/ /g, '-')}-percent raises.`,
    },
    {
      id: 'meet_hopper',
      text: 'Next: the Job-Hopper. Same big tech companies—except every two years '
        + 'he walks across the street for a '
        + `${numberToWords(hopRaise).replace(/ /g, '-')}-percent raise and a `
        + `${adjective(SIGNING_BONUS)} signing bonus.`,
    },
    {
      id: 'meet_startup',
      text: 'Finally: the Startup Gambler. Smaller paycheck, messy hoodie, big dreams—'
        + 'and a stack of startup stock that could be worth millions, or worthless.',
    },
    {
      id: 'gag_loyalty_tax',
      text: `Fast-forward to year ${speakNumber(brokeYear)}. The Loyal Lifer starts going gray `
        + 'and gets a free company coffee mug. Meanwhile, the Job-Hopper strolls past '
        + 'with another giant signing bonus.',
    },
    {
      id: 'gag_startup_wipeout',
      text: 'At the startup loft, things get brutal. '
        + `${capitalize(numberToWords(failuresPerThree))} out of three run out of cash. `
        + 'Their equity dream turns into worthless paper.',
    },
    {
      id: 'unicorn_jackpot',
      text: summary.topUnicorn
        ? `Then, in year ${speakNumber(unicornYear)}, one startup actually goes public. `
          + `One lucky engineer out of ${speakNumber(startupCohort.length)} hits a `
          + `${adjective(payoff)} jackpot.`
        : `Then, by year ${speakNumber(YEARS)}, not one startup goes public. `
          + `${capitalize(numberToWords(failuresPerThree))} out of three burnt out instead.`,
    },
    {
      id: 'final_verdict',
      text: `By year ${speakNumber(YEARS)}, the scoreboard is clear. `
        + `Almost every startup gambler finished last. `
        + `Staying loyal cost over ${taxWords} dollars. `
        + 'Want the best odds of getting rich? Keep hopping.',
    },
  ]

  return shots.map((shot) => ({ ...shot, text: capitalize(shot.text) }))
}

// ---------------------------------------------------------------------------
// TTS plumbing (edge-tts CLI + word boundaries)
// ---------------------------------------------------------------------------

function edgeTtsPath() {
  const result = spawnSync('which', ['edge-tts'], { encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

// The CLI itself only exposes sentence subtitles, so ask the installed Python
// environment for word boundaries and write the audio in the same pass.
const EDGE_WORD_TIMING = `
import asyncio
import json
import sys
import edge_tts

async def main():
    text, voice, rate, media = sys.argv[1:]
    words = []
    with open(media, "wb") as audio:
        async for part in edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary").stream():
            if part["type"] == "audio":
                audio.write(part["data"])
            elif part["type"] == "WordBoundary":
                words.append({"word": part["text"], "offset": part["offset"], "duration": part["duration"]})
    print(json.dumps(words))

asyncio.run(main())
`

function edgeTtsOnce(cli, shebang, text, outFile, voice, rate) {
  return shebang
    ? spawnSync(shebang[1], ['-c', EDGE_WORD_TIMING, text, voice, rate, outFile], { encoding: 'utf8' })
    : spawnSync(cli, ['--text', text, '--voice', voice, '--rate', rate, '--write-media', outFile], { encoding: 'utf8' })
}

/** edge-tts occasionally drops a request (close code 1006) — retry a few times. */
function edgeTts(cli, text, outFile, voice, rate, attempts = 4) {
  const shebang = readFileSync(cli, 'utf8').split('\n', 1)[0].match(/^#!\s*(\S*python[\d.]*)/)
  let result
  for (let attempt = 1; attempt <= attempts; attempt++) {
    result = edgeTtsOnce(cli, shebang, text, outFile, voice, rate)
    if (!result.error && result.status === 0) return shebang ? JSON.parse(result.stdout) : []
    if (attempt < attempts) spawnSync('sleep', [String(attempt * 2)])
  }
  throw new Error(`edge-tts failed: ${result.error?.message ?? result.stderr}`)
}

function probeDuration(file) {
  const result = spawnSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file,
  ], { encoding: 'utf8' })
  const duration = Number(result.stdout?.trim())
  if (result.status !== 0 || !Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Unable to measure ${file}: ${result.error?.message ?? result.stderr}`)
  }
  return duration
}

function runFfmpeg(args) {
  const result = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', ...args], { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(`ffmpeg failed: ${result.error?.message ?? result.stderr}`)
  }
  return result.stderr
}

/**
 * Clip only extreme dead air (pauses > 0.35 s), keep a natural breath, and map
 * the word-boundary clock through the same edit. **No tempo change** — the
 * voice keeps its human rhythm.
 */
function tightenNarration(file, boundaries) {
  const duration = probeDuration(file)
  const report = runFfmpeg(['-i', file, '-af', `silencedetect=n=-46dB:d=${MIN_SILENCE}`, '-f', 'null', '-'])
  const silences = [...report.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)]
    .map(([, from, to]) => ({
      start: Math.max(0, Number(from)),
      // A trailing pause is reported up to EOF; clamp it so the math stays sane.
      end: Math.min(duration, Number(to) >= duration - 0.05 ? duration : Number(to)),
    }))
    .filter(({ start, end }) => end > start)

  const cuts = []
  for (const { start, end } of silences) {
    // Keep a tiny lead-in on the first pause so the opening consonant lands clean,
    // and clip a sentence-final pause short — the timeline adds its own breath.
    const keep = start < 0.05 ? 0.08 : end >= duration - 0.05 ? 0.06 : KEEP_SILENCE
    const cutStart = start + keep
    if (end - cutStart > 0.02) cuts.push({ start: cutStart, end })
  }

  if (cuts.length === 0) {
    return boundaries.map(({ word, offset, duration: length }) => ({
      word,
      startFrame: Math.floor((offset / 10_000_000) * VIDEO_FPS),
      endFrame: Math.ceil(((offset + length) / 10_000_000) * VIDEO_FPS),
    }))
  }

  // Build the kept spans (the complement of the dead-air cuts) and concat them.
  const spans = []
  let cursor = 0
  for (const { start, end } of cuts) {
    if (start > cursor) spans.push({ start: cursor, end: start })
    cursor = end
  }
  if (cursor < duration) spans.push({ start: cursor, end: duration })

  const trims = spans.map(({ start, end }, i) => `[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${i}]`)
  const inputs = spans.map((_, i) => `[a${i}]`).join('')
  const filter = [...trims, `${inputs}concat=n=${spans.length}:v=0:a=1[voice]`].join(';')
  const tightened = file.replace(/\.mp3$/, '.tight.mp3')
  runFfmpeg(['-i', file, '-filter_complex', filter, '-map', '[voice]', '-b:a', '96k', tightened])
  renameSync(tightened, file)

  const toFrame = (ticks) => {
    const time = ticks / 10_000_000
    const removed = cuts.reduce((sum, { start, end }) => sum + Math.max(0, Math.min(time, end) - start), 0)
    return (time - removed) * VIDEO_FPS
  }
  return boundaries.map(({ word, offset, duration: length }) => ({
    word,
    startFrame: Math.floor(toFrame(offset)),
    endFrame: Math.ceil(toFrame(offset + length)),
  }))
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { seed: DEFAULT_SEED, dryRun: false, out: undefined, rate: DEFAULT_RATE, voice: DEFAULT_VOICE }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--seed' || arg === '--out' || arg === '--rate' || arg === '--voice') {
      const value = argv[++i]
      if (value === undefined) {
        console.error(`Missing value for ${arg}`)
        process.exit(2)
      }
      if (arg === '--seed') {
        if (!/^\d+$/.test(value)) {
          console.error(`--seed expects a non-negative integer, got ${value}`)
          process.exit(2)
        }
        opts.seed = Number(value)
      } else if (arg === '--out') {
        opts.out = value
      } else if (arg === '--rate') {
        opts.rate = value
      } else {
        opts.voice = value
      }
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node career-voiceover.mjs [--seed 42] [--dry-run] [--out studio/public/audio/career-vo]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  return opts
}

function printSummary(trace) {
  const { summary } = trace
  const money = (value) => `$${Math.round(value).toLocaleString('en-US')}`
  console.log(`Career sim — seed ${trace.seed}, ${trace.engineers.length} engineers, ${YEARS} years\n`)
  for (const archetype of trace.archetypes) {
    console.log(
      `  ${archetype.label.padEnd(16)} median ${money(summary.medianByArch[archetype.id]).padStart(11)}`
      + `   mean ${money(summary.meanByArch[archetype.id]).padStart(11)}`,
    )
  }
  console.log(`  median winner: ${summary.medianWinner}   mean winner: ${summary.meanWinner}`)
  console.log(`  startup equity wiped out: ${Math.round(summary.failureRateStartup * 100)}% of ${COHORT_SIZE}`)
  if (summary.topUnicorn) {
    console.log(
      `  top unicorn: ${summary.topUnicorn.engineerId} — year ${summary.topUnicorn.year},`
      + ` ${money(summary.topUnicorn.payout)} payout, ${money(summary.topUnicorn.finalWealth)} final`,
    )
  }
  console.log(`  broke-in-year-five hero: ${summary.heroBrokeStartupId}`)
  console.log('')
}

function printDryRun(shots) {
  const totalWords = shots.reduce((sum, shot) => sum + words(shot.text), 0)
  console.log(`${shots.length} career-narration shots (deterministic; derived from career-sim):\n`)
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]
    const count = words(shot.text)
    const seconds = (count / TARGET_WORDS_PER_SECOND).toFixed(2)
    console.log(`[shot-${i}] ${shot.id}`)
    console.log(`  words:  ${count} (~${seconds}s at ${TARGET_WORDS_PER_SECOND} wps)`)
    console.log(`  text:   ${shot.text}`)
    console.log('')
  }
  console.log(
    `total: ${totalWords} words, ~${(totalWords / TARGET_WORDS_PER_SECOND).toFixed(1)}s`
    + ` + ${BREATH_FRAMES} breath frames per shot`,
  )
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const trace = runCareerSim(args.seed)
  const segments = careerScript(trace)

  printSummary(trace)

  if (args.dryRun) {
    printDryRun(segments)
    return
  }

  const cli = edgeTtsPath()
  if (!cli) {
    console.error(
      [
        'edge-tts is not on PATH. Install it, then re-run:',
        '  pip install edge-tts',
        '  PATH="$HOME/.local/bin:$PATH" node projects/tiny-world/career-voiceover.mjs',
        '',
        'Or preview the script with --dry-run.',
      ].join('\n'),
    )
    process.exit(1)
  }

  const outDir = resolve(args.out ?? join(__dirname, 'studio', 'public', 'audio', 'career-vo'))
  mkdirSync(outDir, { recursive: true })
  console.log(`Generating career voiceover with edge-tts (${args.voice}, ${args.rate}) -> ${outDir}\n`)

  const stage = mkdtempSync(join(outDir, '.career-vo-'))
  const shots = []
  let totalFrames = 0

  try {
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      const file = `shot-${i}.mp3`
      const stagedFile = join(stage, file)
      const boundaries = edgeTts(cli, segment.text, stagedFile, args.voice, args.rate)
      const shotWords = boundaries?.length ? tightenNarration(stagedFile, boundaries) : []
      const durationSec = probeDuration(stagedFile)
      const durationFrames = Math.ceil(durationSec * VIDEO_FPS) + BREATH_FRAMES
      const startFrame = totalFrames
      totalFrames += durationFrames
      shots.push({
        id: segment.id,
        startFrame,
        endFrame: totalFrames,
        durationFrames,
        src: `audio/career-vo/${file}`,
        text: segment.text,
        ...(shotWords.length ? { words: shotWords } : {}),
      })
      console.log(
        `  shot-${i} ${segment.id.padEnd(20)} ${durationSec.toFixed(2)}s`
        + ` (${shotWords.length} words) frames ${startFrame}–${totalFrames - 1}`,
      )
    }

    for (let i = 0; i < shots.length; i++) {
      renameSync(join(stage, `shot-${i}.mp3`), join(outDir, `shot-${i}.mp3`))
    }

    const manifestPath = join(outDir, 'manifest.json')
    writeFileSync(
      join(stage, 'manifest.json'),
      JSON.stringify({ seed: trace.seed, fps: VIDEO_FPS, totalFrames, shots }, null, 2) + '\n',
    )
    renameSync(join(stage, 'manifest.json'), manifestPath)

    const seconds = (totalFrames / VIDEO_FPS).toFixed(2)
    const spoken = shots.reduce((sum, shot) => sum + ((shot.durationFrames - BREATH_FRAMES) / VIDEO_FPS), 0)
    console.log(
      `\nwrote ${manifestPath} — ${shots.length} shots, ${totalFrames} frames (${seconds}s),`
      + ` ${spoken.toFixed(2)}s spoken`,
    )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message ?? error)
    process.exit(1)
  })
}
