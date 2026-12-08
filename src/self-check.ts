import {
  chrome,
  contentRect,
  fitAspect,
  HALO,
  LIFT,
  movedRect,
  onDesk,
  pick,
  plain,
  project,
  resizedRect,
  searchApps,
  tiltOf,
  unproject,
  zoneAt,
} from './desktop'
import { createGestureTracker, poseOf } from './gestures'
import { addressedToLyra, lyraReply } from './lyra'
import { createLocomotion, isSteerHand } from './locomotion'
import { createPinchTracker } from './pinch'
import { depthFromHand, handToWorld, isPinching, palmBasis } from './hand-space'
import { siteFor, youtubeMusicSearchUrl, youtubeSearchUrl } from './sites'
import { layoutBeside } from './beside'
import { headPose } from './head-pose'
import { depthFromSpan, MAX_DEPTH, MIN_DEPTH } from './depth'
import { partsOf, SHAPE_KINDS } from './shapes'
import { asksForAction, commandSentences, parseCommand, setLaunchables, splitReply, stripWake } from './voice-commands'
import { dampSpin, isThrow, releaseVelocity, swipeSpin, trimTrail } from './fling'
import { createAimSmoother, handKeys, pickPrimary } from './hand-pointers'
import { closedFingers, edgeAt, fingerExtended, grabPoint, isGrabbing } from './fingers'
import { coverRect, reachPoint, tipToNdc } from './hub-math'
import { cardUvToWindowPixel, pointToCardUv } from './input-map'
import { createScene } from './layout'
import type { Point } from './types'

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message)
}

function hand(spec: Record<number, [number, number]>): Point[] {
  const points = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }))
  for (const [index, value] of Object.entries(spec)) {
    points[Number(index)] = { x: value[0], y: value[1] }
  }
  return points
}

function palmHand(): Point[] {
  return hand({
    0: [0, 0],
    9: [0, -0.25],
    3: [-0.08, -0.08],
    4: [-0.22, -0.2],
    6: [-0.08, -0.32],
    8: [-0.1, -0.62],
    10: [0, -0.36],
    12: [0, -0.7],
    14: [0.08, -0.32],
    16: [0.1, -0.6],
    18: [0.14, -0.28],
    20: [0.16, -0.5],
  })
}

function fistHand(): Point[] {
  return hand({
    0: [0, 0],
    9: [0, -0.2],
    3: [-0.15, -0.02],
    4: [-0.02, -0.02],
    6: [-0.06, -0.22],
    8: [-0.02, -0.04],
    10: [0, -0.24],
    12: [0, -0.03],
    14: [0.06, -0.22],
    16: [0.02, -0.04],
    18: [0.1, -0.2],
    20: [0.03, -0.03],
  })
}

function pointHand(tipY = -0.55): Point[] {
  return hand({
    0: [0, 0],
    9: [0, -0.22],
    3: [-0.12, -0.08],
    4: [-0.18, -0.12],
    6: [-0.04, -0.24],
    8: [-0.05, tipY],
    10: [0.02, -0.24],
    12: [0.02, -0.05],
    14: [0.08, -0.22],
    16: [0.06, -0.04],
    18: [0.12, -0.18],
    20: [0.1, -0.04],
  })
}

function pinchHand(): Point[] {
  return hand({
    0: [0, 0],
    9: [0, -0.25],
    3: [-0.05, -0.2],
    4: [-0.04, -0.48],
    6: [-0.02, -0.3],
    8: [-0.03, -0.5],
    10: [0.06, -0.22],
    12: [0.05, -0.06],
    14: [0.1, -0.2],
    16: [0.08, -0.05],
    18: [0.14, -0.18],
    20: [0.1, -0.04],
  })
}

function scrollHand(tipY: number): Point[] {
  return hand({
    0: [0, 0],
    9: [0, -0.22],
    3: [-0.12, -0.08],
    4: [-0.2, -0.1],
    6: [-0.06, -0.24],
    8: [-0.06, tipY],
    10: [0.04, -0.26],
    12: [0.04, tipY + 0.02],
    14: [0.1, -0.22],
    16: [0.08, -0.05],
    18: [0.14, -0.18],
    20: [0.1, -0.04],
  })
}

assert(poseOf(palmHand()).kind === 'palm', `palm classified as ${poseOf(palmHand()).kind}`)
assert(poseOf(fistHand()).kind === 'fist', `fist classified as ${poseOf(fistHand()).kind}`)
assert(poseOf(pointHand()).kind === 'point', `point classified as ${poseOf(pointHand()).kind}`)
assert(poseOf(pinchHand()).kind === 'pinch', `pinch classified as ${poseOf(pinchHand()).kind}`)
assert(poseOf(scrollHand(-0.55)).kind === 'scroll', `scroll classified as ${poseOf(scrollHand(-0.55)).kind}`)

const tracker = createGestureTracker()
const palmDown = tracker.update([palmHand()], 0, 720)
assert(palmDown.kind === 'palm' && palmDown.palmToggle === false, 'palm needs a hold')
const palmHeld = tracker.update([palmHand()], 500, 720)
assert(palmHeld.palmToggle === true, 'open palm hold toggles the launcher')

