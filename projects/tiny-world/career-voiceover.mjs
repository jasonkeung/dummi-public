#!/usr/bin/env node
/**
 * Episode 2 voiceover generator — "Startup Equity vs. Big Tech".
 *
 * Audio-first workflow (same shape as `voiceover.mjs`):
 *   script → edge-tts → trim dead air → measure exact MP3 length with ffprobe
 *   → emit a frame-accurate manifest the Remotion timeline can drive.
 *
 * Every narration line is derived from `runCareerSim(seed).summary`, so the
 * audio can never drift away from the numbers on screen.
 *
 *   node career-voiceover.mjs [--seed 42] [--dry-run] [--out <dir>]
 */

import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCareerSim, COHORT_SIZE, YEARS } from './career-sim.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

const VIDEO_FPS = 30
/** A short breath after every line so cuts never clip the final consonant. */
const BREATH_FRAMES = 4
const DEFAULT_SEED = 42
const DEFAULT_VOICE = process.env.TTS_VOICE ?? 'en-US-GuyNeural'
const DEFAULT_RATE = process.env.TTS_RATE ?? '+14%'
const TARGET_WORDS_PER_SECOND = 3.7

// ---------------------------------------------------------------------------
// Number formatting for speech
// ---------------------------------------------------------------------------

/** `1042895 → "$1 million"`, `384579 → "$385 thousand"`, `10147000 → "$10.1 million"`. */
function speakMoney(amount) {
  const value = Math.round(amount)
  if (value >= 1_000_000) {
    const millions = (value / 1_000_000).toFixed(1)
    return `$${millions.replace(/\.0$/, '')} million`
  }
  const rounded = Math.round(value / 1_000) * 1_000
  return `$${rounded.toLocaleString('en-US')}`
}

const SMALL_NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
]
const TENS_WORDS = { 20: 'twenty', 30: 'thirty', 40: 'forty', 50: 'fifty', 60: 'sixty', 70: 'seventy', 80: 'eighty', 90: 'ninety' }

/** Narration reads more naturally with small counts spelled out. */
function speakNumber(value) {
  if (value < 20) return SMALL_NUMBER_WORDS[value]
  if (value % 10 === 0 && TENS_WORDS[value]) return TENS_WORDS[value]
  return String(value)
}

function speakPercent(fraction) {
  return `${Math.round(fraction * 100)} percent`
}

function words(text) {
  return text.trim().split(/\s+/).filter(Boolean).length
}

// ---------------------------------------------------------------------------
// Script — six punchy, data-driven beats (~3.7 words/sec)
// ---------------------------------------------------------------------------

/**
 * Build the narration from `summary` only. No invented numbers: every figure
 * below is read straight out of the deterministic trace.
 */
