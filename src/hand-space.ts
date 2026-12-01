import { clamp } from './hub-math'
import type { Point } from './types'

export type Vec3 = { x: number; y: number; z: number }

export type HandSample = {
  label: string
  /** Mirrored image landmarks in 0–1. */
  image: Point[]
  /** Mirrored MediaPipe world landmarks in meters (hand-local). */
  world: Vec3[]
  score: number
}

export type HandPose = {
  label: string
  score: number
  /** Pinch mid in scene meters (camera at origin, looking −Z). */
  position: Vec3
  /** Palm basis: +X across palm, +Y up the fingers, +Z out of the palm toward the camera when facing it. */
  right: Vec3
  up: Vec3
  forward: Vec3
  /** Euler-ish readout in degrees for the HUD. */
  yaw: number
  pitch: number
  roll: number
  /** Estimated distance from the camera lens, meters. */
  depthM: number
  pinch: number
  pinching: boolean
  /** All 21 joints in scene space. */
  joints: Vec3[]
}

const PINCH_DOWN = 0.28
const PINCH_UP = 0.44

function v(x: number, y: number, z: number): Vec3 {
  return { x, y, z }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return v(a.x - b.x, a.y - b.y, a.z - b.z)
}

function add(a: Vec3, b: Vec3): Vec3 {
  return v(a.x + b.x, a.y + b.y, a.z + b.z)
}

function scale(a: Vec3, s: number): Vec3 {
  return v(a.x * s, a.y * s, a.z * s)
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
}

function len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z)
}

function norm(a: Vec3): Vec3 {
  const L = len(a)
  return L > 1e-8 ? scale(a, 1 / L) : v(0, 1, 0)
}