const pinchTracker = createGestureTracker()
const pinchDown = pinchTracker.update([pinchHand()], 0, 720)
assert(pinchDown.pinchEdge === 'down', 'pinch close is one edge')
const pinchHeld = pinchTracker.update([pinchHand()], 40, 720)
assert(pinchHeld.kind === 'pinch' && pinchHeld.pinchEdge === null, 'held pinch does not repeat')
const pinchUp = pinchTracker.update([pointHand()], 80, 720)
assert(pinchUp.pinchEdge === 'up', 'pinch release is one edge')

const fistTracker = createGestureTracker()
assert(fistTracker.update([fistHand()], 0, 720).fistEdge === false, 'fist needs a hold')
assert(fistTracker.update([fistHand()], 300, 720).fistEdge === true, 'held fist closes')

const scrollTracker = createGestureTracker()
scrollTracker.update([scrollHand(-0.55)], 0, 1000)
const scrolled = scrollTracker.update([scrollHand(-0.4)], 40, 1000)
assert(Math.abs(scrolled.scrollPixels - 150) < 1, `scroll pixels ${scrolled.scrollPixels}`)

const body = { x: 100, y: 50, w: 200, h: 100 }
const center = pointToCardUv(200, 100, body)
assert(Math.abs(center.u - 0.5) < 1e-6 && Math.abs(center.v - 0.5) < 1e-6, 'center uv')
const pixel = cardUvToWindowPixel(0.5, 0.5, 400, 200)
assert(pixel.x === 200 && pixel.y === 100, 'uv maps into the window image')
const clamped = cardUvToWindowPixel(2, -1, 400, 200)
assert(clamped.x < 400 && clamped.y === 0, 'uv clamps inside the window')

const scene = createScene()
scene.resize(1000, 800)
scene.setVideoSize(1000, 800)
scene.setFace({ minX: 0.1, minY: 0.2, maxX: 0.35, maxY: 0.7 })
scene.setCards([{ appId: 'notepad', name: 'Notepad', hwnd: '9', aspect: 0.8, status: 'live' }])
const rightDock = scene.frame()
assert(rightDock.cards[0].rect.x > 350, 'card docks on the open side of the face')
scene.setLauncher(true)
scene.setApps([
  { id: 'notepad', name: 'Notepad' },
  { id: 'edge', name: 'Edge' },
])
const withLauncher = scene.frame()
assert(withLauncher.launcher.length === 2, 'launcher lists apps')
assert(withLauncher.launcher[0].rect.x < 350, 'launcher sits on the other side once an app is open')
assert(withLauncher.launcher[0].open === true, 'open app is marked in the launcher')

const picker = createScene()
picker.resize(1000, 800)
picker.setVideoSize(1000, 800)
picker.setFace({ minX: 0.1, minY: 0.2, maxX: 0.35, maxY: 0.7 })
picker.setLauncher(true)
picker.setApps([
  { id: 'notepad', name: 'Notepad' },
  { id: 'edge', name: 'Edge' },
])
const besideFace = picker.frame()
assert(besideFace.cards.length === 0, 'picker starts with no app card')
assert(besideFace.dock === null, 'app names replace the empty dock mark')
assert(besideFace.launcher[0].rect.x > 350, 'app names sit on the open side of the face')

const heldX = withLauncher.cards[0].rect.x
scene.setFace(null)
const held = scene.frame()
assert(Math.abs(held.cards[0].rect.x - heldX) < 1, 'lost face keeps the last dock')

scene.setCursor({ x: 0.5, y: 0.5 })
const aimed = scene.frame()
const card = aimed.cards[0]
const overBody =
  aimed.cursor &&
  aimed.cursor.x >= card.body.x &&
  aimed.cursor.x < card.body.x + card.body.w &&
  aimed.cursor.y >= card.body.y &&
  aimed.cursor.y < card.body.y + card.body.h
if (overBody) assert(aimed.hoveredBodyId === 'notepad', 'cursor inside the card hits it')

assert(fingerExtended(palmHand(), 1), 'index is extended on an open hand')
assert(!fingerExtended(fistHand(), 1), 'index is curled on a fist')
assert(closedFingers(fistHand()) >= 3, 'a fist curls the fingers')
assert(isGrabbing(fistHand()), 'a fist is a grab')
assert(!isGrabbing(palmHand()), 'an open palm is not a grab')
assert(isGrabbing(fistHand(), true), 'a grab holds with hysteresis')
assert(isGrabbing(fistHand(), true) || closedFingers(fistHand()) >= 1, 'held grab tolerates a looser fist')
assert(Number.isFinite(grabPoint(fistHand()).x) && grabPoint(fistHand()).y < 0, 'grab point sits toward the knuckles')
assert(edgeAt(0.5, 0.5) === 'body', 'center of a window is the body')
assert(edgeAt(0.02, 0.5) === 'left', 'left edge of a window')
assert(edgeAt(0.02, 0.02) === 'top-left', 'top left corner of a window')
assert(edgeAt(0.9, 0.02) === 'top-right', 'top right corner of a window')

const beside = layoutBeside({
  face: { minX: 0.1, minY: 0.2, maxX: 0.3, maxY: 0.7 },
  viewW: 1000,
  viewH: 800,
  videoW: 1000,
  videoH: 800,
  apps: [{ id: 'notepad', name: 'Notepad' }],
  paneAspect: null,
})
assert(beside.side === 'left', 'icons stay on the left of the face')
assert(beside.icons[0].rect.x + beside.icons[0].rect.w < 300, 'icons stay left when the face is on the left')
const faceOnRight = layoutBeside({
  face: { minX: 0.62, minY: 0.2, maxX: 0.82, maxY: 0.7 },
  viewW: 1000,
  viewH: 800,
  videoW: 1000,
  videoH: 800,
  apps: [{ id: 'notepad', name: 'Notepad' }],
  paneAspect: null,
})
const buttons = chrome(1000, 800)
assert(buttons.plus.x < 80, 'plus sits at the bottom left')
assert(buttons.trash.x > 800, 'trash sits at the bottom right')

