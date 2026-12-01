/**
 * Accurate speech-to-text with Whisper on Groq: one request per sentence, no retries.
 * Only used for free talk and for phrases the Windows recognizer was unsure of.
 */
import { SHAPE_KINDS } from '../src/shapes'
import type { DeckItem } from '../src/types'

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const DEFAULT_MODEL = 'whisper-large-v3-turbo'

export function whisperReady(): boolean {
  return Boolean(process.env.GROQ_API_KEY)
}

/**
 * Names Whisper should expect, so it spells them right instead of guessing ("Nova", not "Noah").
 * Whisper reads this as earlier text, so it is written as a short sentence list.
 */
export function vocabulary(deck: DeckItem[]): string {
  const names = [
    'Nova',
    'Jarvis',
    ...SHAPE_KINDS.map((kind) => kind.name),
    ...deck.map((item) => item.name),
  ]
  return `Nova, Jarvis. Names: ${[...new Set(names)].join(', ')}.`.slice(0, 800)
}

/** Text of one spoken sentence (a 16 kHz WAV). */
export async function transcribe(wav: ArrayBuffer, prompt: string): Promise<string> {
  const key = process.env.GROQ_API_KEY
  if (!key) throw new Error('No GROQ_API_KEY in .env')
  const form = new FormData()
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', process.env.WHISPER_MODEL || DEFAULT_MODEL)
  form.append('language', 'en')
  form.append('temperature', '0')
  form.append('response_format', 'json')
  form.append('prompt', prompt)
  const response = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`Whisper ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const data = (await response.json()) as { text?: string }
  return (data.text ?? '').trim()
}

/** Whisper sometimes invents a line for silence or noise; treat these as nothing heard. */
export function isNoise(text: string): boolean {
  const plain = text.toLowerCase().replace(/[^a-z ]+/g, '').trim()
  return !plain || /^(thank you|thanks for watching|you|bye|okay|so)$/.test(plain)
}
