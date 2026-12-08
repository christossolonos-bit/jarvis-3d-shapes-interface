import { SHAPE_KINDS, spokenNames } from './shapes'
import type { DeckItem } from './types'

/** Something the workshop can do, from a quick spoken command or from Nova's reply. */
export type WorkshopAction =
  | { kind: 'cast'; shapeId: string }
  | { kind: 'apart' }
  | { kind: 'together' }
  | { kind: 'spin' }
  | { kind: 'stop' }
  | { kind: 'bigger' }
  | { kind: 'smaller' }
  | { kind: 'closer' }
  | { kind: 'further' }
  | { kind: 'delete' }
  | { kind: 'throw' }
  | { kind: 'clear' }
  | { kind: 'launch'; id: string }
  | { kind: 'folder'; id: string }
  | { kind: 'hide' }
  | { kind: 'camera'; on: boolean }
  | { kind: 'helmet'; on: boolean }
  | { kind: 'back' }

/** Apps and projects on the command deck, which voice can open. Set once the deck is loaded. */
let launchables: DeckItem[] = []

export function setLaunchables(items: DeckItem[]): void {
  launchables = items
}

/** Words that open an app or start a project: "open YouTube", "start Story Maker". */
export const LAUNCH_WORDS = ['open up', 'open', 'start', 'launch', 'run', 'go to', 'bring up', 'pull up', 'show me', 'play', 'check']

function launchableIn(words: string): string | null {
  const names = launchables.flatMap((item) => [item.name, ...(item.also ?? [])].map((name) => ({ id: item.id, name: plain(name) })))
  names.sort((a, b) => b.name.length - a.name.length)
  const padded = ` ${words} `
  const spaced = names.find((entry) => entry.name && padded.includes(` ${entry.name} `))
  if (spaced) return spaced.id
  // Whisper may join or split words ("StoryMaker", "You Tube"): compare without spaces too.
  const squashed = words.replace(/ /g, '')
  return names.find((entry) => entry.name.length >= 4 && squashed.includes(entry.name.replace(/ /g, '')))?.id ?? null
}

/** Words that wake the assistant. */
export const WAKE_WORDS = ['hey jarvis', 'jarvis', 'hey nova', 'nova']

/** Fixed phrases for each action. The speech listener is given exactly these, so they are heard reliably. */
export const PHRASES: Array<{ say: string[]; action: WorkshopAction }> = [
  {
    say: ['take it apart', 'pull it apart', 'break it down', 'explode it', 'show me the parts', 'open it', 'open it up', 'look inside'],
    action: { kind: 'apart' },
  },
  { say: ['put it back together', 'assemble it', 'put it together', 'rebuild it'], action: { kind: 'together' } },
  { say: ['spin it', 'spin'], action: { kind: 'spin' } },
  { say: ['stop', 'stop spinning', 'hold still'], action: { kind: 'stop' } },
  { say: ['make it bigger', 'bigger', 'enlarge it'], action: { kind: 'bigger' } },
  { say: ['make it smaller', 'smaller', 'shrink it'], action: { kind: 'smaller' } },
  { say: ['bring it closer', 'closer', 'come closer'], action: { kind: 'closer' } },
  { say: ['push it back', 'further', 'send it back'], action: { kind: 'further' } },
  { say: ['delete it', 'delete that', 'remove it', 'trash it'], action: { kind: 'delete' } },
  { say: ['throw it away', 'get rid of it', 'toss it'], action: { kind: 'throw' } },
  { say: ['clear', 'clear all', 'clear everything', 'clear the table'], action: { kind: 'clear' } },
  { say: ['come back', 'show yourself', 'back to the workshop', 'show the workshop', 'open the workshop'], action: { kind: 'back' } },
  { say: ['step aside', 'hide', 'go away', 'minimize', 'hide the workshop'], action: { kind: 'hide' } },
  { say: ['show the camera', 'camera on', 'show me the camera', 'turn the camera on', 'show me'], action: { kind: 'camera', on: true } },
  { say: ['hide the camera', 'camera off', 'turn the camera off', 'hide me'], action: { kind: 'camera', on: false } },
  { say: ['helmet on', 'helmet mode', 'put the helmet on', 'suit up', 'helmet up', 'visor down'], action: { kind: 'helmet', on: true } },
  { say: ['helmet off', 'take the helmet off', 'helmet down', 'visor up', 'exit helmet mode'], action: { kind: 'helmet', on: false } },
]

/** Lead-ins for making a shape: "show me a reactor". */
export const CAST_WORDS = [
  'show me how',
  'show me',
  'show',
  'give me',
  'get me',
  'bring me',
  'bring up',
  'pull up',
  'open up',
  'open',
  'make',
  'build',
  'create',
  'load',
  'i want to see',
  'i want',
  'let me see',
  'can i see',
  'can you show me',
]

/** Lead words that mean "open it up" when the shape is already in focus. */
const OPEN_WORDS = ['open up', 'open', 'look inside']

function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Remove the wake word. `addressed` is false when the words were not spoken to the assistant. */
export function stripWake(text: string): { addressed: boolean; rest: string } {
  const words = plain(text)
  for (const wake of WAKE_WORDS) {
    if (words === wake) return { addressed: true, rest: '' }
    if (words.startsWith(`${wake} `)) return { addressed: true, rest: words.slice(wake.length + 1) }
  }
  return { addressed: false, rest: words }
}

