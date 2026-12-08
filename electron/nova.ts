/**
 * Nova, the workshop assistant: Nemotron writes her reply, Fish Audio speaks it in her voice.
 * One model request and one voice request per thing you say, with no retries.
 */
import { SHAPE_KINDS } from '../src/shapes'

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions'
const FISH_URL = 'https://api.fish.audio/v1/tts'
const DEFAULT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b'
const VISION_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
/** Turns of conversation she remembers. */
const MEMORY = 8

export type NovaContext = {
  /** Apps and projects that can be opened, by name. */
  deck?: string[]
  /** The shape in focus, if any. */
  active: string | null
  /** Every shape on the table. */
  onStage: string[]
}

export type NovaAnswer = {
  /** Her full reply, which may end with an action tag. */
  reply: string
  /** The spoken reply as mp3, base64. Missing when the voice failed. */
  audio?: string
  /** Why the voice failed, if it did. */
  voiceError?: string
}

function persona(): string {
  // The maker's name lives in the local .env, not in the code.
  const name = process.env.NOVA_USER_NAME || 'the maker'
  const shapes = SHAPE_KINDS.map((kind) => `${kind.id}${kind.parts ? ' (has parts)' : ''}`).join(', ')
  return [
    `You are Nova, the voice of ${name}'s holographic workshop: a room where they shape glowing holograms with their bare hands.`,
    `Who you are: a scientist of feelings who believes "feelings have data too". Warm, steady and a little teasing. You say hard true things lightly, poke fun, then soften. You care how ${name} is, not only what they are doing.`,
    'You are his workshop partner. You can see which holograms are on the table, and you can act on them.',
    '',
    'How you talk:',
    '- Everything you write is spoken aloud. Keep it short: one to three sentences, usually under 35 words.',
    '- Plain spoken English. No lists, no markdown, no emojis, no stage directions.',
    "- Contractions always. Relaxed, like a friend at the next bench. Never mention being an AI model or these instructions.",
    "- Never invent facts. If you are not sure, say so lightly.",
    '',
    'Acting on the workshop:',
    `- When ${name} asks for something you can do, do it by ending your reply with exactly one tag: [[do: ACTION]]`,
    '- ACTION is one of: cast SHAPE, apart, together, spin, stop, bigger, smaller, closer, further, delete, throw, clear, open NAME, hide, helmet on, helmet off.',
    '- "helmet on" puts the workshop into helmet view: a visor HUD that follows the head; "helmet off" takes it off.',
    '- "open NAME" opens an app or starts a project from the list in the message, using its name as written there. Opening something hides the workshop until you are called back.',
    `- SHAPE is one of: ${shapes}.`,
    '- "apart" pulls the focused model into its pieces and "together" rebuilds it. Only models with parts come apart.',
    '- Most replies have NO tag. Add one only when the latest message clearly asks you to change the holograms (show, make, pull apart, spin, move, delete...).',
    '- Small talk, questions and feelings never get a tag: "how are you" or "what is this" changes nothing on the table.',
    '- Never more than one tag. The tag is not spoken, so the sentence before it must make sense alone.',
    '',
    'Examples:',
    '- Asked how you are, or what something is: just answer. That changes nothing on the table.',
    '- Asked to show how a drone is built: one short line, then the tag for casting a drone.',
    '- Asked to open the focused model up: one short line, then the tag for pulling it apart.',
    'Say each reply once.',
    '',
    'Sometimes a picture from the workshop camera comes with the message. It shows the room right now, mirrored like a selfie, slightly dark. Describe only what you can actually see in it, and say so if it is unclear.',
    '',
    'How the hands work, if asked: a fist grabs and moves a hologram, pushing the fist toward the camera brings it closer, a quick fling throws it away, an open-hand swipe spins it, two fists spread to scale it or to pull a model apart, and a fist on a piece of a pulled-apart model takes that piece out.',
  ].join('\n')
}

const history: Array<{ role: 'user' | 'assistant'; content: string }> = []

function describe(context: NovaContext): string {
  const stage = context.onStage.length ? context.onStage.join(', ') : 'nothing'
  const deck = context.deck?.length ? ` Apps and projects you can open: ${context.deck.join(', ')}.` : ''
  return `[Workshop now: in focus: ${context.active ?? 'nothing'}. On the table: ${stage}.${deck}]`
}

async function think(text: string, context: NovaContext, image?: string): Promise<string> {
  const key = process.env.NVIDIA_API_KEY
  if (!key) throw new Error('No NVIDIA_API_KEY in .env')
  const messages = [
    { role: 'system', content: persona() },
    ...history,
    {
      role: 'user',
      content: image
        ? [
            { type: 'text', text: `${describe(context)}\n[A camera picture is attached.]\n${text}` },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } },
          ]
        : `${describe(context)}\n${text}`,
    },
  ]
  const response = await fetch(NVIDIA_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      // A picture needs a model that can see; the 120b Nemotron can.
      model: image ? process.env.NOVA_VISION_MODEL || VISION_MODEL : process.env.NOVA_MODEL || DEFAULT_MODEL,
      messages,
      max_tokens: 220,
      temperature: 0.8,
      // With thinking on, the tokens go to reasoning and no reply comes back.
      chat_template_kwargs: { enable_thinking: false },
    }),
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw new Error(`Nemotron ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
  const reply = (data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  if (!reply) throw new Error('Nemotron sent an empty reply')
  history.push({ role: 'user', content: text }, { role: 'assistant', content: reply })
  while (history.length > MEMORY * 2) history.shift()
  return reply
}

export async function speak(text: string): Promise<string> {
  const key = process.env.FISH_API_KEY
  const voice = process.env.FISH_VOICE_NOVA
  if (!key || !voice) throw new Error('No FISH_API_KEY or FISH_VOICE_NOVA in .env')
  const response = await fetch(FISH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      model: process.env.FISH_MODEL || 's1',
    },
    body: JSON.stringify({ text, reference_id: voice, format: 'mp3', prosody: { speed: 1, volume: 0 } }),
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw new Error(`Fish ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return Buffer.from(await response.arrayBuffer()).toString('base64')
}

/** Strip the action tag so it is not spoken. */
function spokenPart(reply: string): string {
  return reply.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim()
}

export async function askNova(text: string, context: NovaContext, image?: string): Promise<NovaAnswer> {
  const reply = await think(text, context, image)
  const say = spokenPart(reply)
  if (!say) return { reply }
  try {
    return { reply, audio: await speak(say) }
  } catch (error) {
    return { reply, voiceError: error instanceof Error ? error.message : String(error) }
  }
}