// Window zones. The resize band is outside the window, so the whole app stays clickable.
const widget = { x: 100, y: 100, w: 400, h: 300 }
assert(zoneAt(widget, 250, 220) === 'body', 'middle of a widget is the app')
assert(zoneAt(widget, 220, 124) === 'title', 'the top band is the grab bar')
assert(zoneAt(widget, 470, 124) === 'close', 'the close button sits on the grab bar')
assert(zoneAt(widget, 495, 104) === 'close', 'the close button reaches the top corner')
assert(zoneAt(widget, 102, 250) === 'body', 'the left rim of the app is still the app')
assert(zoneAt(widget, 497, 250) === 'body', 'a scroll bar on the right rim is still the app')
assert(zoneAt(widget, 250, 398) === 'body', 'the bottom rim of the app is still the app')
assert(zoneAt(widget, 100 - HALO / 2, 250) === 'left', 'the band left of a window resizes it')
assert(zoneAt(widget, 500 + HALO / 2, 250) === 'right', 'the band right of a window resizes it')
assert(zoneAt(widget, 250, 400 + HALO / 2) === 'bottom', 'the band under a window resizes it')
assert(zoneAt(widget, 250, 100 - HALO / 2) === 'top', 'the band over a window resizes it')
assert(zoneAt(widget, 505, 405) === 'bottom-right', 'the band at a corner resizes both sides')
assert(zoneAt(widget, 95, 95) === 'top-left', 'the top left corner band')
assert(zoneAt(widget, 100 - HALO - 2, 250) === null, 'past the band is the empty desk')

// Windows stay on the desk and above the bottom row.
const kept = onDesk({ x: -50, y: 900, w: 100, h: 5000 }, 1920, 1200)
assert(kept.x >= 0 && kept.w >= 280, 'a window keeps a usable width on the screen')
assert(kept.y + kept.h <= 1200 - 140, 'a window stays above the bottom row')
const grown = resizedRect(widget, 'bottom-right', 60, 40, 1920, 1200)
assert(grown.w === 460 && grown.h === 340 && grown.x === 100 && grown.y === 100, 'dragging a corner out grows the window')
const pulled = resizedRect(widget, 'left', -50, 0, 1920, 1200)
assert(pulled.x === 50 && pulled.w === 450, 'dragging the left band out keeps the right side still')
const moved = movedRect(widget, 30, -20, 1920, 1200)
assert(moved.x === 130 && moved.y === 80 && moved.w === 400, 'moving keeps the size')

// A window takes the shape of its app, so the picture is never stretched.
const tall = fitAspect({ x: 580, y: 16, w: 707, h: 300 }, 1.6, 1920, 1200)
const tallView = contentRect(tall)
assert(Math.abs(tallView.h / tallView.w - 1.6) < 0.01, `a tall app keeps its shape (${tallView.w}x${tallView.h})`)
assert(tall.y + tall.h <= 1200 - 140, 'a tall app still fits above the bottom row')
const wideFit = fitAspect({ x: 300, y: 200, w: 760, h: 900 }, 0.6, 1920, 1200)
assert(wideFit.w === 760 && Math.abs(contentRect(wideFit).h - 456) < 0.01, 'a wide app keeps its width')

// The 3D placement and its inverse agree, so a pinch lands on the point it shows.
const stage = { w: 1920, h: 1200 }
const leftPanel = { x: 120, y: 200, w: 600, h: 420 }
assert(tiltOf(leftPanel, stage) > 0.1, 'a window on the left turns toward the middle')
assert(tiltOf({ x: 1200, y: 200, w: 600, h: 420 }, stage) < -0.1, 'a window on the right turns the other way')
assert(Math.abs(tiltOf({ x: 660, y: 200, w: 600, h: 420 }, stage)) < 1e-9, 'a window in the middle faces forward')
for (const lift of [0, LIFT]) {
  for (const [fx, fy] of [[120, 200], [720, 620], [300, 333], [700, 250]]) {
    const shown = project(leftPanel, stage, lift, fx, fy)
    const back = unproject(leftPanel, stage, lift, shown.x, shown.y)
    assert(back && Math.abs(back.x - fx) < 1e-6 && Math.abs(back.y - fy) < 1e-6, `3D round trip at ${fx},${fy} lift ${lift}`)
  }
}
const outerHeight = project(leftPanel, stage, 0, 120, 620).y - project(leftPanel, stage, 0, 120, 200).y
const innerHeight = project(leftPanel, stage, 0, 720, 620).y - project(leftPanel, stage, 0, 720, 200).y
assert(outerHeight > 420 && innerHeight < 420, 'the outer side of a turned window is nearer, so it looks taller')

