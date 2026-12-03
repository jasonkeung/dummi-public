#!/usr/bin/env node
/**
 * Pluggable voiceover generator for Coffee Street.
 *
 * Produces the same 6 shot-aligned narration lines as `studio/src/director.ts`
 * (`getNarrationScript`), then renders each line with whichever TTS provider is
 * available: OpenAI `tts-1`, ElevenLabs, or the `edge-tts` CLI.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { demo, START_CASH, DAILY_RENT } from './simulation.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Must stay in sync with studio/src/director.ts + studio/src/types.ts.
const VIDEO_FPS = 30
const SHOT_WINDOWS = [
  { id: 'hook_in_media_res', start: 0, end: 75 },
  { id: 'medium_moss', start: 75, end: 165 },
  { id: 'closeup_customer', start: 165, end: 300 },
  { id: 'wide_crowd', start: 300, end: 450 },
  { id: 'medium_peach', start: 450, end: 540 },
  { id: 'chart_payoff', start: 540, end: 660 },
]
const SHOP_SHORT_NAMES = ['MOSS', 'PEACH', 'BLUE']
const DEFAULT_AGENTS = ['Volume', 'Adaptive', 'Premium']

/** Mirror of `shortAgentLabel` in director.ts — keep both in sync. */
function shortAgentLabel(agent) {
  const raw = typeof agent === 'string' ? agent.trim() : ''
  if (!raw) return 'Agent'

  const segment = raw.split('/').filter((part) => part.length > 0).pop() ?? raw
  const lower = segment.replace(/^~+/, '').toLowerCase()

  if (lower.startsWith('claude')) return 'Claude'
  if (lower.startsWith('gpt') || lower.startsWith('chatgpt')) return 'GPT'
  if (lower.startsWith('gemini')) return 'Gemini'

  return segment
}

/** Mirror of `isLlmTrace` in director.ts — keep both in sync. */
function isLlmTrace(world) {
  const agents = Array.isArray(world?.agents) ? world.agents : []
  if (agents.some((agent) => typeof agent === 'string' && agent.includes('/'))) return true
  if (agents.length !== DEFAULT_AGENTS.length) return agents.length > 0
  return agents.some((agent, index) => agent !== DEFAULT_AGENTS[index])
}

function formatDollar(amount) {
  return `$${Math.round(Math.abs(amount)).toLocaleString('en-US')}`
}

function formatSignedDollar(amount) {
  return `${amount >= 0 ? '+' : '-'}${formatDollar(amount)}`
}

/** Prices are integers 3–10 (see `validateDecision`); TTS reads words faster. */
const PRICE_WORDS = {
  3: 'three',
  4: 'four',
  5: 'five',
  6: 'six',
  7: 'seven',
  8: 'eight',
  9: 'nine',
  10: 'ten',
}

function spokenPrice(price) {
  return PRICE_WORDS[price] ?? formatDollar(price)
}

/** "10 grand" reads faster than "$10,000" and stays exact for round cash. */
function spokenStartCash() {
  const thousands = START_CASH / 1000
  return Number.isInteger(thousands) ? `${thousands} grand` : formatDollar(START_CASH)
}

/** Mirror of `summarizeWorld` in director.ts — keep both in sync. */
function summarizeWorld(world) {
  const totalSold = [0, 0, 0]
  const finalCash = [
    world.cash[0] ?? START_CASH,
    world.cash[1] ?? START_CASH,
    world.cash[2] ?? START_CASH,
  ]
  const day1Prices = [3, 6, 7]
  const day2Prices = [3, 6, 7]
  let minPrice = Number.POSITIVE_INFINITY

  for (const event of world.events) {
    if (event.type === 'open') {
      for (const decision of event.decisions) {
        const price = decision?.price
        if (Number.isFinite(price) && price < minPrice) minPrice = price
      }
      if (event.day === 1) {
        for (let i = 0; i < 3; i++) day1Prices[i] = event.decisions[i]?.price ?? day1Prices[i]
      } else if (event.day === 2) {
        for (let i = 0; i < 3; i++) day2Prices[i] = event.decisions[i]?.price ?? day2Prices[i]
      }
    } else if (event.type === 'close') {
      for (let i = 0; i < 3; i++) {
        totalSold[i] += event.results[i]?.sold ?? 0
        if (Number.isFinite(event.results[i]?.cash)) finalCash[i] = event.results[i].cash
      }
    }
  }

  const net = [
    finalCash[0] - START_CASH,
    finalCash[1] - START_CASH,
    finalCash[2] - START_CASH,
  ]
  let busiestIndex = 0
  let winnerIndex = 0
  for (let i = 1; i < 3; i++) {
    if (totalSold[i] > totalSold[busiestIndex]) busiestIndex = i
    if (finalCash[i] > finalCash[winnerIndex]) winnerIndex = i
  }

  const allLost = net.every((value) => value < 0)
  const llm = isLlmTrace(world)
  const labels = [0, 1, 2].map((index) => {
    const agent = world.agents?.[index]
    return llm && typeof agent === 'string' && agent.trim().length > 0
      ? shortAgentLabel(agent)
      : SHOP_SHORT_NAMES[index]
  })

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

/** Mirror of `finishingOrder` in director.ts — best cash first. */
function finishingOrder(summary) {
  return [0, 1, 2].sort((a, b) => summary.net[b] - summary.net[a] || a - b)
}

/** Mirror of `allLostNarrationForShot` in director.ts — keep both in sync. */
function allLostNarrationForShot(shot, summary) {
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

/** Mirror of `narrationForShot` in director.ts — keep both in sync. */
function narrationForShot(shot, summary) {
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

/** Mirror of `getNarrationScript` in director.ts — keep both in sync. */
function getNarrationScript(world) {
  const summary = summarizeWorld(world)
  return SHOT_WINDOWS.map((window) => ({
    shot: window.id,
    startFrame: window.start,
    endFrame: window.end,
    text: narrationForShot(window.id, summary),
  }))
}

function parseArgs(argv) {
  const opts = { trace: undefined, dryRun: false, out: undefined }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--trace' || arg === '--out') {
      const value = argv[++i]
      if (value === undefined) {
        console.error(`Missing value for ${arg}`)
        process.exit(2)
      }
      if (arg === '--trace') opts.trace = value
      else opts.out = value
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node voiceover.mjs [--trace path/to/trace.json] [--dry-run] [--out studio/public/audio/vo]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  return opts
}

function edgeTtsAvailable() {
  const result = spawnSync('edge-tts', ['--help'], { encoding: 'utf8' })
  return result.error === undefined
}

function edgeTts(text, outFile, voice, rate) {
  const result = spawnSync(
    'edge-tts',
    ['--text', text, '--voice', voice, '--rate', rate, '--write-media', outFile],
    { encoding: 'utf8' },
  )
  if (result.error || result.status !== 0) {
    throw new Error(`edge-tts failed: ${result.error?.message ?? result.stderr}`)
  }
}

async function openaiTts(text, outFile, voice) {
  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'tts-1', voice, input: text, response_format: 'mp3' }),
  })
  if (!response.ok) {
    throw new Error(`OpenAI TTS failed (${response.status}): ${await response.text()}`)
  }
  writeFileSync(outFile, Buffer.from(await response.arrayBuffer()))
}

