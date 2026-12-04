#!/usr/bin/env node
import {execFile, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
const publicAudio = join(here, 'studio/public/audio')
const out = join(publicAudio, 'pigeonhole')
const fps = 30
const sampleRate = 48_000
const samplesPerFrame = sampleRate / fps
const voice = 'en-US-AndrewNeural'
const rate = '+8%'
const breathFrames = 6

// Each cue is [id, spoken anchor, occurrence, sound, gain]. The frame is shared
// by the director and the SFX stem, so retiming narration also moves the hits.
const script = [
  ['hook_nyc', 'Right now, two strangers in New York City have the exact same number of hairs on their head—and I can prove it without counting a single one.', [
    ['pair', 'same', 1, 'chime', 0.11],
  ]],
  ['socks_warmup', 'Start simple. Suppose your drawer has black socks and blue socks in the dark. Pull one—black. Pull two—blue. Pull a third sock, and a match is guaranteed.', [
    ['sock1', 'black', 2, 'pop', 0.14],
    ['sock2', 'blue', 2, 'pop', 0.14],
    ['sock3', 'match', 1, 'chime', 0.17],
  ]],
  ['pigeons_rule', "That's the Pigeonhole Principle. Put four pigeons into three holes, and at least one hole gets squeezed. More items than containers means a collision is forced.", [
    ['hop1', 'holes', 1, 'pop', 0.13],
    ['hop2', 'and', 1, 'pop', 0.13],
    ['hop3', 'least', 1, 'pop', 0.13],
    ['squeeze', 'squeezed', 1, 'soldout', 0.16],
    ['rule', 'collision', 1, 'chime', 0.12],
  ]],
  ['nyc_proof', 'Now zoom out to New York. A human head holds at most about one hundred fifty thousand hairs—so picture one hundred fifty thousand buckets. Drop eight point three million New Yorkers in, and at least fifty-six people must share an exact hair count.', [
    ['buckets', 'buckets', 1, 'tick', 0.09],
    ['population', 'million', 1, 'tick', 0.09],
    ['overflow', 'fifty', 3, 'soldout', 0.14],
  ]],
  ['zip_compression', "Every programmer hits this exact wall. Why can't a ZIP app shrink every file? Take all sixteen four-bit files. There are only fourteen shorter files possible. Two different files get forced into the same compressed code—unzip it, and the computer has no idea which file was yours.", [
    ['inputs', 'sixteen', 1, 'tick', 0.09],
    ['slots', 'fourteen', 1, 'tick', 0.09],
    ['collision', 'same', 1, 'soldout', 0.17],
    ['glitch', 'no', 1, 'soldout', 0.21],
  ]],
  ['loop_payoff', "Socks, cities, or code—when items outnumber slots, a collision is mathematically unavoidable. And that's why...", [
    ['finalRule', 'collision', 1, 'chime', 0.16],
  ]],
]

const streamWords = `
import asyncio, json, sys, edge_tts

async def main():
    text, voice, rate, output = sys.argv[1:]
    words = []
    with open(output, "wb") as audio:
        async for part in edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary").stream():
            if part["type"] == "audio":
                audio.write(part["data"])
            elif part["type"] == "WordBoundary":
                words.append([part["text"], part["offset"], part["duration"]])
    print(json.dumps(words))

asyncio.run(main())
`

function run(command, args) {
  const result = spawnSync(command, args, {maxBuffer: 32 * 1024 * 1024})
  if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr.toString())
  return result
}

const ffmpeg = (args) => run('ffmpeg', ['-nostdin', '-hide_banner', ...args])
const exec = promisify(execFile)