function capitalizeFirst(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function careerScript(trace) {
  const { summary } = trace
  const medians = summary.medianByArch
  const means = summary.meanByArch
  const failures = Math.round(summary.failureRateStartup * COHORT_SIZE)
  const unicornPayout = summary.topUnicorn?.payout ?? 0
  const rosterSize = trace.engineers.length

  const shots = [
    {
      id: 'hook_paradox',
      text: `We simulated ${rosterSize} software engineers for ${speakNumber(YEARS)} years. `
        + 'Startups had the highest average wealth, yet almost every one lost to a Big Tech job-hopper.',
    },
    {
      id: 'archetypes_intro',
      text: 'Four paths: loyal Big Tech, the Big Tech hopper, one startup bet, and a serial startup hopper. '
        + `${capitalizeFirst(speakNumber(COHORT_SIZE))} engineers each.`,
    },
    {
      id: 'hopper_vs_loyal',
      text: `Hopping every two years compounds raises: the typical hopper ends at ${speakMoney(medians.hopper)}, `
        + `while the loyal engineer stalls at ${speakMoney(medians.loyal)}.`,
    },
    {
      id: 'startup_lottery',
      text: summary.unicornCount > 0
        ? `${speakNumber(failures)} of our ${speakNumber(COHORT_SIZE)} startup bettors watched their equity go to zero. `
          + `Then one hits a unicorn: plus ${speakMoney(unicornPayout)}.`
        : `${speakNumber(failures)} of our ${speakNumber(COHORT_SIZE)} startup bettors watched their equity go to zero. `
          + 'Not one unicorn in this run.',
    },
    {
      id: 'median_vs_mean',
      text: 'You see, one unicorn drags the startup average to '
        + `${speakMoney(means.startup)}, but the middle startup engineer finishes last at ${speakMoney(medians.startup)}.`,
    },
    {
      id: 'payoff_verdict',
      text: `So hop for the median, bet for the mean, and remember: ${summary.unicornCount > 0 ? 'one' : 'no'} `
        + `winner in ${speakNumber(COHORT_SIZE)} pays for everything.`,
    },
  ]

  return shots.map((shot) => ({ ...shot, text: capitalizeFirst(shot.text) }))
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

function edgeTts(cli, text, outFile, voice, rate) {
  const shebang = readFileSync(cli, 'utf8').split('\n', 1)[0].match(/^#!\s*(\S*python[\d.]*)/)
  const result = shebang
    ? spawnSync(shebang[1], ['-c', EDGE_WORD_TIMING, text, voice, rate, outFile], { encoding: 'utf8' })
    : spawnSync(cli, ['--text', text, '--voice', voice, '--rate', rate, '--write-media', outFile], { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new Error(`edge-tts failed: ${result.error?.message ?? result.stderr}`)
  }
  return shebang ? JSON.parse(result.stdout) : []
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

// Edge pads every sentence with pauses. Keep one short natural breath and map
// the word-boundary clock through the exact same edit.
function tightenNarration(file, boundaries) {
  const duration = probeDuration(file)
  const report = runFfmpeg(['-i', file, '-af', 'silencedetect=n=-46dB:d=0.25', '-f', 'null', '-'])
  const cuts = [...report.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)]
    .map(([, from, to]) => ({
      start: Number(from) + 0.025,
      end: Number(to) >= duration - 0.025 ? duration : Number(to) - 0.12,
    }))
  const spans = []
  let start = 0
  for (const cut of cuts) {
    spans.push({ start, end: cut.start })
    start = cut.end
  }
  if (start < duration) spans.push({ start, end: duration })

  const tempo = 1.22
  const trims = spans.map(({ start, end }, i) => `[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${i}]`)
  const inputs = spans.map((_, i) => `[a${i}]`).join('')
  const filter = [...trims, `${inputs}concat=n=${spans.length}:v=0:a=1,atempo=${tempo}[voice]`].join(';')
  const tightened = file.replace(/\.mp3$/, '.tight.mp3')
  runFfmpeg(['-i', file, '-filter_complex', filter, '-map', '[voice]', '-b:a', '96k', tightened])
  renameSync(tightened, file)

  const toFrame = (ticks) => {
    const time = ticks / 10_000_000
    const removed = cuts.reduce((sum, { start, end }) => sum + Math.max(0, Math.min(time, end) - start), 0)
    return (time - removed) * VIDEO_FPS / tempo
  }
  return boundaries.map(({ word, offset, duration }) => ({
    word,
    startFrame: Math.floor(toFrame(offset)),
    endFrame: Math.ceil(toFrame(offset + duration)),
  }))
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { seed: DEFAULT_SEED, dryRun: false, out: undefined }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--seed' || arg === '--out') {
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
      } else {
        opts.out = value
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
      `  ${archetype.label.padEnd(15)} median ${money(summary.medianByArch[archetype.id]).padStart(11)}`
      + `   mean ${money(summary.meanByArch[archetype.id]).padStart(11)}`,
    )
  }
  console.log(`  median winner: ${summary.medianWinner}   mean winner: ${summary.meanWinner}`)
  console.log(`  startup equity wiped out: ${speakPercent(summary.failureRateStartup)} of ${COHORT_SIZE}`)
  if (summary.topUnicorn) {
    console.log(
      `  top unicorn: ${summary.topUnicorn.engineerId} — year ${summary.topUnicorn.year},`
      + ` ${money(summary.topUnicorn.payout)} payout, ${money(summary.topUnicorn.finalWealth)} final`,
    )
  }
  console.log('')
}

function printDryRun(shots) {
  console.log('6 career-narration beats (deterministic; derived from career-sim):\n')
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]
    const count = words(shot.text)
    const seconds = (count / TARGET_WORDS_PER_SECOND).toFixed(2)
    console.log(`[shot-${i}] ${shot.id}`)
    console.log(`  words:  ${count} (~${seconds}s at ${TARGET_WORDS_PER_SECOND} wps)`)
    console.log(`  text:   ${shot.text}`)
    console.log('')
  }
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
  console.log(`Generating career voiceover with edge-tts (${DEFAULT_VOICE}, ${DEFAULT_RATE}) -> ${outDir}\n`)

  const stage = mkdtempSync(join(outDir, '.career-vo-'))
  const shots = []
  let totalFrames = 0

  try {
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      const file = `shot-${i}.mp3`
      const stagedFile = join(stage, file)
      const boundaries = edgeTts(cli, segment.text, stagedFile, DEFAULT_VOICE, DEFAULT_RATE)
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
        `  shot-${i} ${segment.id.padEnd(16)} ${durationSec.toFixed(2)}s`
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
    console.log(`\nwrote ${manifestPath} — ${shots.length} shots, ${totalFrames} frames (${seconds}s)`)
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