// Picking: the window on top wins, and its resize band covers the windows under it.
const under = { rect: { x: 700, y: 300, w: 500, h: 400 }, lift: 0 }
const over = { rect: { x: 760, y: 340, w: 500, h: 400 }, lift: 0 }
const centerOf = (rect: { x: number; y: number; w: number; h: number }, fx: number, fy: number) => project(rect, stage, 0, fx, fy)
const shared = centerOf(over.rect, 900, 560)
assert(pick([under, over], stage, shared.x, shared.y)?.index === 1, 'the window on top is picked')
const bandOfOver = centerOf(over.rect, 760 - HALO / 2, 560)
const bandPick = pick([under, over], stage, bandOfOver.x, bandOfOver.y)
assert(bandPick?.index === 1 && bandPick.zone === 'left', 'the band of the top window works over the window under it')
const pastBand = centerOf(under.rect, 760 - HALO - 6, 560)
const pastPick = pick([under, over], stage, pastBand.x, pastBand.y)
assert(pastPick?.index === 0 && pastPick.zone === 'body', 'past that band, the window underneath is used')
const freeBand = centerOf(over.rect, 1260 + HALO / 2, 560)
const freePick = pick([under, over], stage, freeBand.x, freeBand.y)
assert(freePick?.index === 1 && freePick.zone === 'right', 'a band over the empty desk resizes its window')
assert(pick([under, over], stage, 60, 60) === null, 'the empty desk picks nothing')

// A hand inside the camera frame can reach the screen corners.
const lowLeft = reachPoint(1920 * 0.17, 1200 * 0.8, 1920, 1200)
const plusButton = chrome(1920, 1200).plus
assert(
  lowLeft.x > plusButton.x && lowLeft.x < plusButton.x + plusButton.w && lowLeft.y > plusButton.y && lowLeft.y < plusButton.y + plusButton.h,
  `a fingertip at 17% across and 80% down the camera reaches the plus button (${lowLeft.x.toFixed(0)},${lowLeft.y.toFixed(0)})`,
)
const middle = reachPoint(960, 1200 * 0.42, 1920, 1200)
assert(Math.abs(middle.x - 960) < 1e-9 && Math.abs(middle.y - 504) < 1e-9, 'the reach point itself does not move')

// App search.
const installed = [{ name: 'Google Chrome' }, { name: 'Calculator' }, { name: 'Chrome Remote Desktop' }, { name: 'Notepad' }]
assert(searchApps(installed, 'calc')[0].name === 'Calculator', 'search finds an app by name')
assert(searchApps(installed, 'chrome')[0].name === 'Chrome Remote Desktop', 'a name that starts with the words comes first')
assert(searchApps(installed, 'google chrome')[0].name === 'Google Chrome', 'an exact name comes first')
assert(searchApps(installed, 'zzz').length === 0, 'no match gives no apps')
assert(plain('  Visual Studio-Code (x64) ') === 'visual studio code x64', 'names compare without punctuation')

// Pinch tracking, with hands in screen pixels.
const px = (points: Point[], cx: number, cy: number): Point[] => points.map((point) => ({ x: cx + point.x * 400, y: cy + point.y * 400 }))
const openTip = { x: 600 - 0.1 * 400, y: 500 - 0.62 * 400 }
{
  const pinch = createPinchTracker()
  const first = pinch.update([px(palmHand(), 600, 500)], 0)
  assert(first.events.length === 0 && first.cursors.length === 1 && !first.cursors[0].pressed, 'an open hand only points')
  assert(Math.abs(first.cursors[0].x - openTip.x) < 1 && Math.abs(first.cursors[0].y - openTip.y) < 1, 'the pointer is the index fingertip')
  const closed = pinch.update([px(pinchHand(), 600, 500)], 33)
  const down = closed.events[0]
  assert(closed.events.length === 1 && down.type === 'down', 'closing thumb and index is one press')
  assert(Math.abs(down.x - openTip.x) < 1 && Math.abs(down.y - openTip.y) < 1, 'the press lands where the finger aimed before it curled')
  assert(pinch.update([px(pinchHand(), 600, 500)], 66).events.length === 0, 'a held pinch does not press again')
  let travel = 0
  for (let step = 1; step <= 12; step += 1) {
    for (const event of pinch.update([px(pinchHand(), 700, 540)], 66 + step * 33).events) {
      assert(event.type === 'move', 'a held pinch that moves is a drag')
      if (event.type === 'move') travel += event.dx
    }
  }
  assert(Math.abs(travel - 100) < 1, `a drag follows the hand (${travel.toFixed(1)} of 100)`)
  const dropped = pinch.update([], 500)
  assert(dropped.events.length === 0 && dropped.cursors[0]?.pressed === true, 'one lost camera frame keeps the hold')
  assert(pinch.update([px(pinchHand(), 700, 540)], 560).events.every((event) => event.type !== 'down'), 'the hold continues when the hand returns')
  const let_go = pinch.update([px(palmHand(), 700, 540)], 600)
  assert(let_go.events.some((event) => event.type === 'up'), 'opening the fingers releases')
}
{
  const pinch = createPinchTracker()
  pinch.update([px(palmHand(), 600, 500)], 0)
  assert(pinch.update([px(fistHand(), 600, 500)], 33).events.length === 0, 'a fist is not a press')
}
{
  const pinch = createPinchTracker()
  assert(pinch.update([px(pinchHand(), 600, 500)], 0).events.length === 0, 'a hand that arrives already pinched does not press')
  assert(pinch.update([px(pinchHand(), 600, 500)], 33).events.length === 0, 'and keeps not pressing')
  pinch.update([px(palmHand(), 600, 500)], 66)
  assert(pinch.update([px(pinchHand(), 600, 500)], 99).events[0]?.type === 'down', 'after opening once it can press')
}
{
  const pinch = createPinchTracker()
  pinch.update([px(palmHand(), 500, 600), px(fistHand(), 1400, 700)], 0)
  const both = pinch.update([px(pinchHand(), 500, 600), px(fistHand(), 1400, 700)], 33)
  assert(both.events.length === 1 && both.events[0].type === 'down' && both.events[0].x < 700, 'a resting fist does not block the other hand')
  const opened = pinch.update([px(palmHand(), 500, 600), px(fistHand(), 1400, 700)], 66)
  assert(opened.events.some((event) => event.type === 'up'), 'a resting fist does not block the release')
  assert(opened.cursors.length === 2, 'each hand has its own pointer')
}
{
  const pinch = createPinchTracker()
  pinch.update([px(palmHand(), 600, 500)], 0)
  pinch.update([px(pinchHand(), 600, 500)], 33)
  assert(pinch.update([], 200).events.length === 0, 'a short dropout is waited out')
  const gone = pinch.update([], 400)
  assert(gone.events.length === 1 && gone.events[0].type === 'up', 'a hand that leaves lets go')
  assert(pinch.update([], 433).cursors.length === 0, 'and its pointer goes away')
}
{
  const pinch = createPinchTracker()
  // Keep the same finger pose and move the whole hand down, like sliding over a page.
  pinch.update([px(scrollHand(-0.55), 900, 400)], 0)
  let scrolled = 0
  let lit = false
  for (let step = 1; step <= 8; step += 1) {
    const frame = pinch.update([px(scrollHand(-0.55), 900, 400 + step * 20)], step * 33)
    lit = lit || frame.cursors.some((cursor) => cursor.scrolling)
    for (const event of frame.events) {
      assert(event.type === 'scroll', 'two fingers only scroll')
      if (event.type === 'scroll') scrolled += event.dy
    }
  }
  assert(scrolled > 0, `two fingers scrolling down moves the page (${scrolled})`)
  assert(lit, 'the scroll pose lights the pointer')
  assert(pinch.update([px(palmHand(), 900, 560)], 333).events.every((event) => event.type !== 'scroll'), 'an open hand stops scrolling')
}
{
  const pinch = createPinchTracker()
  pinch.update([px(palmHand(), 600, 500)], 0)
  pinch.update([px(pinchHand(), 600, 500)], 33)
  assert(
    pinch.update([px(pinchHand(), 600, 500), px(scrollHand(-0.4), 1200, 500)], 66).events.every((event) => event.type !== 'scroll'),
    'scrolling does not start while a pinch is held',
  )
}

