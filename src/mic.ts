/**
 * Keeps the microphone open and cuts it into spoken sentences, so the last thing you said
 * can be sent to Whisper for an accurate transcript. Nothing is stored or sent on its own.
 */

/** Whisper's native rate. */
const RATE = 16000
/** Kept before speech starts, so the first word is not clipped. */
const PRE_ROLL_MS = 350
/** A pause this long ends a sentence. */
const END_SILENCE_MS = 750
/** Longest sentence kept. */
const MAX_MS = 15000
/** Sentences finished longer ago than this are forgotten. */
const KEEP_MS = 8000

type Chunk = { t: number; samples: Float32Array; loud: boolean }
type Utterance = { start: number; end: number; samples: Float32Array }

export type Mic = {
  start(): Promise<void>
  /** Loudness now, 0–1, for a level meter. */
  level(): number
  /**
   * The sentence just spoken. If you are still speaking it waits for the end (up to `waitMs`).
   * Returns a 16 kHz mono WAV, or null when nothing recent was heard.
   */
  lastUtterance(waitMs?: number): Promise<Blob | null>
}

/** Average down to 16 kHz. */
function downsample(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === RATE) return input
  const ratio = fromRate / RATE
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < out.length; i += 1) {
    const from = Math.floor(i * ratio)
    const to = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = from; j < to; j += 1) sum += input[j]
    out[i] = sum / Math.max(1, to - from)
  }
  return out
}

/** 16-bit PCM WAV. */
export function toWav(samples: Float32Array, rate = RATE): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

function join(chunks: Chunk[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.samples.length, 0)
  const out = new Float32Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk.samples, at)
    at += chunk.samples.length
  }
  return out
}

export function createMic(): Mic {
  let level = 0
  /** Background loudness, learned while nobody speaks. */
  let floor = 0.005
  const recent: Chunk[] = []
  let current: Chunk[] | null = null
  let lastLoud = 0
  let utterances: Utterance[] = []

  function onChunk(samples: Float32Array, t: number): void {
    let sum = 0
    for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i]
    const rms = Math.sqrt(sum / Math.max(1, samples.length))
    level = Math.min(1, rms * 8)
    const loud = rms > Math.max(0.012, floor * 3)
    if (!loud && !current) floor = floor * 0.97 + rms * 0.03
    const chunk = { t, samples, loud }

    recent.push(chunk)
    while (recent.length && t - recent[0].t > PRE_ROLL_MS) recent.shift()

    if (loud) lastLoud = t
    if (!current && loud) {
      current = [...recent]
    } else if (current) {
      current.push(chunk)
      const length = t - current[0].t
      if (t - lastLoud > END_SILENCE_MS || length > MAX_MS) {
        // Keep only sentences with some real speech in them, not a cough or a click.
        const loudMs = current.filter((c) => c.loud).length * ((samples.length / RATE) * 1000)
        if (loudMs > 250) utterances.push({ start: current[0].t, end: t, samples: join(current) })
        current = null
      }
    }
    utterances = utterances.filter((u) => t - u.end < KEEP_MS)
  }

  return {
    async start(): Promise<void> {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        video: false,
      })
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      // ScriptProcessor is old but simple, and enough for speech.
      const processor = context.createScriptProcessor(4096, 1, 1)
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0)
        onChunk(downsample(new Float32Array(input), context.sampleRate), performance.now())
      }
      const mute = context.createGain()
      mute.gain.value = 0
      source.connect(processor)
      processor.connect(mute)
      mute.connect(context.destination)
    },

    level(): number {
      return level
    },

    async lastUtterance(waitMs = 3000): Promise<Blob | null> {
      const asked = performance.now()
      // Still talking: wait for the sentence to finish.
      while (current && performance.now() - asked < waitMs) {
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
      const latest = utterances[utterances.length - 1]
      if (!latest || performance.now() - latest.end > KEEP_MS) return null
      utterances = utterances.filter((u) => u !== latest)
      return toWav(latest.samples)
    },
  }
}
