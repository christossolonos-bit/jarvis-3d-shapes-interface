import { palmSpan } from './depth'
import { grabPoint, isGrabbing } from './fingers'
import { createAimSmoother, handKeys, pickPrimary } from './hand-pointers'
import { coverRect } from './hub-math'
import { drawHandPins } from './pins'
import { createPropLayer, MAX_SHAPES } from './prop-layer'
import { createDeckPanel } from './deck-panel'
import { createHelmet } from './helmet'
import { createMic } from './mic'
import { createShapeMenu, type ShapeMenuHit } from './shape-menu'
import { shapeKind, type ShapeKind } from './shapes'
import type { DeckItem, Point } from './types'
import { createVision } from './vision'
import { asksForAction, parseCommand, setLaunchables, splitReply, stripWake, type WorkshopAction } from './voice-commands'

const camera = document.querySelector('#camera') as HTMLVideoElement
const pins = document.querySelector('#pins') as HTMLCanvasElement
const world = document.querySelector('#world') as HTMLCanvasElement
const hint = document.querySelector('#hint') as HTMLDivElement
const stats = document.querySelector('#stats') as HTMLDivElement
const cursor = document.querySelector('#cursor') as HTMLDivElement
const caption = document.querySelector('#nova') as HTMLDivElement
const helmet = createHelmet(document.body)
let systemStats: { cpu: number | null; mem: number | null } = { cpu: null, mem: null }
let frameNumber = 0
/** The face model does not run every frame; keep the last head reading for a moment between runs. */
let lastHead: { pose: import('./head-pose').HeadPose; at: number } | null = null
let deckNear = false
let menuNear = false
const pinsCtx = pins.getContext('2d')
const props = createPropLayer(world)
const menu = createShapeMenu(document.body)
const deck = createDeckPanel(document.body)
let deckList: DeckItem[] = []
/** The deck tile the hand points at; a fist opens it. */
let armedDeck: DeckItem | null = null

const GESTURES = 'Fist moves · push/pull for depth · fling throws · swipe spins · two fists scale or pull apart.'

let status = 'Starting camera'
let vision: Awaited<ReturnType<typeof createVision>> | null = null
let propLabel = ''
const wasGrabbing = new Map<string, boolean>()
const aimSmoother = createAimSmoother()
let primaryKey: string | null = null
/** Last time each frame error was logged, so a repeating error does not flood the log. */
const errorLogged = new Map<string, number>()
let armedMenu: ShapeMenuHit | null = null
let wasAnyGrab = false
/** Shape was held over the trash — delete when the fist opens. */
let wasOverTrash = false
/** Only run hand tracking when the camera has a new picture. */
let lastVideoTime = -1
const fps = { track: 0, draw: 0, cam: 0, trackCount: 0, drawCount: 0, camCount: 0, since: performance.now(), detectMs: 0, detectSum: 0 }
/** Set by the camera each time it delivers a new picture. */
let freshFrame = false

/** Count real camera pictures, and mark when a new one is ready to track. */
function watchCameraFrames(): void {
  const video = camera as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }
  if (!video.requestVideoFrameCallback) return
  const onFrame = (): void => {
    fps.camCount += 1
    freshFrame = true
    video.requestVideoFrameCallback?.(onFrame)
  }
  video.requestVideoFrameCallback(onFrame)
}
let lastStats: string[] = []
let voiceLine = 'Voice: starting'
let novaBusy = false
let novaAudio: HTMLAudioElement | null = null
let novaLooking = false

function novaState(): 'standby' | 'thinking' | 'looking' | 'speaking' {
  if (novaBusy) return novaLooking ? 'looking' : 'thinking'
  return novaAudio && !novaAudio.paused && !novaAudio.ended ? 'speaking' : 'standby'
}
let captionTimer = 0

function showHint(text?: string): void {
  const next = text ?? status
  if (hint.textContent !== next) hint.textContent = next
}

function showStats(lines: string[]): void {
  lastStats = lines
  const text = [...lines, voiceLine, `Camera ${fps.cam} fps · tracking ${fps.track} fps (${vision?.delegate ?? '…'} ${fps.detectMs} ms) · drawing ${fps.draw}`].join('\n')
  if (stats.textContent !== text) stats.textContent = text
}