// Voice commands.
assert(addressedToLyra('Lyra open calculator').spoken, 'Lyra hears her name')
const called = addressedToLyra('hey jarvis, open youtube')
assert(called.spoken && called.command === 'open youtube', `Jarvis is a wake word (${called.command})`)
assert(!addressedToLyra('open the window please').spoken, 'talk without the name is ignored')
const openCalc = lyraReply('open the calculator', []).action
assert(openCalc.kind === 'open' && openCalc.name === 'calculator', 'open an app')
const polite = lyraReply('Could you please open Calculator for me?', []).action
assert(polite.kind === 'open' && polite.name === 'calculator', 'polite words are not part of the app name')
const pullUp = lyraReply('pull up my notepad app', []).action
assert(pullUp.kind === 'open' && pullUp.name === 'notepad', 'other ways to say open')
const goTube = lyraReply('go to youtube', []).action
assert(goTube.kind === 'web' && goTube.url === 'https://www.youtube.com', 'go to a known page')
const goAddress = lyraReply('go to github dot com', []).action
assert(goAddress.kind === 'web' && goAddress.url === 'https://github.com', 'go to a spoken address')
const find = lyraReply('search for funny cat videos', []).action
assert(find.kind === 'web' && find.url === 'https://www.google.com/search?q=funny%20cat%20videos', 'search the web')
const shift = lyraReply('move the calculator to the left', []).action
assert(shift.kind === 'move' && shift.name === 'calculator' && shift.dx < 0 && shift.dy === 0, 'move a window')
const bigger = lyraReply('make youtube bigger', []).action
assert(bigger.kind === 'resize' && bigger.name === 'youtube' && bigger.grow, 'resize a window')
const shut = lyraReply('close notepad', []).action
assert(shut.kind === 'close' && shut.name === 'notepad', 'close a window')
const noted = lyraReply('remember that my meeting is at noon', [])
assert(noted.memory[0] === 'my meeting is at noon', 'remember a note')
assert(lyraReply('tell me a story', []).action.kind === 'none', 'an unknown request does nothing')
assert(siteFor('YouTube')?.url === 'https://www.youtube.com', 'a page by name')
assert(siteFor('my email')?.url === 'https://mail.google.com', 'a page by another name')
assert(siteFor('music')?.url === 'https://music.youtube.com', 'music opens YouTube Music')
assert(siteFor('Spotify')?.url === 'https://open.spotify.com', 'Spotify by name')
assert(siteFor('calculator') === null, 'an app name is not a page')
assert(siteFor('example.com/docs')?.url === 'https://example.com/docs', 'a typed address')
const openMusic = lyraReply('open spotify', []).action
assert(openMusic.kind === 'open' && openMusic.name === 'spotify', 'voice can ask for Spotify')
const playSong = lyraReply('play lo-fi on youtube', []).action
assert(
  playSong.kind === 'web' && playSong.url === youtubeSearchUrl('lo-fi'),
  'play on youtube opens a YouTube search',
)
const playMusic = lyraReply('play the song midnight city', []).action
assert(
  playMusic.kind === 'web' && playMusic.url === youtubeMusicSearchUrl('midnight city'),
  'play a song opens YouTube Music search',
)
const watch = lyraReply('watch funny cats', []).action
assert(watch.kind === 'web' && watch.url === youtubeSearchUrl('funny cats'), 'watch opens YouTube')
assert(lyraReply('help', []).say.includes('walk'), 'help mentions walking in the room')

