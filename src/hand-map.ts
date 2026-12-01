import type { HandPose } from './hand-space'

export type MapStep = 'raise' | 'palms' | 'turn' | 'backs' | 'pinch' | 'done'

export type MapStatus = {
  step: MapStep
  prompt: string
  progress: number
  done: boolean
}

type SideSample = {
  depth: number
  yaw: number
  pitch: number
  roll: number
  forwardZ: number
}

export type HandMapProfile = {
  hands: SideSample[]
  finishedAt: number
}

const HOLD_MS = 900

function openPalm(pose: HandPose): boolean {
  return pose.pinch > 0.4 && pose.score > 0.5
}

function primary(poses: HandPose[]): HandPose | null {
  if (!poses.length) return null
  return [...poses].sort((a, b) => b.score - a.score)[0]
}

/**
 * One-hand guided scan. Prompts tell you when to turn; samples orientations.
 */
export function createHandMapper() {
  let step: MapStep = 'raise'
  let holdSince: number | null = null
  const hands: SideSample[] = []

  function sample(pose: HandPose): SideSample {
    return {
      depth: pose.depthM,
      yaw: pose.yaw,
      pitch: pose.pitch,
      roll: pose.roll,
      forwardZ: pose.forward.z,
    }
  }

  function push(pose: HandPose): void {
    if (hands.length < 80) hands.push(sample(pose))
  }

  function holding(ok: boolean, now: number): number {
    if (!ok) {
      holdSince = null
      return 0
    }
    if (holdSince == null) holdSince = now
    return Math.min(1, (now - holdSince) / HOLD_MS)
  }

  function advance(): void {
    holdSince = null
    if (step === 'raise') step = 'palms'
    else if (step === 'palms') step = 'turn'
    else if (step === 'turn') step = 'backs'
    else if (step === 'backs') step = 'pinch'
    else if (step === 'pinch') step = 'done'
  }

  function promptFor(): string {
    switch (step) {
      case 'raise':
        return 'Hold one hand up, fingers open.'
      case 'palms':
        return 'Palm toward the camera — hold still.'
      case 'turn':
        return 'Slowly turn your hand (thumb out to the side).'
      case 'backs':
        return 'Flip so the back of your hand faces the camera.'
      case 'pinch':
        return 'Pinch thumb to index, hold, then open.'
      case 'done':
        return 'Hand mapped. Pinpoints follow your fingertips. Escape exits.'
    }
  }

  return {
    status(now = performance.now()): MapStatus {
      return {
        step,
        prompt: promptFor(),
        progress: holdSince == null ? 0 : Math.min(1, (now - holdSince) / HOLD_MS),
        done: step === 'done',
      }
    },

    profile(): HandMapProfile | null {
      if (step !== 'done') return null
      return { hands: hands.slice(), finishedAt: Date.now() }
    },

    feed(poses: HandPose[], now: number): MapStatus {
      if (step === 'done') return this.status(now)
      const hand = primary(poses)

      if (step === 'raise') {
        const ok = Boolean(hand && openPalm(hand))
        const progress = holding(ok, now)
        if (ok && hand) push(hand)
        if (progress >= 1) advance()
        return { step, prompt: promptFor(), progress, done: false }
      }

      if (step === 'palms') {
        const ok = Boolean(hand && openPalm(hand) && hand.forward.z > 0.3)
        const progress = holding(ok, now)
        if (ok && hand) push(hand)
        if (progress >= 1) advance()
        return { step, prompt: promptFor(), progress, done: false }
      }

      if (step === 'turn') {
        const ok = Boolean(hand && openPalm(hand) && Math.abs(hand.roll) > 22)
        const progress = holding(ok, now)
        if (ok && hand) push(hand)
        if (progress >= 1) advance()
        return { step, prompt: promptFor(), progress, done: false }
      }

      if (step === 'backs') {
        const ok = Boolean(hand && openPalm(hand) && hand.forward.z < 0.08)
        const progress = holding(ok, now)
        if (ok && hand) push(hand)
        if (progress >= 1) advance()
        return { step, prompt: promptFor(), progress, done: false }
      }

      if (step === 'pinch') {
        const ok = Boolean(hand && hand.pinching)
        const progress = holding(ok, now)
        if (ok && hand) push(hand)
        if (progress >= 1) {
          advance()
          try {
            localStorage.setItem('jarvis-hand-map', JSON.stringify({ hands, finishedAt: Date.now() }))
          } catch {
            /* ignore */
          }
        }
        return { step, prompt: promptFor(), progress, done: false }
      }

      return this.status(now)
    },
  }
}

export type HandMapper = ReturnType<typeof createHandMapper>