function shapeIn(words: string): string | null {
  // Longest names first, so "torus knot" wins over "torus".
  const names = SHAPE_KINDS.flatMap((kind) => spokenNames(kind).map((name) => ({ id: kind.id, name: plain(name) })))
  names.sort((a, b) => b.name.length - a.name.length)
  const padded = ` ${words} `
  return names.find((entry) => padded.includes(` ${entry.name} `))?.id ?? null
}

/**
 * A quick command, with the wake word already removed. Null means it is not one,
 * and the words go to Nova to answer.
 */
export function parseCommand(rest: string, activeName: string | null = null): WorkshopAction | null {
  const words = plain(rest)
  if (!words) return null
  for (const entry of PHRASES) {
    if (entry.say.some((phrase) => words === phrase)) return entry.action
  }
  // "Open the engine" with an engine already in focus means open it up, not make another.
  const active = activeName ? SHAPE_KINDS.find((kind) => kind.name.toLowerCase() === activeName.toLowerCase()) : null
  for (const lead of OPEN_WORDS) {
    if (active && words.startsWith(`${lead} `) && shapeIn(words.slice(lead.length + 1)) === active.id) {
      return { kind: 'apart' }
    }
  }
  // "Open the Story Maker folder" opens the folder, not the project.
  if (words.endsWith(' folder')) {
    const id = launchableIn(words.replace(/ folder$/, ''))
    if (id) return { kind: 'folder', id }
  }
  for (const lead of LAUNCH_WORDS) {
    if (!words.startsWith(`${lead} `)) continue
    const id = launchableIn(words.slice(lead.length + 1))
    if (id) return { kind: 'launch', id }
  }
  for (const lead of CAST_WORDS) {
    if (!words.startsWith(`${lead} `)) continue
    const shapeId = shapeIn(words.slice(lead.length + 1))
    if (shapeId) return { kind: 'cast', shapeId }
  }
  return null
}

/** Every sentence the speech listener should know, without the wake word. */
export function commandSentences(): string[] {
  const out = new Set<string>()
  for (const entry of PHRASES) for (const phrase of entry.say) out.add(phrase)
  for (const kind of SHAPE_KINDS) {
    for (const name of spokenNames(kind)) {
      for (const lead of CAST_WORDS) {
        out.add(`${lead} ${name}`)
        out.add(`${lead} a ${name}`)
        out.add(`${lead} the ${name}`)
        out.add(`${lead} an ${name}`)
      }
    }
  }
  for (const item of launchables) {
    for (const name of [item.name, ...(item.also ?? [])].map(plain)) {
      if (!name) continue
      for (const lead of LAUNCH_WORDS) {
        out.add(`${lead} ${name}`)
        out.add(`${lead} the ${name}`)
        out.add(`${lead} my ${name}`)
      }
      if (item.group === 'project') {
        out.add(`open the ${name} folder`)
        out.add(`open ${name} folder`)
      }
    }
  }
  return [...out]
}

/**
 * Nova may end a reply with one action, such as [[do: apart]] or [[do: cast engine]].
 * Returns the words to say, without the tag, and the action if it is a known one.
 */
export function splitReply(reply: string): { say: string; action: WorkshopAction | null } {
  const match = reply.match(/\[\[\s*do\s*:\s*([^\]]+?)\s*\]\]/i)
  const say = reply.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim()
  if (!match) return { say, action: null }
  const words = plain(match[1])
  if (words === 'helmet on' || words === 'helmet off') return { say, action: { kind: 'helmet', on: words === 'helmet on' } }
  if (words.startsWith('open ')) {
    const id = launchableIn(words.slice(5)) ?? launchables.find((item) => item.id === words.slice(5).replace(/ /g, '-'))?.id
    return { say, action: id ? { kind: 'launch', id } : null }
  }
  if (words.startsWith('cast ')) {
    const shapeId = shapeIn(words.slice(5)) ?? SHAPE_KINDS.find((kind) => kind.id === words.slice(5).replace(/ /g, '-'))?.id
    return { say, action: shapeId ? { kind: 'cast', shapeId } : null }
  }
  const kinds: WorkshopAction['kind'][] = ['apart', 'together', 'spin', 'stop', 'bigger', 'smaller', 'closer', 'further', 'delete', 'throw', 'clear', 'hide', 'back']
  const kind = kinds.find((name) => name === words)
  return { say, action: kind ? ({ kind } as WorkshopAction) : null }
}

/**
 * Whether the words ask for a change on the table. Nova's action tag is only followed when they do,
 * so a chat or a question about the room never pulls a model apart by itself.
 */
export function asksForAction(text: string): boolean {
  return /\b(show|make|build|create|load|give|bring|get|open|apart|pieces|parts|inside|together|assemble|rebuild|spin|turn|rotate|helmet|suit up|visor|launch|run|go to|play|watch|check|hide|stop|bigger|larger|smaller|shrink|closer|nearer|further|back|away|delete|remove|trash|throw|toss|clear|want|let me|can i|could you|can you|please)\b/.test(
    plain(text),
  )
}