function imageGap(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function worldGap(a: Vec3, b: Vec3): number {
  return len(sub(a, b))
}

/** One-Euro style low-pass: smooth when slow, follow when fast. */
export function createVecFilter(minCutoff = 1.2, beta = 0.35) {
  let hat: Vec3 | null = null
  let last = 0
  return {
    reset(): void {
      hat = null
      last = 0
    },
    next(sample: Vec3, now: number): Vec3 {
      if (!hat) {
        hat = { ...sample }
        last = now
        return { ...sample }
      }
      const dt = clamp((now - last) / 1000, 0.004, 0.08)
      last = now
      const speed = len(sub(sample, hat)) / dt
      const cutoff = minCutoff + beta * speed
      const te = 1 / (2 * Math.PI * cutoff)
      const a = 1 / (1 + te / dt)
      hat = {
        x: hat.x + (sample.x - hat.x) * a,
        y: hat.y + (sample.y - hat.y) * a,
        z: hat.z + (sample.z - hat.z) * a,
      }
      return { ...hat }
    },
  }
}

/**
 * Metric depth from the camera: real palm width (world landmarks) over
 * its image size, with a horizontal FOV model.
 */
export function depthFromHand(image: Point[], world: Vec3[], fovYDeg: number, aspect: number): number {
  if (image.length < 21 || world.length < 21) return 2.2
  const real = Math.max(worldGap(world[5], world[17]), worldGap(world[0], world[9]), 1e-4)
  const img = Math.max(imageGap(image[5], image[17]), imageGap(image[0], image[9]), 1e-4)
  const fovY = (fovYDeg * Math.PI) / 180
  const fovX = 2 * Math.atan(Math.tan(fovY / 2) * aspect)
  // img is fraction of frame width; convert to angular size.
  const ang = img * fovX
  const depth = real / Math.max(Math.tan(ang / 2) * 2, 1e-4)
  return clamp(depth, 0.35, 2.8)
}

export function palmBasis(world: Vec3[], label: string): { right: Vec3; up: Vec3; forward: Vec3 } {
  // MediaPipe: 0 wrist, 5 index MCP, 9 middle MCP, 17 pinky MCP.
  let right = norm(sub(world[5], world[17]))
  // Selfie mirror already flipped X; Left/Right labels are from the person's view after mirror.
  if (label === 'Left') right = scale(right, -1)
  const up = norm(sub(world[9], world[0]))
  let forward = norm(cross(right, up))
  // Prefer palm normal pointing roughly toward the camera (+Z in world landmarks often faces camera).
  if (forward.z < 0) forward = scale(forward, -1)
  right = norm(cross(up, forward))
  return { right, up: norm(cross(forward, right)), forward }
}

function eulerFromBasis(right: Vec3, up: Vec3, forward: Vec3): { yaw: number; pitch: number; roll: number } {
  // Camera looks down −Z; report palm pointing angles in degrees.
  const yaw = (Math.atan2(forward.x, -forward.z) * 180) / Math.PI
  const pitch = (Math.asin(clamp(forward.y, -1, 1)) * 180) / Math.PI
  const roll = (Math.atan2(right.y, up.y) * 180) / Math.PI
  return { yaw, pitch, roll }
}

export function pinchStrength(image: Point[]): number {
  if (image.length < 21) return 1
  const palm = Math.max(imageGap(image[0], image[9]), 1e-4)
  return imageGap(image[4], image[8]) / palm
}

/**
 * Lift one MediaPipe hand sample into a stable scene pose (meters).
 * FOV should match the Three.js camera.
 */
export function poseFromSample(
  sample: HandSample,
  aspect: number,
  fovYDeg: number,
  wasPinching: boolean,
): Omit<HandPose, 'position' | 'joints'> & { rawPosition: Vec3; rawJoints: Vec3[] } {
  const depthM = depthFromHand(sample.image, sample.world, fovYDeg, aspect)
  const { right, up, forward } = palmBasis(sample.world, sample.label)
  const { yaw, pitch, roll } = eulerFromBasis(right, up, forward)
  const pinch = pinchStrength(sample.image)
  const pinching = wasPinching ? pinch < PINCH_UP : pinch < PINCH_DOWN

  const mid = {
    x: (sample.image[4].x + sample.image[8].x) * 0.5,
    y: (sample.image[4].y + sample.image[8].y) * 0.5,
  }
  const fovY = (fovYDeg * Math.PI) / 180
  const halfH = Math.tan(fovY / 2) * depthM
  const halfW = halfH * aspect
  const rawPosition = v((mid.x - 0.5) * 2 * halfW, (0.45 - mid.y) * 2 * halfH, -depthM)

  const rawJoints = sample.image.map((point) =>
    v((point.x - 0.5) * 2 * halfW, (0.45 - point.y) * 2 * halfH, -depthM),
  )
  // Offset joints with relative world landmark shape for true 3D finger curl.
  if (sample.world.length >= 21) {
    const palmW = sample.world[9]
    for (let i = 0; i < 21; i += 1) {
      const rel = sub(sample.world[i], palmW)
      // World Y is up in MediaPipe-ish coords; map into scene with palm basis.
      const local = add(add(scale(right, rel.x), scale(up, -rel.y)), scale(forward, -rel.z))
      rawJoints[i] = add(rawPosition, local)
    }
  }

  return {
    label: sample.label,
    score: sample.score,
    right,
    up,
    forward,
    yaw,
    pitch,
    roll,
    depthM,
    pinch,
    pinching,
    rawPosition,
    rawJoints,
  }
}

/** Keep handToWorld available for tests that only have image landmarks. */
export function handToWorld(hand: Point[], viewAspect: number): Vec3 {
  const tip = {
    x: (hand[4].x + hand[8].x) * 0.5,
    y: (hand[4].y + hand[8].y) * 0.5,
  }
  const palm = Math.max(imageGap(hand[0], hand[9]), 1e-4)
  const depth = clamp(0.55 / palm, 0.9, 4.2)
  return v((tip.x - 0.5) * depth * viewAspect * 1.2, (0.42 - tip.y) * depth * 1.25, -depth)
}

export function isPinching(hand: Point[]): boolean {
  return hand.length >= 21 && pinchStrength(hand) < PINCH_DOWN
}
