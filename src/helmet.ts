import type { HeadPose } from './head-pose'

/** What the helmet shows each frame. */
export type HelmetState = {
  head: HeadPose | null
  /** The hologram in focus, on screen, for the target lock. */
  target: { x: number; y: number; label: string; depth: number; parts: number; held: boolean } | null
  camFps: number
  trackFps: number
  detectMs: number
  micLevel: number
  voice: string
  nova: 'standby' | 'thinking' | 'looking' | 'speaking'
  whisper: boolean
  cpu: number | null
  mem: number | null
  shapes: number
}

export type Helmet = {
  root: HTMLElement
  isOn(): boolean
  setOn(on: boolean): void
  update(state: HelmetState, now: number): void
}

const DIRECTIONS: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }
/** Pixels per degree on the compass strip. */
const PX_PER_DEG = 6
/** How far the head may turn the compass, in degrees each way. */
const HEAD_DEGREES = 55

function compassStrip(): string {
  let html = ''
  // Two full turns, so the strip never runs out at either end.
  for (let deg = -360; deg <= 360; deg += 5) {
    const wrapped = ((deg % 360) + 360) % 360
    const x = (deg + 360) * PX_PER_DEG
    const major = deg % 45 === 0
    html += `<i class="tick${major ? ' major' : ''}" style="left:${x}px"></i>`
    if (major) html += `<b style="left:${x}px">${DIRECTIONS[wrapped] ?? wrapped}</b>`
    else if (deg % 15 === 0) html += `<em style="left:${x}px">${wrapped}</em>`
  }
  return html
}

function row(label: string, key: string): string {
  return `<div class="hud-row"><span>${label}</span><span data-k="${key}">—</span></div>`
}

function bar(label: string, key: string): string {
  return `<div class="hud-row"><span>${label}</span><span class="hud-bar"><i data-k="${key}"></i></span></div>`
}

/**
 * The view from inside the helmet: curved visor glass, a compass and horizon that follow your head,
 * a target lock on the hologram in focus, and system readouts at the sides.
 */