async function narrate(python, stage, [id, text, anchors]) {
  const mp3 = join(stage, id + '.mp3')
  let boundaries
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const {stdout} = await exec(python, ['-c', streamWords, text, voice, rate, mp3], {timeout: 30_000})
      boundaries = JSON.parse(stdout)
      if (!boundaries.length) throw new Error('Empty word boundaries')
      break
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1000))
    }
  }

  const duration = Number(run('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', mp3,
  ]).stdout)
  if (!(duration > 0)) throw new Error(`Invalid narration duration for ${id}`)
  const pcm = ffmpeg(['-i', mp3, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-']).stdout
  const toSamples = (ticks) => Math.round(ticks * sampleRate / 10_000_000)
  const rawWords = boundaries.map(([word, offset, length]) => ({
    word, start: toSamples(offset), end: toSamples(offset + length),
  }))
  // Keep the speech waveform and short breaths intact. Only trim excessive
  // gaps between words and surplus silence around each separately voiced shot.
  const cuts = []
  const head = Math.max(0, rawWords[0].start - Math.round(0.055 * sampleRate))
  const tail = Math.min(pcm.length / 2, rawWords.at(-1).end + Math.round(0.065 * sampleRate))
  for (let index = 1; index < rawWords.length; index++) {
    const {end} = rawWords[index - 1]
    const {start} = rawWords[index]
    if ((start - end) / sampleRate > 0.46) {
      cuts.push([end + Math.round(0.16 * sampleRate), start - Math.round(0.13 * sampleRate)])
    }
  }
  const clips = []
  let cursor = head
  for (const [from, to] of cuts) {
    clips.push(pcm.subarray(cursor * 2, from * 2))
    cursor = to
  }
  clips.push(pcm.subarray(cursor * 2, tail * 2))
  const voicePcm = Buffer.concat(clips)
  const editedFrame = (sample) => (sample - head - cuts.reduce(
    (removed, [from, to]) => removed + Math.max(0, Math.min(to, sample) - from), 0,
  )) / samplesPerFrame
  const speechFrames = Math.ceil(voicePcm.length / 2 / samplesPerFrame)
  const words = rawWords.map(({word, start, end}) => ({
    word,
    startFrame: Math.max(0, Math.floor(editedFrame(start))),
    endFrame: Math.min(speechFrames, Math.ceil(editedFrame(end))),
  }))
  const events = anchors.map(([eventId, anchor, occurrence, sound, gain]) => {
    const matches = words.filter(({word}) => word.toLowerCase().split(/[^a-z]+/).includes(anchor))
    const word = matches[occurrence - 1]
    if (!word) throw new Error(`Missing cue anchor ${anchor} #${occurrence} in ${id}`)
    return {id: eventId, frame: Math.max(3, word.startFrame), sound, gain}
  })
  console.log(`${id}: ${words.length} words, ${(speechFrames / fps).toFixed(2)} s`)
  return {id, text, words, events, speechFrames, voicePcm}
}

function wav(pcm, channels) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * channels * 2, 28)
  header.writeUInt16LE(channels * 2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function stereoPcm(left, right, gain = 1) {
  const pcm = Buffer.alloc(left.length * 4)
  const encode = (value) => Math.round(Math.max(-1, Math.min(1, value * gain)) * 32767)
  for (let i = 0; i < left.length; i++) {
    pcm.writeInt16LE(encode(left[i]), i * 4)
    pcm.writeInt16LE(encode(right[i]), i * 4 + 2)
  }
  return pcm
}

function loudness(file, mono = false) {
  const report = ffmpeg(['-i', file, '-af', mono ? 'pan=stereo|c0=c0|c1=c0,ebur128' : 'ebur128', '-f', 'null', '-']).stderr.toString()
  const integrated = Number([...report.matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1])
  if (!Number.isFinite(integrated)) throw new Error(`Unable to measure loudness for ${file}`)
  return integrated
}

function music(manifest) {
  const count = manifest.totalFrames * samplesPerFrame
  const left = new Float32Array(count)
  const right = new Float32Array(count)
  const beat = 60 / 110
  const note = (time, midi, duration, level, pan = 0) => {
    const start = Math.round(time * sampleRate)
    const hz = 440 * 2 ** ((midi - 69) / 12)
    const end = Math.min(count - start, Math.round(duration * sampleRate))
    for (let i = 0; i < end; i++) {
      const t = i / sampleRate
      const phase = 2 * Math.PI * hz * t
      const wave = Math.sin(phase) + 0.12 * Math.sin(phase * 2) * Math.exp(-t * 15)
      const env = Math.min(1, t / 0.008, (duration - t) / 0.045) * Math.exp(-t * 3.8)
      left[start + i] += wave * env * level * Math.sqrt(0.5 - pan / 2)
      right[start + i] += wave * env * level * Math.sqrt(0.5 + pan / 2)
    }
  }
  const acts = [
    {root: 45, notes: [69, 72, 76, 79], step: 0.5, pattern: [0, 2, 1, 3, 2, 1, 0, 2]},
    {root: 48, notes: [67, 72, 76, 79], step: 0.5, pattern: [0, 1, 2, 1, 3, 2, 1, 0]},
    {root: 43, notes: [67, 71, 74, 76], step: 0.5, pattern: [0, 1, 3, 2, 0, 2, 1, 3]},
    {root: 41, notes: [65, 69, 72, 76], step: 0.25, pattern: [0, 1, 2, 1, 0, 2, 1, 3]},
    {root: 40, notes: [64, 67, 71, 77], step: 0.5, pattern: [0, 1, 2, 0, 3, 2, 1, 2]},
    {root: 48, notes: [60, 64, 67, 72], step: 1, pattern: [0, 2, 1, 3]},
  ]
  const speaking = new Uint8Array(manifest.totalFrames)
  manifest.shots.forEach((shot, act) => {
    const {root, notes, step, pattern} = acts[act]
    const start = shot.startFrame / fps
    const end = shot.endFrame / fps
    for (let i = 0; start + i * beat * step < end; i++) {
      const time = start + i * beat * step
      const duration = Math.min(0.39, end - time)
      note(time, notes[pattern[i % pattern.length]], duration, i % 2 ? 0.068 : 0.095, i % 2 ? 0.29 : -0.29)
      if (i % Math.round(1 / step) === 0) {
        note(time, root, Math.min(0.49, end - time), 0.11)
      }
      if (act === 5 && i % 2 === 0) {
        notes.slice(1, 3).forEach((midi, n) => note(time, midi, Math.min(0.8, end - time), 0.058, (n - 0.5) * 0.7))
      }
    }
    for (const {startFrame, endFrame} of shot.words) {
      speaking.fill(1, shot.startFrame + startFrame, shot.startFrame + endFrame)
    }
  })
  const zip = manifest.shots.find(({id}) => id === 'zip_compression')
  const cut = (zip.startFrame + zip.events.find(({id}) => id === 'glitch').frame) * samplesPerFrame
  const resume = cut + 1.5 * sampleRate
  let duck = 1
  for (let i = 0; i < count; i++) {
    const target = speaking[Math.floor(i / samplesPerFrame)] ? 10 ** (-3 / 20) : 1
    duck += (target - duck) / (target < duck ? 240 : 960)
    const dropout = i < cut ? Math.min(1, (cut - i) / 300) : Math.max(0, Math.min(1, (i - resume) / 600))
    const gain = duck * dropout * Math.min(1, (count - 1 - i) / 2400)
    left[i] *= gain
    right[i] *= gain
  }
  return [left, right]
}

function writeSfx(manifest, path) {
  const decoded = new Map()
  const samples = new Float32Array(manifest.totalFrames * samplesPerFrame)
  for (const shot of manifest.shots) {
    for (const event of shot.events) {
      if (!decoded.has(event.sound)) {
        const input = join(publicAudio, 'sfx', event.sound + '.wav')
        decoded.set(event.sound, ffmpeg(['-i', input, '-ar', String(sampleRate), '-ac', '1', '-f', 's16le', '-']).stdout)
      }
      const sound = decoded.get(event.sound)
      const start = (shot.startFrame + event.frame - 3) * samplesPerFrame
      for (let i = 0; i < sound.length / 2 && start + i < samples.length; i++) {
        samples[start + i] += sound.readInt16LE(i * 2) / 32768 * event.gain
      }
    }
  }
  writeFileSync(path, wav(stereoPcm(samples, samples), 2))
}

async function main() {
  const cli = run('which', ['edge-tts']).stdout.toString().trim()
  const python = readFileSync(cli, 'utf8').match(/^#!\s*(\S*python[\d.]*)/)?.[1]
  if (!python) throw new Error('The edge-tts entry point must point to its Python installation for word timings')
  const stage = mkdtempSync(join(tmpdir(), 'pigeonhole-audio-'))
  try {
    const speech = await Promise.all(script.map((shot) => narrate(python, stage, shot)))
    const clips = []
    let totalFrames = 0
    const shots = speech.map(({voicePcm, speechFrames, ...shot}, index) => {
      const startFrame = totalFrames
      totalFrames += speechFrames + (index < speech.length - 1 ? breathFrames : 0)
      clips.push(voicePcm, Buffer.alloc((totalFrames - startFrame) * samplesPerFrame * 2 - voicePcm.length))
      if (index > 0) shot.events.unshift({id: 'entrance', frame: 3, sound: 'whoosh', gain: 0.09})
      return {...shot, startFrame, endFrame: totalFrames}
    })
    const manifest = {fps, totalFrames, shots}
    const voicePath = join(stage, 'voice.wav')
    const musicPath = join(stage, 'music.wav')
    writeFileSync(voicePath, wav(Buffer.concat(clips), 1))
    const [left, right] = music(manifest)
    writeFileSync(musicPath, wav(stereoPcm(left, right), 2))
    const adjust = loudness(voicePath, true) - 11 - loudness(musicPath)
    writeFileSync(musicPath, wav(stereoPcm(left, right, 10 ** (adjust / 20)), 2))
    writeSfx(manifest, join(stage, 'sfx.wav'))
    writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    mkdirSync(out, {recursive: true})
    for (const filename of ['voice.wav', 'music.wav', 'sfx.wav', 'manifest.json']) {
      const target = join(out, filename)
      // The temp directory may be on a different filesystem from the worktree.
      writeFileSync(target + '.tmp', readFileSync(join(stage, filename)))
      renameSync(target + '.tmp', target)
    }
    console.log(`Rendered three stems, ${totalFrames} frames (${(totalFrames / fps).toFixed(3)} s)`)
  } finally {
    rmSync(stage, {recursive: true, force: true})
  }
}

await main()