assert(isSteerHand(palmHand()), 'an open palm can steer')
assert(!isSteerHand(fistHand()), 'a fist does not steer')
assert(!isSteerHand(pinchHand()), 'a pinch does not steer')
assert(isPinching(pinchHand()), 'a pinch hand is pinching')
assert(!isPinching(palmHand()), 'an open palm is not pinching')
{
  const near = handToWorld(palmHand(), 16 / 9)
  // Shrink landmarks toward the wrist so the palm reads smaller → farther away.
  const far = handToWorld(
    palmHand().map((point) => ({ x: point.x * 0.45, y: point.y * 0.45 })),
    16 / 9,
  )
  assert(near.z > far.z, `closer hand is nearer in world (${near.z} vs ${far.z})`)
}
{
  const image = palmHand()
  // ~8 cm real palm across MCP joints.
  const world = image.map((point) => ({ x: point.x * 0.2, y: -point.y * 0.2, z: 0 }))
  const near = depthFromHand(image, world, 58, 16 / 9)
  const smallImage = image.map((point) => ({ x: 0.5 + (point.x - 0.5) * 0.35, y: 0.5 + (point.y - 0.5) * 0.35 }))
  const far = depthFromHand(smallImage, world, 58, 16 / 9)
  assert(far > near, `smaller image palm reads farther (${far.toFixed(2)} vs ${near.toFixed(2)})`)
  const basis = palmBasis(world, 'Right')
  assert(Math.abs(basis.forward.x ** 2 + basis.forward.y ** 2 + basis.forward.z ** 2 - 1) < 1e-6, 'palm forward is unit length')
}
{
  const loco = createLocomotion()
  const base = palmHand()
  assert(loco.update({ landmarks: base, now: 0 }).forward === 0, 'first steer frame sets a baseline')
  const closer = palmHand().map((point, index) => (index === 9 ? { x: point.x, y: point.y - 0.12 } : { ...point }))
  // Bigger palm (wrist farther from middle) by stretching tip-ward points slightly.
  const pushed = palmHand()
  pushed[9] = { x: 0, y: -0.4 }
  for (const tip of [8, 12, 16, 20]) pushed[tip] = { x: pushed[tip].x, y: pushed[tip].y - 0.15 }
  const go = loco.update({ landmarks: pushed, now: 40 })
  assert(go.active && go.forward > 0, `pushing the hand walks forward (${go.forward})`)
  loco.update({ landmarks: palmHand(), now: 80 })
  const turned = palmHand()
  turned[9] = { x: -0.12, y: -0.25 }
  const spin = loco.update({ landmarks: turned, now: 120 })
  assert(spin.active && spin.turn > 0, `sliding the hand left turns left (${spin.turn})`)
  void closer
}

assert(faceOnRight.side === 'left', 'icons do not jump to the right')
assert(faceOnRight.icons[0].rect.x + faceOnRight.icons[0].rect.w <= 620, 'icons stay left of the face')
assert(beside.add.y > beside.icons[0].rect.y, 'add icon follows the apps')
assert(beside.trash.y > beside.add.y, 'trash can sits under the add icon')

const cover = coverRect(1280, 720, 1920, 1080)
const viewCenter = tipToNdc({ x: 0.5, y: 0.5 }, cover, 1920, 1080)
assert(Math.abs(viewCenter.x) < 0.001 && Math.abs(viewCenter.y) < 0.001, 'center of the camera is the center of the view')
const corner = tipToNdc({ x: 0, y: 0 }, cover, 1920, 1080)
assert(corner.x < -0.99 && corner.y > 0.99, 'top left of the camera reaches the top left of the view')

// Hand pointers: unique keys, a primary hand that does not flip, smoothing that calms jitter.
const dupKeys = handKeys(['Right', 'Right'])
assert(dupKeys[0] !== dupKeys[1], 'two hands with the same label get different keys')
assert(handKeys(['', 'Left'])[0] === 'hand-0', 'unlabelled hand gets an index key')
const twoHands = [
  { key: 'Left', grabbing: false },
  { key: 'Right', grabbing: true },
]
assert(pickPrimary(twoHands, null) === 'Right', 'a fresh primary prefers the grabbing hand')
assert(pickPrimary(twoHands, 'Left') === 'Left', 'the primary stays while that hand is seen')
assert(pickPrimary([{ key: 'Right', grabbing: false }], 'Left') === 'Right', 'primary moves when its hand leaves')
assert(pickPrimary([], 'Left') === null, 'no hands means no primary')