export function createHelmet(host: HTMLElement): Helmet {
  const root = document.createElement('div')
  root.id = 'helmet'
  root.innerHTML = `
    <div class="visor"></div>
    <svg class="visor-rim" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
      <path d="M40 70 Q500 -10 960 70" />
      <path d="M40 530 Q500 615 960 530" />
      <path d="M18 160 Q-4 300 18 440" />
      <path d="M982 160 Q1004 300 982 440" />
    </svg>
    <div class="hud">
      <div class="compass">
        <div class="compass-strip">${compassStrip()}</div>
        <div class="compass-mark"></div>
        <div class="compass-read" data-k="heading">000</div>
      </div>
      <div class="horizon">
        <i class="h-left"></i><i class="h-right"></i><i class="h-dot"></i>
      </div>
      <div class="readout left">
        <div class="hud-title">Systems</div>
        ${row('Camera', 'cam')}
        ${row('Tracking', 'track')}
        ${row('Vision', 'vision')}
        ${bar('Mic', 'mic')}
        ${row('Voice', 'voice')}
        ${row('Whisper', 'whisper')}
        ${row('Nova', 'nova')}
      </div>
      <div class="readout right">
        <div class="hud-title">Status</div>
        ${row('Time', 'time')}
        ${row('Date', 'date')}
        ${bar('CPU', 'cpu')}
        ${bar('Memory', 'mem')}
        ${row('Holograms', 'shapes')}
        ${row('Head', 'head')}
      </div>
      <div class="boot">
        <div class="boot-ring"></div>
        <div class="boot-lines">
          <span>Visor online</span><span>Head tracking</span><span>Nova link</span><span>All systems ready</span>
        </div>
      </div>
    </div>
    <div class="target">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle class="t-spin" cx="60" cy="60" r="46" />
        <circle class="t-inner" cx="60" cy="60" r="34" />
        <path class="t-brackets" d="M14 30 V14 H30 M90 14 H106 V30 M106 90 V106 H90 M30 106 H14 V90" />
      </svg>
      <div class="target-label"><b data-k="t-name"></b><span data-k="t-info"></span></div>
    </div>
  `
  host.appendChild(root)

  const hud = root.querySelector('.hud') as HTMLElement
  const strip = root.querySelector('.compass-strip') as HTMLElement
  const horizon = root.querySelector('.horizon') as HTMLElement
  const target = root.querySelector('.target') as HTMLElement
  const field = (key: string): HTMLElement => root.querySelector(`[data-k="${key}"]`) as HTMLElement
  let on = false
  let bootTimer = 0
  let pose: HeadPose = { yaw: 0, pitch: 0, roll: 0 }
  let slowAt = 0

  function text(key: string, value: string): void {
    const el = field(key)
    if (el.textContent !== value) el.textContent = value
  }

  function fill(key: string, amount: number | null): void {
    const el = field(key)
    el.style.width = `${Math.round(Math.max(0, Math.min(1, amount ?? 0)) * 100)}%`
    el.classList.toggle('hot', (amount ?? 0) > 0.85)
  }

  return {
    root,

    isOn(): boolean {
      return on
    },

    setOn(next: boolean): void {
      on = next
      document.body.classList.toggle('helmet', on)
      window.clearTimeout(bootTimer)
      root.classList.remove('booting')
      if (on) {
        void root.offsetWidth
        root.classList.add('booting')
        bootTimer = window.setTimeout(() => root.classList.remove('booting'), 2200)
      }
    },

    update(state: HelmetState, now: number): void {
      if (!on) return
      // Head: smooth, then move the HUD a little against the head, like glass close to your eyes.
      if (state.head) {
        const k = 0.25
        pose = {
          yaw: pose.yaw + (state.head.yaw - pose.yaw) * k,
          pitch: pose.pitch + (state.head.pitch - pose.pitch) * k,
          roll: pose.roll + (state.head.roll - pose.roll) * k,
        }
      }
      const yaw = Math.max(-1, Math.min(1, pose.yaw))
      const pitch = Math.max(-1, Math.min(1, pose.pitch))
      hud.style.transform = `translate(${(-yaw * 16).toFixed(1)}px, ${(pitch * 10).toFixed(1)}px)`
      const heading = yaw * HEAD_DEGREES
      strip.style.transform = `translateX(${(-(heading + 360) * PX_PER_DEG).toFixed(1)}px)`
      horizon.style.transform = `translate(-50%, calc(-50% + ${(pitch * 90).toFixed(1)}px)) rotate(${Math.max(-0.3, Math.min(0.3, pose.roll * 0.6)).toFixed(3)}rad)`

      // Target lock on the hologram in focus.
      if (state.target) {
        target.style.display = 'block'
        target.style.left = `${state.target.x}px`
        target.style.top = `${state.target.y}px`
        target.classList.toggle('locked', state.target.held)
        text('t-name', state.target.label)
        const parts = state.target.parts > 1 ? ` · ${state.target.parts} parts` : ''
        text('t-info', `${state.target.held ? 'LOCKED · ' : ''}range ${state.target.depth.toFixed(1)} m${parts}`)
      } else {
        target.style.display = 'none'
      }

      // Readouts change slowly; four times a second is plenty.
      fill('mic', state.micLevel)
      if (now - slowAt < 250) return
      slowAt = now
      text('heading', String(Math.round(((heading % 360) + 360) % 360)).padStart(3, '0'))
      text('cam', `${state.camFps} fps`)
      text('track', `${state.trackFps} fps`)
      text('vision', `${state.detectMs} ms`)
      text('voice', state.voice)
      text('whisper', state.whisper ? 'online' : 'offline')
      text('nova', state.nova)
      const clock = new Date()
      text('time', clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
      text('date', clock.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }))
      fill('cpu', state.cpu)
      fill('mem', state.mem)
      text('shapes', String(state.shapes))
      text('head', state.head ? 'tracked' : 'searching')
    },
  }
}