function countFps(now: number): void {
  if (now - fps.since < 1000) return
  const seconds = (now - fps.since) / 1000
  fps.detectMs = fps.trackCount ? Math.round(fps.detectSum / fps.trackCount) : 0
  fps.detectSum = 0
  fps.track = Math.round(fps.trackCount / seconds)
  fps.cam = Math.round(fps.camCount / seconds)
  fps.camCount = 0
  fps.draw = Math.round(fps.drawCount / seconds)
  fps.trackCount = 0
  fps.drawCount = 0
  fps.since = now
  showStats(lastStats)
}

function showCaption(text: string, ms = 9000): void {
  caption.textContent = text
  caption.classList.toggle('on', Boolean(text))
  window.clearTimeout(captionTimer)
  if (text) captionTimer = window.setTimeout(() => caption.classList.remove('on'), ms)
}

function sizePins(): void {
  const dpr = window.devicePixelRatio || 1
  const w = window.innerWidth
  const h = window.innerHeight
  const pw = Math.round(w * dpr)
  const ph = Math.round(h * dpr)
  if (pins.width !== pw || pins.height !== ph) {
    pins.width = pw
    pins.height = ph
    pins.style.width = `${w}px`
    pins.style.height = `${h}px`
    props.resize(w, h)
  }
  pinsCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function tipScreen(point: Point, videoW: number, videoH: number, viewW: number, viewH: number): Point {
  const cover = coverRect(videoW, videoH, viewW, viewH)
  const sx = cover.x + point.x * cover.w
  const sy = cover.y + point.y * cover.h
  return { x: viewW - sx, y: sy }
}

async function openCamera(video: MediaTrackConstraints | true): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ video, audio: false })
}