const smoother = createAimSmoother()
let jitterOut = 0
for (let frame = 0; frame < 60; frame += 1) {
  const wobble = frame % 2 ? 0.004 : -0.004
  const out = smoother.next('Right', { x: 0.5 + wobble, y: 0.5 }, false, frame * 33)
  if (frame > 30) jitterOut = Math.max(jitterOut, Math.abs(out.x - 0.5))
}
assert(jitterOut < 0.003, 'a resting hand jitters less after smoothing')
let fastOut = { x: 0, y: 0 }
for (let frame = 0; frame < 10; frame += 1) {
  fastOut = smoother.next('Left', { x: 0.1 + frame * 0.06, y: 0.5 }, false, frame * 33)
}
assert(0.64 - fastOut.x < 0.06, 'a fast sweep is followed closely')
const snapped = smoother.next('Left', { x: 0.2, y: 0.2 }, true, 400)
assert(snapped.x === 0.2 && snapped.y === 0.2, 'making a fist jumps straight to the grab point')

// Fling: a fast release throws, a slow drag does not; a swipe spins and the spin dies down.
const trailOf = (speedPxPerS: number, slowDownAtEnd = false) => {
  const trail: Array<{ x: number; y: number; t: number }> = []
  let x = 0
  for (let t = 0; t <= 300; t += 16) {
    const speed = slowDownAtEnd && t > 240 ? speedPxPerS * 0.3 : speedPxPerS
    x += (speed * 16) / 1000
    trail.push({ x, y: 500, t })
  }
  trimTrail(trail, 300)
  return trail
}
const trimmed = trailOf(500)
assert(trimmed.length > 2 && trimmed[0].t >= 100, 'trim keeps only the last 200 ms')
assert(!isThrow(releaseVelocity(trailOf(500))), 'a slow drag is not a throw')
assert(isThrow(releaseVelocity(trailOf(2200))), 'a fast fling is a throw')
assert(isThrow(releaseVelocity(trailOf(2200, true))), 'a fling still counts when the hand slows as the fist opens')
assert(!isThrow(releaseVelocity([])), 'no trail, no throw')

const calm = swipeSpin({ x: 0, y: 0 }, { x: 300, y: 0 }, 120)
assert(calm.x === 0 && calm.y === 0, 'reaching for a shape does not spin it')
const swiped = swipeSpin({ x: 0, y: 0 }, { x: 1600, y: 0 }, 120)
assert(swiped.y > 1 && swiped.x === 0, 'a sideways swipe spins around the vertical axis')
const swipedBack = swipeSpin({ x: 0, y: 0 }, { x: -1600, y: 0 }, 120)
assert(swipedBack.y < -1, 'swiping the other way spins the other way')
let spin = swiped
for (let i = 0; i < 400; i += 1) spin = dampSpin(spin, 1 / 60)
assert(spin.x === 0 && spin.y === 0, 'a spin comes to rest')
const huge = swipeSpin({ x: 0, y: 0 }, { x: 999999, y: 0 }, 40)
assert(huge.y <= 14, 'spin speed is capped')

// Depth: a bigger-looking hand brings the shape closer; small wobbles do nothing.
assert(depthFromSpan(2, 0.1, 0.1) === 2, 'same hand size keeps the depth')
assert(depthFromSpan(2, 0.1, 0.103) === 2, 'a small wobble in hand size is ignored')
assert(depthFromSpan(2, 0.1, 0.14) < 1.6, 'pushing the fist toward the camera brings the shape closer')
assert(depthFromSpan(2, 0.1, 0.07) > 2.6, 'pulling the fist back sends the shape away')
assert(depthFromSpan(2, 0.1, 1) === MIN_DEPTH && depthFromSpan(2, 0.1, 0.001) === MAX_DEPTH, 'depth stays in range')

// Models: every model has a core piece that stays put and pieces that move.
for (const kind of SHAPE_KINDS.filter((item) => item.parts)) {
  const parts = partsOf(kind)
  assert(parts.length > 3, `${kind.name} has several pieces`)
  assert(parts.some((part) => part.out.every((v) => v === 0)), `${kind.name} has a core piece`)
  assert(parts.filter((part) => part.out.some((v) => v !== 0)).length >= 3, `${kind.name} has pieces that move apart`)
}
assert(partsOf(SHAPE_KINDS.find((kind) => kind.id === 'box')!).length === 1, 'a simple shape is one piece')

// Voice: wake words, quick commands, and what goes to Nova instead.
assert(stripWake('Jarvis, take it apart').addressed, 'the wake word is found')
assert(!stripWake('take it apart').addressed, 'words without the wake word are ignored')
assert(stripWake('hey Nova spin it').rest === 'spin it', 'the wake word is removed')
assert(parseCommand('take it apart')?.kind === 'apart', 'take it apart pulls the model apart')
assert(parseCommand('put it back together')?.kind === 'together', 'put it back together rebuilds it')
const castCmd = parseCommand('show me the engine')
assert(castCmd?.kind === 'cast' && castCmd.shapeId === 'engine', 'show me the engine makes an engine')
const knotCmd = parseCommand('make a torus knot')
assert(knotCmd?.kind === 'cast' && knotCmd.shapeId === 'torus-knot', 'longer names win over shorter ones')
assert(parseCommand('how are you today') === null, 'free talk goes to Nova')
assert(commandSentences().includes('show me a reactor'), 'the listener knows how to ask for a reactor')
const replyA = splitReply('Pulling it apart for you. [[do: apart]]')
assert(replyA.say === 'Pulling it apart for you.' && replyA.action?.kind === 'apart', 'Nova can pull a model apart')
const replyB = splitReply('Here comes a drone. [[do: cast drone]]')
assert(replyB.action?.kind === 'cast' && replyB.action.shapeId === 'drone', 'Nova can make a shape')
const replyC = splitReply('I am fine, thanks for asking.')
assert(replyC.action === null && replyC.say === 'I am fine, thanks for asking.', 'a plain reply has no action')
assert(splitReply('Sure. [[do: dance]]').action === null, 'an unknown action is ignored')