async function elevenlabsTts(text, outFile, voiceId, modelId) {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': process.env.ELEVENLABS_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({ text, model_id: modelId }),
  })
  if (!response.ok) {
    throw new Error(`ElevenLabs TTS failed (${response.status}): ${await response.text()}`)
  }
  writeFileSync(outFile, Buffer.from(await response.arrayBuffer()))
}

function chooseProvider() {
  if (process.env.OPENAI_API_KEY) {
    const voice = process.env.TTS_VOICE ?? 'onyx'
    return { name: 'openai', generate: (text, out) => openaiTts(text, out, voice) }
  }

  if (process.env.ELEVENLABS_API_KEY) {
    const voiceId = process.env.ELEVENLABS_VOICE_ID ?? '21m00Tcm4TlvDq8ikWAM'
    const modelId = process.env.ELEVENLABS_MODEL_ID ?? 'eleven_monolingual_v1'
    return { name: 'elevenlabs', generate: (text, out) => elevenlabsTts(text, out, voiceId, modelId) }
  }

  if (edgeTtsAvailable()) {
    const voice = process.env.TTS_VOICE ?? 'en-US-GuyNeural'
    // Short-form needs a brisk read; +15% keeps every line inside its shot.
    const rate = process.env.TTS_RATE ?? '+15%'
    return { name: 'edge-tts', generate: (text, out) => edgeTts(text, out, voice, rate) }
  }

  console.error(
    [
      'No TTS provider available. To generate the voiceover, do one of:',
      '  1. export OPENAI_API_KEY=...     (OpenAI tts-1, voice `onyx` or `TTS_VOICE`)',
      '  2. export ELEVENLABS_API_KEY=... (ElevenLabs TTS)',
      '  3. pip install edge-tts         (then make sure `edge-tts` is on PATH)',
      '',
      'Re-run with --dry-run to preview the 6 narration lines without any API calls.',
    ].join('\n'),
  )
  process.exit(1)
}

function printDryRun(segments) {
  console.log('6 shot narration segments (deterministic; matches director.ts):\n')
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const maxSeconds = ((segment.endFrame - segment.startFrame) / VIDEO_FPS).toFixed(2)
    console.log(`[shot-${i}]`)
    console.log(`  shot:       ${segment.shot}`)
    console.log(`  startFrame: ${segment.startFrame}`)
    console.log(`  endFrame:   ${segment.endFrame}`)
    console.log(`  maxSeconds: ${maxSeconds}s`)
    console.log(`  text:       ${segment.text}`)
    console.log('')
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const world = args.trace ? JSON.parse(readFileSync(resolve(args.trace), 'utf8')) : demo(42)
  const segments = getNarrationScript(world)

  if (args.dryRun) {
    printDryRun(segments)
    return
  }

  const outDir = resolve(args.out ?? join(__dirname, 'studio', 'public', 'audio', 'vo'))
  mkdirSync(outDir, { recursive: true })

  const provider = chooseProvider()
  console.log(`Generating voiceover with ${provider.name} -> ${outDir}`)

  const manifest = []
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const file = `shot-${i}.mp3`
    await provider.generate(segment.text, join(outDir, file))
    manifest.push({ shot: segment.shot, startFrame: segment.startFrame, file })
    console.log(`  wrote ${file}`)
  }

  const manifestPath = join(outDir, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`wrote ${manifestPath}`)
}

main().catch((error) => {
  console.error(error.message ?? error)
  process.exit(1)
})