async function startCamera(): Promise<void> {
  const attempts: Array<MediaTrackConstraints | true> = [
    // Small frames: the hand model shrinks every frame anyway, so a big picture only costs time.
    { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
    { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    { facingMode: 'user' },
    true,
  ]
  let last: unknown = null
  for (const video of attempts) {
    try {
      const stream = await openCamera(video)
      camera.srcObject = stream
      await camera.play()
      const track = stream.getVideoTracks()[0]
      const settings = track?.getSettings() ?? {}
      window.jarvis.log(`camera: ${track?.label || 'default'} ${settings.width}x${settings.height} @ ${settings.frameRate}`)
      if (track) window.setTimeout(() => void speedUpCamera(track), 2500)
      return
    } catch (error) {
      last = error
      window.jarvis.log(`camera attempt failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const message = last instanceof Error ? last.message : String(last)
  if (/NotReadableError|Could not start|in use|busy/i.test(message)) {
    throw new Error('Camera is busy. Close Zoom/Teams/browser tabs using it, then run Start Jarvis.bat again.')
  }
  if (/NotAllowedError|Permission|denied/i.test(message)) {
    throw new Error('Camera permission was blocked. Allow the camera for Jarvis and try again.')
  }
  throw new Error(message || 'Could not open the camera.')
}

/**
 * In a dim room a webcam's auto-exposure keeps the shutter open longer and drops to a few frames a second,
 * which makes hand tracking feel laggy. If that happens, fix the exposure short enough for 30 fps
 * and brighten the picture to make up for it.
 */
async function speedUpCamera(track: MediaStreamTrack): Promise<void> {
  if (fps.cam === 0 || fps.cam >= 20) return
  const can = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
    exposureMode?: string[]
    exposureTime?: { min: number; max: number }
    brightness?: { min: number; max: number }
  }
  if (!can.exposureMode?.includes('manual') || !can.exposureTime) {
    window.jarvis.log(`camera slow (${fps.cam} fps) and has no manual exposure`)
    return
  }
  // exposureTime is in 100-microsecond steps: 312.5 is 1/32 of a second.
  const exposureTime = Math.max(can.exposureTime.min, Math.min(can.exposureTime.max, 312.5))
  const advanced: Record<string, unknown> = { exposureMode: 'manual', exposureTime }
  if (can.brightness) advanced.brightness = Math.round(can.brightness.max * 0.45)
  const before = fps.cam
  try {
    await track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] })
    window.jarvis.log(`camera was ${before} fps; set exposure ${exposureTime} and brightness ${advanced.brightness ?? 'unchanged'}`)
  } catch (error) {
    window.jarvis.log(`camera exposure: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function castShape(kind: ShapeKind): void {
  const loaded = props.castShape(kind)
  propLabel = loaded.name
  status = loaded.replaced
    ? `${loaded.name} cast (replaced ${loaded.replaced}). ${props.count()}/${MAX_SHAPES} shapes.`
    : kind.parts
      ? `${loaded.name} ready — spread two fists to pull it apart, then grab a piece.`
      : `${loaded.name} ready — ${GESTURES}`
  showHint()
  window.jarvis.log(`shape cast: ${kind.id}`)
}

function confirmMenu(hit: ShapeMenuHit): void {
  if (hit.kind === 'card' && hit.shape) castShape(hit.shape)
}

/** Short spoken replies for quick commands, in Nova's voice. Kept few, so each is made once and then reused. */
const CONFIRM: Record<string, string[]> = {
  apart: ['Opening it up.', 'Here are the pieces.'],
  together: ['Back together.', 'All in one piece again.'],
  spin: ['Spinning.', 'Round it goes.'],
  stop: ['Stopped.', 'Holding still.'],
  bigger: ['Bigger.'],
  smaller: ['Smaller.'],
  closer: ['Coming closer.'],
  further: ['Sending it back.'],
  delete: ['Gone.', 'Deleted.'],
  throw: ['Out it goes.'],
  clear: ['Table cleared.', 'Clean slate.'],
  none: ['Nothing in focus yet.'],
  noParts: ["That one doesn't come apart."],
  unknown: ["I don't know that one."],
}

function pick(lines: string[]): string {
  return lines[Math.floor(Math.random() * lines.length)]
}

/** What an action did: the hint text, and a short line for Nova to say. */
type Outcome = { text: string; say: string }

/** Do one workshop action, from a voice command or from Nova. */
function runAction(action: WorkshopAction): Outcome {
  const none: Outcome = { text: 'Nothing is in focus.', say: pick(CONFIRM.none) }
  const done = (text: string, key: string): Outcome => ({ text, say: pick(CONFIRM[key]) })
  switch (action.kind) {
    case 'cast': {
      const kind = shapeKind(action.shapeId)
      if (!kind) return { text: `I don't know a ${action.shapeId}.`, say: pick(CONFIRM.unknown) }
      castShape(kind)
      const name = kind.name.toLowerCase()
      return { text: status, say: pick([`Here's the ${name}.`, `One ${name}, coming up.`]) }
    }
    case 'apart': {
      const name = props.pullApart(true)
      if (name) return done(`${name} pulled apart — make a fist on a piece to take it out.`, 'apart')
      return props.activeLabel() ? { text: `${props.activeLabel()} has no parts.`, say: pick(CONFIRM.noParts) } : none
    }
    case 'together': {
      const name = props.pullApart(false)
      return name ? done(`${name} back together.`, 'together') : none
    }
    case 'spin':
      return props.spinActive() ? done(`${props.activeLabel()} spinning.`, 'spin') : none
    case 'stop':
      return props.stopActive() ? done(`${props.activeLabel()} stopped.`, 'stop') : none
    case 'bigger':
      return props.scaleActive(1.3) ? done(`${props.activeLabel()} bigger.`, 'bigger') : none
    case 'smaller':
      return props.scaleActive(1 / 1.3) ? done(`${props.activeLabel()} smaller.`, 'smaller') : none
    case 'closer':
      return props.pushActive(-0.5) ? done(`${props.activeLabel()} closer.`, 'closer') : none
    case 'further':
      return props.pushActive(0.6) ? done(`${props.activeLabel()} further away.`, 'further') : none
    case 'delete': {
      const name = props.removeActive()
      return name ? done(`${name} deleted.`, 'delete') : none
    }
    case 'throw': {
      const name = props.throwActiveAway()
      return name ? done(`${name} thrown away.`, 'throw') : none
    }
    case 'clear':
      props.clear()
      return done('Table cleared.', 'clear')
    case 'launch':
    case 'folder': {
      const item = deckList.find((entry) => entry.id === action.id)
      if (!item) return { text: 'That is not on the deck.', say: pick(CONFIRM.unknown) }
      openDeckItem(item, action.kind === 'folder')
      const verb = action.kind === 'folder' ? `Opening the ${item.name} folder` : item.group === 'project' && item.starts ? `Starting ${item.name}` : `Opening ${item.name}`
      return { text: `${verb}…`, say: `${verb}.` }
    }
    case 'hide':
      void window.jarvis.stepAside()
      return { text: 'Stepping aside — say "Nova, come back" or press Ctrl+Alt+J.', say: 'Stepping aside.' }
    case 'back':
      void window.jarvis.comeBack()
      return { text: 'Back.', say: "I'm back." }
    case 'helmet':
      setHelmet(action.on)
      return action.on
        ? { text: 'Helmet on — the HUD follows your head.', say: 'Helmet on.' }
        : { text: 'Helmet off.', say: 'Helmet off.' }
    case 'camera':
      setCameraShown(action.on)
      return action.on
        ? { text: 'Camera picture on.', say: 'Camera on.' }
        : { text: 'Camera picture off — your hands still show as pinpoints.', say: 'Camera off.' }
  }
}

/**
 * The camera picture behind the holograms. Off by default: the hands still show as pinpoints,
 * tracking keeps running, and Nova can still look when asked.
 */
function setCameraShown(on: boolean): void {
  document.body.classList.toggle('camera-on', on)
  try {
    localStorage.setItem('jarvis.camera', on ? 'on' : 'off')
  } catch {
    /* remembering is optional */
  }
}
setCameraShown((() => {
  try {
    return localStorage.getItem('jarvis.camera') === 'on'
  } catch {
    return false
  }
})())

/** Helmet view: the visor HUD. It needs the face model for head tracking, loaded the first time. */
function setHelmet(on: boolean): void {
  helmet.setOn(on)
  if (on) void vision?.enableFace().catch((error) => window.jarvis.log(`face model: ${String(error)}`))
  try {
    localStorage.setItem('jarvis.helmet', on ? 'on' : 'off')
  } catch {
    /* remembering is optional */
  }
}

/** Open a deck app or project. Jarvis steps aside afterwards so it is not covering it. */
function openDeckItem(item: DeckItem, folder = false): void {
  deck.flash(item.id)
  window.jarvis.log(`deck open: ${item.id}${folder ? ' (folder)' : ''}`)
  const opening = folder ? window.jarvis.deckFolder(item.id) : window.jarvis.deckLaunch(item.id)
  void opening
    .then((result) => {
      status = result.ok ? `${result.text} Say "Nova, come back" or press Ctrl+Alt+J to return.` : result.text
      showHint()
      if (!result.ok) showCaption(result.text, 5000)
    })
    .catch((error) => window.jarvis.log(`deck: ${String(error)}`))
}

function playNova(base64: string): void {
  novaAudio?.pause()
  novaAudio = new Audio(`data:audio/mpeg;base64,${base64}`)
  void novaAudio.play().catch((error) => window.jarvis.log(`nova audio: ${error instanceof Error ? error.message : String(error)}`))
}

/** Say a short confirmation in Nova's voice. Made once per line, then played from disk. */
function speakLine(text: string): void {
  if (novaBusy) return
  void window.jarvis
    .novaSay(text)
    .then((audio) => {
      if (audio && !novaBusy) playNova(audio)
    })
    .catch((error) => window.jarvis.log(`nova line: ${error instanceof Error ? error.message : String(error)}`))
}

/** Questions where Nova should look through the camera. */
const LOOK = /\b(look|looking|see|seeing|holding|hold|wearing|this|these|my hands?|in front of|how do i look|camera|room|what am i)\b/

/** The camera picture as Nova sees it: mirrored like the screen, small, and brightened. */
function cameraPicture(): string | undefined {
  if (camera.readyState < 2 || !camera.videoWidth) return undefined
  const width = 512
  const height = Math.round((width * camera.videoHeight) / camera.videoWidth)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.filter = 'brightness(1.5) contrast(1.1)'
  ctx.translate(width, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(camera, 0, 0, width, height)
  return canvas.toDataURL('image/jpeg', 0.75).split(',')[1]
}

async function askNova(text: string): Promise<void> {
  if (novaBusy) {
    showCaption('Nova: one moment, still thinking about the last one.', 3000)
    return
  }
  novaBusy = true
  const image = LOOK.test(text.toLowerCase()) ? cameraPicture() : undefined
  novaLooking = Boolean(image)
  voiceLine = image ? 'Voice: Nova is looking…' : 'Voice: Nova is thinking…'
  showCaption(`Heard: "${text}" — Nova is ${image ? 'looking' : 'thinking'}…`, 60000)
  try {
    const answer = await window.jarvis.askNova(text, { active: props.activeLabel(), onStage: props.names(), deck: deckList.map((item) => item.name) }, image)
    const { say, action } = splitReply(answer.reply)
    if (action && !asksForAction(text)) window.jarvis.log(`nova action ignored (not asked for): ${action.kind}`)
    else if (action) {
      status = runAction(action).text
      showHint()
    }
    showCaption(`Nova: ${say}`)
    if (answer.audio) playNova(answer.audio)
    else if (answer.voiceError) window.jarvis.log(`nova voice: ${answer.voiceError}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    showCaption(`Nova couldn't answer: ${message.replace(/^Error invoking remote method '[^']+': /, '')}`, 8000)
    window.jarvis.log(`nova: ${message}`)
  } finally {
    novaBusy = false
    voiceLine = voiceReadyLine()
  }
}

/** Something was said: a quick command runs at once, anything else goes to Nova. */
function heard(text: string): void {
  const { addressed, rest } = stripWake(text)
  // Nova only listens when you say her name (or "Jarvis").
  if (!addressed || !rest) {
    window.jarvis.log(`heard without wake word: ${text}`)
    return
  }
  const action = parseCommand(rest, props.activeLabel())
  window.jarvis.log(`heard: ${text}${action ? ` → ${action.kind}` : ' → Nova'}`)
  if (action) {
    const outcome = runAction(action)
    status = outcome.text
    showHint()
    showCaption(`Heard: "${rest}"`, 3500)
    speakLine(outcome.say)
    return
  }
  void askNova(rest)
}

/**
 * Two ears. Windows' recognizer is instant and good at the fixed commands, so those act at once.
 * For free talk, and for anything it was unsure of, the same sentence from the microphone
 * goes to Whisper, which hears natural speech far better.
 */
const mic = createMic()
let whisperOn = false
let micOn = false

function voiceReadyLine(): string {
  return `Voice: ready${whisperOn ? ' · Whisper on' : micOn ? ' · Whisper off (no Groq key)' : ''} — say "Nova, …"`
}

async function refineAndHandle(text: string, sure: boolean, list: 'command' | 'talk'): Promise<void> {
  const addressed = stripWake(text).addressed
  // Background talk that was not meant for Nova is never sent anywhere.
  if (!addressed) {
    window.jarvis.log(`heard without wake word: ${text}`)
    return
  }
  // A clear quick command: act now, no need to ask Whisper.
  if (sure && list === 'command') {
    heard(text)
    return
  }
  if (whisperOn) {
    showCaption('Listening closely…', 4000)
    const clip = await mic.lastUtterance()
    const better = clip ? await window.jarvis.transcribe(await clip.arrayBuffer()).catch(() => null) : null
    if (better) {
      // Windows heard the wake word; Whisper may have spelled it differently or dropped it.
      const final = addressed && !stripWake(better).addressed ? `nova ${better}` : better
      window.jarvis.log(`whisper: "${better}" (windows heard "${text}")`)
      heard(final)
      return
    }
  }
  if (sure) {
    heard(text)
    return
  }
  showCaption(`Not sure I heard you — was it "${stripWake(text).rest}"? Try again.`, 4000)
  window.jarvis.log(`unsure: ${text}`)
}

window.jarvis.onLyra((message) => {
  if (message.kind === 'ready') voiceLine = voiceReadyLine()
  else if (message.kind === 'error') voiceLine = `Voice off: ${message.text.slice(0, 60)}`
  else if (message.kind === 'heard' || message.kind === 'unsure') {
    void refineAndHandle(message.text, message.kind === 'heard', message.list ?? 'talk')
  }
  showStats(lastStats)
})

window.jarvis.onVisibility((shown) => {
  if (!shown) return
  status = 'Welcome back.'
  showHint()
})

// Test hook: act as if a sentence was heard.
;(window as unknown as { jarvisHear: (text: string) => void }).jarvisHear = heard

/** Save the table every couple of seconds when something changed, so it is there next time. */
let savedTable = ''
function saveTable(): Promise<void> {
  const json = JSON.stringify(props.snapshot())
  if (json === savedTable) return Promise.resolve()
  savedTable = json
  return window.jarvis.saveTable(JSON.parse(json)).catch((error) => window.jarvis.log(`save table: ${String(error)}`))
}

function tick(): void {
  requestAnimationFrame(tick)
  sizePins()
  props.render()
  const tickNow = performance.now()
  fps.drawCount += 1
  countFps(tickNow)
  if (!vision || !pinsCtx || camera.readyState < 2) return
  if (fps.cam > 0 ? !freshFrame : camera.currentTime === lastVideoTime) return
  freshFrame = false
  lastVideoTime = camera.currentTime
  fps.trackCount += 1
  try {
    const now = tickNow
    // In helmet mode the face model runs every other frame, for head tracking.
    frameNumber += 1
    const frame = vision.detect(camera, now, helmet.isOn() && frameNumber % 6 === 0)
    if (frame.head) lastHead = { pose: frame.head, at: now }
    fps.detectSum += performance.now() - now
    const viewW = window.innerWidth
    const viewH = window.innerHeight
    const videoAspect = camera.videoWidth / Math.max(camera.videoHeight, 1)
    drawHandPins(pinsCtx, frame.hands, viewW, viewH, camera.videoWidth, camera.videoHeight)

    const keys = handKeys(frame.hands.map((hand) => hand.label))
    const liveKeys = new Set(keys)
    const handPtrs = frame.hands.map((hand, index) => {
      const key = keys[index]
      const prev = wasGrabbing.get(key) ?? false
      const grabbing = isGrabbing(hand.image, prev)
      const rawAim = grabbing ? grabPoint(hand.image) : hand.image[8]
      const aim = aimSmoother.next(key, rawAim, grabbing, now)
      const tip = tipScreen(aim, camera.videoWidth, camera.videoHeight, viewW, viewH)
      const edgeDown = grabbing && !prev
      wasGrabbing.set(key, grabbing)
      return { key, grabbing, tip, edgeDown, span: palmSpan(hand.image, videoAspect) }
    })
    for (const key of [...wasGrabbing.keys()]) {
      if (!liveKeys.has(key)) wasGrabbing.delete(key)
    }
    aimSmoother.keep(liveKeys)

    primaryKey = pickPrimary(handPtrs, primaryKey)
    const primary = handPtrs.find((h) => h.key === primaryKey)
    const grabCount = handPtrs.filter((h) => h.grabbing).length
    const anyGrab = grabCount > 0

    if (primary) {
      cursor.style.display = 'block'
      cursor.style.left = `${primary.tip.x}px`
      cursor.style.top = `${primary.tip.y}px`
      cursor.classList.toggle('pinch', anyGrab)
      cursor.classList.toggle('grab', anyGrab)
    } else {
      cursor.style.display = 'none'
      menu.setHover(null)
      armedMenu = null
      deck.setHover(null)
      armedDeck = null
    }

    let menuLine =
      grabCount >= 2
        ? 'Two fists: spread to scale or pull apart · twist to turn'
        : 'Fist-grab to move · fling to throw away · swipe to spin'
    let overMenu = false

    if (primary && !primary.grabbing) {
      menu.tickScroll(primary.tip.x, primary.tip.y, now)
      const hit = menu.hitTest(primary.tip.x, primary.tip.y)
      overMenu = Boolean(hit) && hit?.kind !== 'trash'
      if (hit?.kind === 'card' && hit.shape) {
        menu.setHover(hit.shape.id)
        armedMenu = hit
        menuLine = `Ready: ${hit.shape.name} — make a fist to cast`
      } else if (hit?.kind === 'scroll' && hit.scroll) {
        menu.setHover(null)
        armedMenu = null
        menuLine = hit.scroll === 'up' ? 'Scroll up' : 'Scroll down'
      } else if (hit?.kind === 'trash') {
        menu.setHover(null)
        armedMenu = null
        menuLine = 'Trash — drag a shape here'
      } else {
        menu.setHover(null)
        armedMenu = null
      }
      // The command deck on the left.
      deck.tickScroll(primary.tip.x, primary.tip.y, now)
      const deckHit = hit ? null : deck.hitTest(primary.tip.x, primary.tip.y)
      if (deckHit) overMenu = true
      if (deckHit?.kind === 'item') {
        deck.setHover(deckHit.item.id)
        armedDeck = deckHit.item
        const verb = deckHit.item.group === 'project' ? (deckHit.item.starts ? 'start' : 'open the folder') : 'open'
        menuLine = `Ready: ${deckHit.item.name} — make a fist to ${verb}`
      } else {
        deck.setHover(null)
        armedDeck = null
        if (deckHit?.kind === 'scroll' && deckHit.scroll) menuLine = deckHit.scroll === 'up' ? 'Scroll up' : 'Scroll down'
      }
    } else if (primary && primary.grabbing && grabCount < 2) {
      overMenu = Boolean(armedMenu || armedDeck)
    }


    if (primary?.edgeDown && armedDeck && grabCount < 2) {
      const item = armedDeck
      armedDeck = null
      deck.setHover(null)
      overMenu = false
      const verb = item.group === 'project' && item.starts ? `Starting ${item.name}` : `Opening ${item.name}`
      status = `${verb}…`
      showHint()
      speakLine(`${verb}.`)
      openDeckItem(item)
    }

    if (primary?.edgeDown && armedMenu && grabCount < 2) {
      confirmMenu(armedMenu)
      armedMenu = null
      menu.setHover(null)
      overMenu = false
    }

    const drag = props.update({
      // Primary first, so a one-fist drag always follows the same hand as the cursor.
      hands: [...handPtrs]
        .sort((p, q) => Number(q.key === primaryKey) - Number(p.key === primaryKey))
        .map((h) => ({ key: h.key, x: h.tip.x, y: h.tip.y, grabbing: h.grabbing, span: h.span })),
      viewW,
      viewH,
      menuBlocks: overMenu && grabCount < 2,
    })
    if (drag.label) propLabel = drag.label
    if (drag.thrown) {
      propLabel = drag.label
      status = `${drag.thrown} thrown away.`
      showHint()
      window.jarvis.log(`thrown: ${drag.thrown}`)
    }
    if (drag.pulledOut) {
      status = `${drag.pulledOut} pulled out — move it, fling it, or drop it on the trash.`
      showHint()
      window.jarvis.log(`pulled out: ${drag.pulledOut}`)
    }

    // Trash: highlight while holding a shape over it; delete when the fist opens.
    const aimForTrash = primary?.tip ?? null
    const shapeScreen = props.activeScreen(viewW, viewH)
    const hoveringTrash = Boolean(
      (aimForTrash && menu.trashHit(aimForTrash.x, aimForTrash.y)) ||
        (shapeScreen && menu.trashHit(shapeScreen.x, shapeScreen.y)),
    )
    const trashHot = drag.held && hoveringTrash
    if (trashHot) wasOverTrash = true
    menu.setTrashHot(trashHot)

    if (wasAnyGrab && !anyGrab) {
      // A thrown shape is already gone; do not also trash the next one.
      if (!drag.thrown && (wasOverTrash || hoveringTrash)) {
        const removed = props.removeActive()
        if (removed) {
          propLabel = ''
          status = `${removed} deleted.`
          showHint()
          window.jarvis.log(`trashed: ${removed}`)
        }
      }
      wasOverTrash = false
      menu.setTrashHot(false)
    }

    wasAnyGrab = anyGrab

    const grip = drag.dual
      ? drag.apart !== undefined
        ? `pulling apart ${Math.round(drag.apart * 100)}%`
        : 'two-hand scale + turn'
      : drag.held
        ? trashHot
          ? 'drop on trash…'
          : `moving · depth ${drag.depth?.toFixed(1) ?? '?'}`
        : ''
    const gesture =
      grabCount >= 2 ? 'two fists' : anyGrab ? 'fist grab' : frame.hands.length ? 'open / point' : 'no hand'

    if (helmet.isOn()) {
      // The side panels slide in when your hand reaches that edge of the visor, and out when it leaves.
      const tipX = primary?.tip.x ?? -1
      const deckEdge = deckNear ? deck.root.getBoundingClientRect().width + 90 : 130
      const menuEdge = menuNear ? viewW - menu.root.getBoundingClientRect().width - 90 : viewW - 130
      deckNear = tipX >= 0 && tipX < deckEdge
      menuNear = tipX >= 0 && tipX > menuEdge
      deck.root.classList.toggle('near', deckNear)
      menu.root.classList.toggle('near', menuNear)
      menu.trash.classList.toggle('near', drag.held)
      const info = props.activeInfo()
      const spot = props.activeScreen(viewW, viewH)
      helmet.update(
        {
          head: lastHead && now - lastHead.at < 800 ? lastHead.pose : null,
          target: spot && info ? { ...spot, label: props.activeLabel() ?? '', depth: info.depth, parts: info.parts, held: drag.held } : null,
          camFps: fps.cam,
          trackFps: fps.track,
          detectMs: fps.detectMs,
          micLevel: mic.level(),
          voice: voiceLine.startsWith('Voice: ready') ? 'ready' : voiceLine.replace(/^Voice:?\s*/, '').slice(0, 14),
          nova: novaState(),
          whisper: whisperOn,
          cpu: systemStats.cpu,
          mem: systemStats.mem,
          shapes: props.count(),
        },
        now,
      )
    }

    showStats(
      [
        menuLine,
        propLabel ? `Active: ${propLabel}${grip ? ` · ${grip}` : ''}` : 'Active: none',
        `Shapes ${props.count()}/${MAX_SHAPES} · ${gesture}`,
      ].filter(Boolean),
    )
  } catch (error) {
    // Skip the bad frame, but say why — at most once every 5 s per message.
    const message = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)
    const now = performance.now()
    if (now - (errorLogged.get(message) ?? -Infinity) > 5000) {
      errorLogged.set(message, now)
      console.error(error)
      window.jarvis.log(`frame error: ${message}`)
    }
  }
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void window.jarvis.quit()
  if (event.key === 'h' || event.key === 'H') setHelmet(!helmet.isOn())
})

// The main process calls this before quitting, so the table is saved however Jarvis is closed.
;(window as unknown as { jarvisSave: () => Promise<void> }).jarvisSave = saveTable

window.addEventListener('resize', sizePins)

requestAnimationFrame(tick)

async function main(): Promise<void> {
  try {
    sizePins()
    props.resize(window.innerWidth, window.innerHeight)
    // Put back what was on the table last time, or start with a reactor.
    deckList = await window.jarvis.deckItems().catch(() => [])
    deck.setItems(deckList)
    setLaunchables(deckList)
    const saved = await window.jarvis.loadTable().catch(() => null)
    const restored = saved ? props.restore(saved) : 0
    if (!restored) props.castShape('reactor')
    propLabel = props.activeLabel() ?? ''
    savedTable = JSON.stringify(props.snapshot())
    window.setInterval(() => void saveTable(), 2000)
    if (restored) window.jarvis.log(`table restored: ${restored} shapes`)
    showHint('Starting camera')
    await startCamera()
    watchCameraFrames()
    // The microphone for Whisper. Voice commands still work without it.
    whisperOn = await window.jarvis.whisperReady().catch(() => false)
    try {
      await mic.start()
      micOn = true
    } catch (error) {
      whisperOn = false
      window.jarvis.log(`microphone for Whisper: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (voiceLine.startsWith('Voice: ready')) voiceLine = voiceReadyLine()
    status = 'Loading hand tracking'
    showHint()
    vision = await createVision(await window.jarvis.assets(), { face: false })
    status = GESTURES
    showHint()
    // Put the helmet back on if it was on last time.
    try {
      if (localStorage.getItem('jarvis.helmet') === 'on') setHelmet(true)
    } catch {
      /* remembering is optional */
    }
    window.setInterval(() => {
      if (helmet.isOn()) void window.jarvis.systemStats().then((stats) => (systemStats = stats)).catch(() => undefined)
    }, 1500)
    window.jarvis.log('workshop ready')
  } catch (error) {
    status = error instanceof Error ? error.message : String(error)
    showHint()
    window.jarvis.log(status)
  }
}

void main()