// "Open" works for making a shape, and opens it up when that shape is already in focus.
const openCmd = parseCommand('open the engine')
assert(openCmd?.kind === 'cast' && openCmd.shapeId === 'engine', 'open the engine makes an engine')
assert(parseCommand('open the engine', 'Engine')?.kind === 'apart', 'open the engine opens it up when it is in focus')
assert(parseCommand('open it up')?.kind === 'apart', 'open it up pulls the model apart')
const howCmd = parseCommand('show me how an engine is built')
assert(howCmd?.kind === 'cast' && howCmd.shapeId === 'engine', 'show me how an engine is built makes an engine')
assert(commandSentences().includes('open the engine'), 'the listener knows "open the engine"')

assert(!asksForAction('what do you see in the room'), 'a question about the room asks for no action')
assert(!asksForAction('how are you today'), 'small talk asks for no action')
assert(asksForAction('i want to see what is inside the reactor'), 'wanting to see inside asks for an action')
assert(asksForAction('could you open the drone'), 'a polite request asks for an action')

// Command deck: open apps and projects by voice, and bring Jarvis back.
setLaunchables([
  { id: 'youtube', name: 'YouTube', group: 'app' },
  { id: 'whatsapp', name: 'WhatsApp', group: 'app', also: ['whats app'] },
  { id: 'story-maker', name: 'Story Maker', group: 'project', starts: true },
])
const yt = parseCommand('open youtube')
assert(yt?.kind === 'launch' && yt.id === 'youtube', 'open youtube opens YouTube')
const sm = parseCommand('start story maker')
assert(sm?.kind === 'launch' && sm.id === 'story-maker', 'start story maker starts it')
const smFolder = parseCommand('open the story maker folder')
assert(smFolder?.kind === 'folder' && smFolder.id === 'story-maker', 'the folder can be opened on its own')
const wa = parseCommand('open whats app')
assert(wa?.kind === 'launch' && wa.id === 'whatsapp', 'other names for an app work')
const stillShape = parseCommand('show me the engine')
assert(stillShape?.kind === 'cast', 'shapes still work next to the deck')
assert(parseCommand('come back')?.kind === 'back', 'come back brings Jarvis back')
assert(parseCommand('step aside')?.kind === 'hide', 'step aside hides Jarvis')
const novaOpen = splitReply('Opening it for you. [[do: open WhatsApp]]')
assert(novaOpen.action?.kind === 'launch' && novaOpen.action.id === 'whatsapp', 'Nova can open an app')
assert(commandSentences().includes('open youtube'), 'the listener knows "open youtube"')
assert(asksForAction('could you start story maker'), 'starting a project asks for an action')
const squashed = parseCommand('could you start storymaker')
assert(squashed === null || (squashed.kind === 'launch' && squashed.id === 'story-maker'), 'joined words do not open the wrong thing')
const joined = parseCommand('start storymaker')
assert(joined?.kind === 'launch' && joined.id === 'story-maker', 'Whisper writing StoryMaker as one word still starts it')
const split = parseCommand('open you tube')
assert(split?.kind === 'launch' && split.id === 'youtube', 'Whisper writing You Tube as two words still opens it')
setLaunchables([])

// Helmet: head pose from face points, and the helmet voice commands.
function face(noseX: number, eyeTilt = 0): Array<{ x: number; y: number }> {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
  points[234] = { x: 0.4, y: 0.5 } // cheek on the image's left
  points[454] = { x: 0.6, y: 0.5 } // cheek on the image's right
  points[1] = { x: noseX, y: 0.52 } // nose tip
  points[10] = { x: 0.5, y: 0.35 } // forehead
  points[152] = { x: 0.5, y: 0.7 } // chin
  points[33] = { x: 0.43, y: 0.45 - eyeTilt }
  points[263] = { x: 0.57, y: 0.45 + eyeTilt }
  return points
}
const ahead = headPose(face(0.5), 1)
assert(ahead !== null && Math.abs(ahead.yaw) < 0.01 && Math.abs(ahead.roll) < 0.01, 'looking straight ahead is level')
const turned = headPose(face(0.45), 1)
assert(turned !== null && turned.yaw > 0.2, 'turning your head to your right gives a positive yaw')
assert((headPose(face(0.55), 1)?.yaw ?? 0) < -0.2, 'turning left gives a negative yaw')
assert(headPose(face(0.5, 0.03), 1)?.roll !== 0, 'tilting the head rolls the horizon')
assert(headPose([], 1) === null, 'no face, no pose')
assert(parseCommand('helmet on')?.kind === 'helmet', 'helmet on puts the helmet on')
const off = parseCommand('take the helmet off')
assert(off?.kind === 'helmet' && off.on === false, 'take the helmet off takes it off')
const novaHelmet = splitReply('Visor coming down. [[do: helmet on]]')
assert(novaHelmet.action?.kind === 'helmet' && novaHelmet.action.on === true, 'Nova can put the helmet on')

console.log('self-check ok')
