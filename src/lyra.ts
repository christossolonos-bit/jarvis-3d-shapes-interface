import { searchUrl, siteFor, youtubeMusicSearchUrl, youtubeSearchUrl } from './sites'

export type LyraAction =
  | { kind: 'open'; name: string }
  | { kind: 'web'; url: string; label: string }
  | { kind: 'close'; name: string }
  | { kind: 'remove'; name: string }
  | { kind: 'move'; name: string; dx: number; dy: number }
  | { kind: 'resize'; name: string; grow: boolean }
  | { kind: 'remember'; note: string }
  | { kind: 'recall' }
  | { kind: 'none' }

export type LyraTurn = { say: string; action: LyraAction; memory: string[] }

/** Room-space step when Lyra moves a panel left/right/up/down. */
const STEP = 0.55
const WAKE = /\b(?:hey\s+|ok\s+|okay\s+)?(?:jarvis|lyra)\b[\s,:.!-]*/i

/** Whether the words were spoken to the assistant, and the command with her name removed. */
export function addressedToLyra(text: string): { spoken: boolean; command: string } {
  const cleaned = text.trim()
  if (!WAKE.test(cleaned)) return { spoken: false, command: cleaned }
  return { spoken: true, command: cleaned.replace(WAKE, ' ').replace(/\s+/g, ' ').trim() }
}

const LEAD = /^(?:please|can you|could you|would you|will you|i want you to|i need you to|i would like you to|go ahead and)\s+/
const TAIL = /\s+(?:please|for me|right now|now|thanks|thank you)$/

function tidy(text: string): string {
  let value = text
    .trim()
    .toLowerCase()
    .replace(/[?.!,]+$/g, '')
    .trim()
  for (let pass = 0; pass < 4; pass += 1) {
    const next = value.replace(LEAD, '').replace(TAIL, '').trim()
    if (next === value) break
    value = next
  }
  return value
}

function target(text: string): string {
  return text.replace(/^(?:the|my|a|an)\s+/, '').replace(/\s+(?:app|window|page|website|site)$/, '').trim()
}

/** Understand one command. This is phrase matching, with no language model behind it. */
export function lyraReply(text: string, memory: string[]): LyraTurn {
  const said = tidy(text)
  const turn = (say: string, action: LyraAction, next: string[] = memory): LyraTurn => ({ say, action, memory: next })

  const playMusic = said.match(/^(?:play|put on)\s+(?:the\s+)?(?:song|track|music)\s+(.+?)(?:\s+on\s+(?:youtube(?:\s+music)?|spotify))?$/)
  if (playMusic) {
    const query = playMusic[1].trim()
    return turn(`Playing ${query}.`, {
      kind: 'web',
      url: youtubeMusicSearchUrl(query),
      label: `Music: ${query}`,
    })
  }

  const playOnYoutube = said.match(/^(?:play|watch)\s+(.+?)\s+on\s+(youtube(?:\s+music)?|spotify)$/)
  if (playOnYoutube) {
    const query = playOnYoutube[1].trim()
    const where = playOnYoutube[2]
    const music = where.includes('music') || where === 'spotify' || /song|track|album/.test(query)
    return turn(music ? `Playing ${query}.` : `Opening ${query} on YouTube.`, {
      kind: 'web',
      url: music ? youtubeMusicSearchUrl(query) : youtubeSearchUrl(query),
      label: music ? `Music: ${query}` : `YouTube: ${query}`,
    })
  }

  const watch = said.match(/^(?:watch|play)\s+(.+)$/)
  if (watch) {
    const query = target(watch[1])
    if (query && !/^(?:calculator|notepad|paint)$/.test(query)) {
      return turn(`Opening ${query} on YouTube.`, {
        kind: 'web',
        url: youtubeSearchUrl(query),
        label: `YouTube: ${query}`,
      })
    }
  }

  const search = said.match(/^(?:search(?: the web| online| google)? for|look up|google)\s+(.+)$/)
  if (search) {
    const query = search[1].trim()
    return turn(`Searching for ${query}.`, { kind: 'web', url: searchUrl(query), label: `Search: ${query}` })
  }

  const visit = said.match(/^(?:go to|browse to|navigate to|visit|take me to)\s+(.+)$/)
  if (visit) {
    const where = target(visit[1])
    const site = siteFor(where)
    if (site) return turn(`Opening ${site.name}.`, { kind: 'web', url: site.url, label: site.name })
    return turn(`Searching for ${where}.`, { kind: 'web', url: searchUrl(where), label: `Search: ${where}` })
  }

  const open = said.match(/^(?:open|launch|start|run|show|show me|bring up|pull up|load)\s+(?:up\s+)?(.+)$/)
  if (open) {
    const name = target(open[1])
    if (name) return turn(`Opening ${name}.`, { kind: 'open', name })
  }

  const close = said.match(/^(?:close|quit|exit|shut|shut down)\s+(.+)$/)
  if (close) {
    const name = target(close[1])
    if (name) return turn(`Closing ${name}.`, { kind: 'close', name })
  }

  const remove = said.match(/^(?:remove|delete|trash|get rid of)\s+(.+)$/)
  if (remove) {
    const name = target(remove[1])
    if (name) return turn(`Removing ${name}.`, { kind: 'remove', name })
  }

  const move = said.match(/^move\s+(.+?)\s+(?:to the\s+)?(left|right|up|down)$/)
  if (move) {
    const name = target(move[1])
    const way = move[2]
    const dx = way === 'left' ? -STEP : way === 'right' ? STEP : 0
    const dy = way === 'up' ? STEP : way === 'down' ? -STEP : 0
    return turn(`Moving ${name} ${way}.`, { kind: 'move', name, dx, dy })
  }

  const size = said.match(/^make\s+(.+?)\s+(bigger|larger|smaller)$/)
  if (size) {
    const name = target(size[1])
    const grow = size[2] !== 'smaller'
    return turn(grow ? `Making ${name} bigger.` : `Making ${name} smaller.`, { kind: 'resize', name, grow })
  }

  const note = said.match(/^remember\s+(?:that\s+)?(.+)$/)
  if (note) {
    const kept = note[1].trim()
    return turn(`I'll remember that ${kept}.`, { kind: 'remember', note: kept }, [...memory, kept].slice(-20))
  }

  if (/^(?:what do you remember|what did i tell you|what do you know about me)/.test(said)) {
    const say = memory.length ? `You told me: ${memory.slice(-3).join('. ')}.` : 'You have not asked me to remember anything yet.'
    return turn(say, { kind: 'recall' })
  }

  if (/^(?:hello|hi|hey|good morning|good evening|how are you)\b/.test(said)) {
    return turn('I am here. Tell me what to open.', { kind: 'none' })
  }

  if (/^(?:what can you do|help)\b/.test(said)) {
    return turn(
      'I can open apps and pages in this room, play songs or videos on YouTube, move or resize windows, and remember things. Push your open hand to walk, pull to go back, slide to turn.',
      { kind: 'none' },
    )
  }

  return turn('I did not catch a command. Try: open YouTube, play lo-fi on youtube, or watch a cat video.', { kind: 'none' })
}

export function speak(text: string): void {
  if (typeof speechSynthesis === 'undefined') return
  const utter = new SpeechSynthesisUtterance(text)
  const voices = speechSynthesis.getVoices()
  const voice =
    voices.find((item) => /zira|aria|jenny|female/i.test(item.name)) ??
    voices.find((item) => item.lang.toLowerCase().startsWith('en'))
  if (voice) utter.voice = voice
  utter.rate = 1
  speechSynthesis.cancel()
  speechSynthesis.speak(utter)
}
