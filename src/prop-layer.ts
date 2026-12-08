import * as THREE from 'three'
import { depthFromSpan, MAX_DEPTH, MIN_DEPTH } from './depth'
import {
  dampSpin,
  isThrow,
  nextVelocity,
  releaseVelocity,
  swipeSpin,
  trimTrail,
  type Sample,
  type Velocity,
} from './fling'
import { addLight, createHolo, createHoloLines, holoTime, setBuild, setHolo } from './holo'
import { partsOf, shapeKind, type ShapeKind } from './shapes'

const PLACE_Z = -2.15
const FOV_Y = 58
const BODY_HIT_PX = 120
const BODY_HOLD_PX = 220
const DUAL_HIT_PX = 200
export const MAX_SHAPES = 12
/** How long a thrown shape flies before it is gone. */
const FLIGHT_MS = 900
/** How long a new shape takes to build up. */
const BUILD_MS = 700
/** A model counts as pulled apart (so a fist takes out one piece) past this. */
const APART = 0.35

export type HandPointer = {
  /** Stable id for the hand, used to measure how fast it moves. */
  key?: string
  x: number
  y: number
  grabbing: boolean
  /** How big the hand looks, for pushing and pulling in depth. See palmSpan. */
  span?: number
}

export type PropFrame = {
  hands: HandPointer[]
  viewW: number
  viewH: number
  menuBlocks?: boolean
}

export type PropUpdate = {
  held: boolean
  dual: boolean
  label: string
  /** Name of a shape that was just thrown away this frame. */
  thrown?: string
  /** Name of a piece that was just pulled out of a model. */
  pulledOut?: string
  /** Depth of the held shape, for the stats line. */
  depth?: number
  /** How far apart the active model is, 0 to 1, when it has pieces. */
  apart?: number
}

/** One hologram on the table, as saved between runs. */
export type TableShape = {
  kindId: string
  /** Set when this is a piece taken out of a model: the piece's name. */
  piece?: string
  /** Pieces taken out of this model, which must not come back. */
  missing?: string[]
  pos: [number, number, number]
  quat: [number, number, number, number]
  modelPos: [number, number, number]
  modelQuat: [number, number, number, number]
  userScale: number
  depth: number
  apart: number
}

export type TableFile = { version: 1; shapes: TableShape[]; active: number }

export type PropLayer = {
  resize(width: number, height: number): void
  clear(): void
  removeActive(): string | null
  castShape(kind: ShapeKind | string): { name: string; replaced?: string }
  activeScreen(viewW: number, viewH: number): { x: number; y: number } | null
  count(): number
  update(frame: PropFrame | null): PropUpdate
  render(): void
  dispose(): void
  /** Voice and assistant actions on the active shape. Each returns its name, or null when there is none. */
  activeLabel(): string | null
  /** Distance and number of pieces of the hologram in focus, for the helmet's target lock. */
  activeInfo(): { depth: number; parts: number } | null
  pullApart(apart: boolean): string | null
  spinActive(): string | null
  stopActive(): string | null
  scaleActive(factor: number): string | null
  pushActive(delta: number): string | null
  throwActiveAway(): string | null
  /** Names of the shapes on stage, for the assistant. */
  names(): string[]
  /** Everything on the table, to save. */
  snapshot(): TableFile
  /** Put a saved table back. Unknown shapes are skipped. */
  restore(table: TableFile): number
}

type Part = {
  name: string
  group: THREE.Group
  home: THREE.Vector3
  out: THREE.Vector3
}

type Puppet = {
  /** The shape kind it was made from. */
  kindId: string
  /** For a piece taken out of a model: the piece's name. */
  piece?: string
  root: THREE.Group
  model: THREE.Group
  holos: THREE.ShaderMaterial[]
  lines: THREE.LineBasicMaterial[]
  label: string
  color: number
  baseScale: number
  userScale: number
  depth: number
  /** Radians per second around the screen's x and y axes. */
  spin: { x: number; y: number }
  /** 0 while building up, 1 when complete. */
  build: number
  parts: Part[]
  /** 0 = together, 1 = fully pulled apart. */
  apart: number
  apartTarget: number
}

type DualGrab = {
  puppet: Puppet
  startDist: number
  startAngle: number
  startScale: number
  startApart: number
  startQuat: THREE.Quaternion
  grabOffset: THREE.Vector3
}

type Flight = {
  puppet: Puppet
  velocity: THREE.Vector3
  tumble: THREE.Vector3
  age: number
}

function screenToWorld(x: number, y: number, viewW: number, viewH: number, depth: number): THREE.Vector3 {
  const aspect = viewW / Math.max(viewH, 1)
  const fovY = (FOV_Y * Math.PI) / 180
  const halfH = Math.tan(fovY / 2) * Math.abs(depth)
  const halfW = halfH * aspect
  const ndcX = (x / viewW) * 2 - 1
  const ndcY = -((y / viewH) * 2 - 1)
  return new THREE.Vector3(ndcX * halfW, ndcY * halfH, -Math.abs(depth))
}

function projectPoint(camera: THREE.Camera, point: THREE.Vector3, viewW: number, viewH: number): { x: number; y: number } {
  const projected = point.clone().project(camera)
  return {
    x: ((projected.x + 1) / 2) * viewW,
    y: ((1 - projected.y) / 2) * viewH,
  }
}

function toCanvas(x: number, y: number, viewW: number): { x: number; y: number } {
  return { x: viewW - x, y }
}

function isModel(puppet: Puppet): boolean {
  return puppet.parts.length > 1
}

/** Pixels per world unit at a depth, so screen speeds turn into world speeds. */
function pxPerUnit(viewH: number, depth: number): number {
  const halfH = Math.tan((FOV_Y * Math.PI) / 180 / 2) * Math.abs(depth)
  return viewH / 2 / Math.max(halfH, 1e-4)
}

/**
 * Workshop holograms: bright active shape, dim others, sticky grab,
 * throw, swipe-spin, push/pull in depth, and models that come apart.
 */
export function createPropLayer(canvas: HTMLCanvasElement): PropLayer {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
  renderer.setClearColor(0x000000, 0)
  // Full screen at 1:1 pixels. Going above this costs a lot on a slow PC for little gain.
  renderer.setPixelRatio(1)
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV_Y, 1, 0.05, 40)
  camera.position.set(0, 0.12, 0)

  const puppets: Puppet[] = []
  const flights: Flight[] = []
  let active: Puppet | null = null
  let held = false
  let dual: DualGrab | null = null
  const grabOffset = new THREE.Vector3()
  let grabStart = { depth: 0, span: 0 }
  let smoothSpan = 0
  let spawnSlot = 0
  let lastView = { w: 1, h: 1 }
  let look = { dual: false, grip: false }
  /** Where the held shape's hand has been, for the throw speed. */
  const heldTrail: Sample[] = []
  /** Last position and speed of each hand, for swipes. */
  const handMotion = new Map<string, { last: Sample; velocity: Velocity }>()
  let lastRender = performance.now()
  const startTime = performance.now()
  const rotDelta = new THREE.Quaternion()
  const axisX = new THREE.Vector3(1, 0, 0)
  const axisY = new THREE.Vector3(0, 1, 0)
  const axisZ = new THREE.Vector3(0, 0, 1)

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.46, 0.5, 64),
    addLight(
      new THREE.MeshBasicMaterial({
        color: 0x7ad7ff,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthTest: false,
      }),
    ),
  )
  ring.rotation.x = -Math.PI / 2
  ring.visible = false
  ring.renderOrder = 8
  scene.add(ring)

  function disposeObject(root: THREE.Object3D): void {
    root.traverse((node) => {
      const mesh = node as THREE.Mesh
      if (!mesh.isMesh && !(node as THREE.LineSegments).isLineSegments) return
      mesh.geometry?.dispose()
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
      for (const mat of mats) mat.dispose()
    })
  }

  function materialsOf(root: THREE.Object3D): { holos: THREE.ShaderMaterial[]; lines: THREE.LineBasicMaterial[] } {
    const holos: THREE.ShaderMaterial[] = []
    const lines: THREE.LineBasicMaterial[] = []
    root.traverse((node) => {
      const mat = (node as THREE.Mesh).material
      if (mat instanceof THREE.ShaderMaterial) holos.push(mat)
      else if (mat instanceof THREE.LineBasicMaterial) lines.push(mat)
    })
    return { holos, lines }
  }

  function paintPuppet(puppet: Puppet, mode: 'idle' | 'active' | 'held', fade = 1): void {
    const [opacity, glow, line] =
      mode === 'held' ? [1, 1.5, 0.7] : mode === 'active' ? [0.8, 1.15, 0.5] : [0.35, 0.5, 0.15]
    for (const mat of puppet.holos) {
      setHolo(mat, opacity * fade, glow)
      setBuild(mat, puppet.build)
    }
    for (const mat of puppet.lines) mat.opacity = line * fade * puppet.build
  }

  function refreshLook(dualMode: boolean, gripping: boolean): void {
    look = { dual: dualMode, grip: gripping }
    for (const puppet of puppets) {
      if (puppet === active) paintPuppet(puppet, gripping ? 'held' : 'active')
      else paintPuppet(puppet, 'idle')
    }
    if (!active) {
      ring.visible = false
      return
    }
    ring.visible = true
    const mat = ring.material as THREE.MeshBasicMaterial
    mat.color.setHex(dualMode ? 0xffd27a : gripping ? 0x9fffff : 0x7ad7ff)
    mat.opacity = gripping ? 0.9 : 0.55
    const size = Math.max(0.75, active.userScale) * (1 + active.apart * 0.8)
    ring.position.set(active.root.position.x, active.root.position.y - 0.42 * size, active.root.position.z)
    const pulse = 0.92 + 0.1 * Math.sin(performance.now() / 200)
    ring.scale.setScalar(pulse * size)
  }

  function setActive(next: Puppet | null): void {
    active = next
    held = false
    dual = null
  }

  function placeParts(puppet: Puppet): void {
    if (!isModel(puppet)) return
    for (const part of puppet.parts) {
      part.group.position.copy(part.home).addScaledVector(part.out, puppet.apart)
    }
  }

  function buildModel(kind: ShapeKind): { model: THREE.Group; parts: Part[] } {
    const model = new THREE.Group()
    const parts: Part[] = []
    for (const spec of partsOf(kind)) {
      const geometry = spec.make()
      const group = new THREE.Group()
      group.add(
        new THREE.Mesh(geometry, createHolo(geometry, kind.color)),
        new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 20), createHoloLines(kind.color)),
      )
      group.position.set(...spec.at)
      if (spec.rot) group.rotation.set(...spec.rot)
      model.add(group)
      parts.push({ name: spec.name, group, home: group.position.clone(), out: new THREE.Vector3(...spec.out) })
    }
    return { model, parts }
  }

  function clear(): void {
    for (const puppet of puppets) {
      scene.remove(puppet.root)
      disposeObject(puppet.root)
    }
    puppets.length = 0
    for (const flight of flights) {
      scene.remove(flight.puppet.root)
      disposeObject(flight.puppet.root)
    }
    flights.length = 0
    setActive(null)
    spawnSlot = 0
    refreshLook(false, false)
  }

  function removePuppet(puppet: Puppet): void {
    const index = puppets.indexOf(puppet)
    if (index >= 0) puppets.splice(index, 1)
    scene.remove(puppet.root)
    disposeObject(puppet.root)
    if (active === puppet) setActive(puppets[puppets.length - 1] ?? null)
    refreshLook(false, false)
  }

  function nextSpawnPose(): { x: number; y: number; depth: number } {
    const slot = spawnSlot % 6
    spawnSlot += 1
    // Middle first: the right side of the view sits under the shape menu.
    const col = [1, 0, 2][slot % 3]
    const row = Math.floor(slot / 3)
    return {
      x: (col - 1) * 1.05,
      y: 0.25 - row * 0.7,
      depth: Math.abs(PLACE_Z) + row * 0.22 + (col % 2) * 0.08,
    }
  }

  function makePuppet(
    fields: Pick<Puppet, 'kindId' | 'root' | 'model' | 'label' | 'color' | 'depth' | 'parts'> & Partial<Puppet>,
  ): Puppet {
    const { holos, lines } = materialsOf(fields.model)
    return {
      holos,
      lines,
      baseScale: 1,
      userScale: 1,
      spin: { x: 0, y: 0 },
      build: 0,
      apart: 0,
      apartTarget: 0,
      ...fields,
    }
  }

  function castShape(kindOrId: ShapeKind | string): { name: string; replaced?: string } {
    const kind = typeof kindOrId === 'string' ? shapeKind(kindOrId) : kindOrId
    if (!kind) throw new Error(`Unknown shape ${String(kindOrId)}`)

    let replaced: string | undefined
    if (puppets.length >= MAX_SHAPES) {
      const oldest = puppets[0]
      replaced = oldest.label
      removePuppet(oldest)
    }

    const built = buildModel(kind)
    const root = new THREE.Group()
    root.add(built.model)
    const pose = nextSpawnPose()
    root.position.set(pose.x, pose.y, -pose.depth)
    scene.add(root)

    const puppet = makePuppet({
      kindId: kind.id,
      root,
      model: built.model,
      label: kind.name,
      color: kind.color,
      depth: pose.depth,
      parts: built.parts,
    })
    puppets.push(puppet)
    setActive(puppet)
    refreshLook(false, false)
    return replaced ? { name: kind.name, replaced } : { name: kind.name }
  }

  /** Lift one piece out of a model as a shape of its own, keeping where it is in the room. */
  function pullOut(parent: Puppet, part: Part): Puppet {
    parent.parts.splice(parent.parts.indexOf(part), 1)
    const root = new THREE.Group()
    root.position.copy(part.group.getWorldPosition(new THREE.Vector3()))
    scene.add(root)
    root.attach(part.group)
    const puppet = makePuppet({
      root,
      model: part.group,
      kindId: parent.kindId,
      piece: part.name,
      label: `${parent.label} ${part.name}`,
      color: parent.color,
      depth: Math.max(MIN_DEPTH, -root.position.z),
      parts: [{ name: part.name, group: part.group, home: part.group.position.clone(), out: new THREE.Vector3() }],
      userScale: parent.userScale,
      build: 1,
    })
    puppets.push(puppet)
    // The parent lost these materials.
    const left = materialsOf(parent.model)
    parent.holos = left.holos
    parent.lines = left.lines
    return puppet
  }

  /** Screen points a hand can catch a shape by: its middle, and each piece when pulled apart. */
  function grabPoints(puppet: Puppet, viewW: number, viewH: number): Array<{ x: number; y: number; part: Part | null }> {
    const points = [{ ...projectPoint(camera, puppet.root.getWorldPosition(new THREE.Vector3()), viewW, viewH), part: null as Part | null }]
    if (isModel(puppet) && puppet.apart > APART) {
      for (const part of puppet.parts) {
        if (part.out.lengthSq() === 0) continue
        points.push({ ...projectPoint(camera, part.group.getWorldPosition(new THREE.Vector3()), viewW, viewH), part })
      }
    }
    return points
  }

  function nearestPuppet(
    canvasX: number,
    canvasY: number,
    viewW: number,
    viewH: number,
    maxDist: number,
    prefer?: Puppet | null,
  ): { puppet: Puppet; part: Part | null } | null {
    // Sticky: once held, keep the same shape inside a wider radius.
    if (prefer && (held || dual)) {
      const screen = projectPoint(camera, prefer.root.getWorldPosition(new THREE.Vector3()), viewW, viewH)
      if (Math.hypot(canvasX - screen.x, canvasY - screen.y) < BODY_HOLD_PX) return { puppet: prefer, part: null }
    }
    let best: { puppet: Puppet; part: Part | null } | null = null
    let bestDist = maxDist
    for (const puppet of puppets) {
      for (const point of grabPoints(puppet, viewW, viewH)) {
        const dist = Math.hypot(canvasX - point.x, canvasY - point.y)
        // Prefer the currently active shape slightly when distances are close.
        const score = dist + (puppet === active ? -18 : 0)
        if (score < bestDist) {
          bestDist = score
          best = { puppet, part: point.part }
        }
      }
    }
    return best
  }

  /** Send the active shape flying off with a screen velocity. */
  function throwActive(velocity: Velocity, viewH: number): string | null {
    const puppet = active
    if (!puppet) return null
    const index = puppets.indexOf(puppet)
    if (index >= 0) puppets.splice(index, 1)
    setActive(puppets[puppets.length - 1] ?? null)
    const scale = pxPerUnit(viewH, puppet.depth)
    const speed = Math.hypot(velocity.x, velocity.y)
    // Screen y points down, world y points up. A throw also carries the shape away into the room.
    const flyVelocity = new THREE.Vector3(velocity.x / scale, -velocity.y / scale, (-speed / scale) * 0.35)
    const tumble = new THREE.Vector3(velocity.y / 180, velocity.x / 180, (Math.random() - 0.5) * 4)
    flights.push({ puppet, velocity: flyVelocity, tumble, age: 0 })
    refreshLook(false, false)
    return puppet.label
  }

  /** Thrown shapes fly, tumble, shrink and fade, then are removed. */
  function stepFlights(dtMs: number): void {
    const dt = dtMs / 1000
    for (let i = flights.length - 1; i >= 0; i -= 1) {
      const flight = flights[i]
      flight.age += dtMs
      const root = flight.puppet.root
      root.position.addScaledVector(flight.velocity, dt)
      root.rotation.x += flight.tumble.x * dt
      root.rotation.y += flight.tumble.y * dt
      root.rotation.z += flight.tumble.z * dt
      const life = Math.max(0, 1 - flight.age / FLIGHT_MS)
      root.scale.setScalar(0.35 + 0.65 * life)
      paintPuppet(flight.puppet, 'held', life)
      if (flight.age >= FLIGHT_MS) {
        scene.remove(root)
        disposeObject(root)
        flights.splice(i, 1)
      }
    }
  }

  /** Spins, build-ups and pulling apart all move a little each frame. */
  function stepPuppets(dtMs: number): void {
    const dt = dtMs / 1000
    for (const puppet of puppets) {
      if (puppet.build < 1) puppet.build = Math.min(1, puppet.build + dtMs / BUILD_MS)
      if (puppet.apart !== puppet.apartTarget && !(dual && dual.puppet === puppet)) {
        const step = (puppet.apartTarget - puppet.apart) * Math.min(1, dt * 5)
        puppet.apart = Math.abs(step) < 0.002 ? puppet.apartTarget : puppet.apart + step
        placeParts(puppet)
      }
      if (!puppet.spin.x && !puppet.spin.y) continue
      rotDelta.setFromAxisAngle(axisY, puppet.spin.y * dt)
      puppet.root.quaternion.premultiply(rotDelta)
      rotDelta.setFromAxisAngle(axisX, puppet.spin.x * dt)
      puppet.root.quaternion.premultiply(rotDelta)
      puppet.root.quaternion.normalize()
      puppet.spin = dampSpin(puppet.spin, dt)
    }
  }

  /** Open hands that sweep fast across a shape set it spinning. */
  function swipeShapes(frame: PropFrame, now: number, heldPuppet: Puppet | null): void {
    const live = new Set<string>()
    for (const hand of frame.hands) {
      if (!hand.key) continue
      live.add(hand.key)
      const at = toCanvas(hand.x, hand.y, frame.viewW)
      const sample = { x: at.x, y: at.y, t: now }
      const motion = handMotion.get(hand.key)
      const velocity = motion ? nextVelocity(motion.velocity, motion.last, sample) : { x: 0, y: 0 }
      handMotion.set(hand.key, { last: sample, velocity })
      if (hand.grabbing || frame.menuBlocks) continue
      const target = nearestPuppet(at.x, at.y, frame.viewW, frame.viewH, BODY_HIT_PX, null)?.puppet
      if (!target || target === heldPuppet || (dual && dual.puppet === target)) continue
      const radiusPx = 0.36 * target.userScale * pxPerUnit(frame.viewH, target.depth)
      target.spin = swipeSpin(target.spin, velocity, radiusPx)
    }
    for (const key of [...handMotion.keys()]) {
      if (!live.has(key)) handMotion.delete(key)
    }
  }

  /** Move the active shape nearer or further while keeping it on the same spot on screen. */
  function setDepth(puppet: Puppet, depth: number): void {
    const next = Math.max(MIN_DEPTH, Math.min(MAX_DEPTH, depth))
    const ratio = next / puppet.depth
    puppet.root.position.x *= ratio
    puppet.root.position.y *= ratio
    puppet.root.position.z = -next
    puppet.depth = next
  }

  function snapshot(): TableFile {
    const v3 = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z]
    const q4 = (q: THREE.Quaternion): [number, number, number, number] => [q.x, q.y, q.z, q.w]
    const shapes = puppets.map((puppet): TableShape => {
      const kind = shapeKind(puppet.kindId)
      const present = new Set(puppet.parts.map((part) => part.name))
      const missing = puppet.piece || !kind ? [] : partsOf(kind).map((spec) => spec.name).filter((name) => !present.has(name))
      return {
        kindId: puppet.kindId,
        ...(puppet.piece ? { piece: puppet.piece } : {}),
        ...(missing.length ? { missing } : {}),
        pos: v3(puppet.root.position),
        quat: q4(puppet.root.quaternion),
        modelPos: v3(puppet.model.position),
        modelQuat: q4(puppet.model.quaternion),
        userScale: puppet.userScale,
        depth: puppet.depth,
        apart: puppet.apartTarget,
      }
    })
    return { version: 1, shapes, active: active ? puppets.indexOf(active) : -1 }
  }

  function restore(table: TableFile): number {
    clear()
    for (const saved of table.shapes ?? []) {
      const kind = shapeKind(saved.kindId)
      if (!kind) continue
      const built = buildModel(kind)
      const root = new THREE.Group()
      let model = built.model
      let parts = built.parts
      let label = kind.name
      if (saved.piece) {
        // A piece on its own: keep that piece and drop the rest of the model.
        const part = built.parts.find((item) => item.name === saved.piece)
        if (!part) continue
        built.model.remove(part.group)
        disposeObject(built.model)
        model = part.group
        parts = [{ name: part.name, group: part.group, home: new THREE.Vector3(), out: new THREE.Vector3() }]
        label = `${kind.name} ${part.name}`
      } else if (saved.missing?.length) {
        const gone = new Set(saved.missing)
        for (const part of built.parts.filter((item) => gone.has(item.name))) {
          built.model.remove(part.group)
          disposeObject(part.group)
        }
        parts = built.parts.filter((item) => !gone.has(item.name))
      }
      root.add(model)
      root.position.set(...saved.pos)
      root.quaternion.set(...saved.quat)
      model.position.set(...saved.modelPos)
      model.quaternion.set(...saved.modelQuat)
      model.scale.setScalar(saved.userScale)
      scene.add(root)
      const puppet = makePuppet({
        kindId: kind.id,
        piece: saved.piece,
        root,
        model,
        label,
        color: kind.color,
        depth: saved.depth,
        parts,
        userScale: saved.userScale,
        apart: saved.apart,
        apartTarget: saved.apart,
      })
      if (parts.length === 1 && saved.piece) parts[0].home.copy(model.position)
      placeParts(puppet)
      puppets.push(puppet)
    }
    spawnSlot = puppets.length
    setActive(puppets[table.active] ?? puppets[puppets.length - 1] ?? null)
    refreshLook(false, false)
    return puppets.length
  }

  return {
    resize(width: number, height: number): void {
      if (width < 1 || height < 1) return
      lastView = { w: width, h: height }
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    },

    clear,

    removeActive(): string | null {
      if (!active) return null
      const name = active.label
      removePuppet(active)
      return name
    },

    castShape,

    count(): number {
      return puppets.length
    },

    snapshot,
    restore,

    names(): string[] {
      return puppets.map((puppet) => puppet.label)
    },

    activeLabel(): string | null {
      return active?.label ?? null
    },

    activeInfo(): { depth: number; parts: number } | null {
      return active ? { depth: active.depth, parts: active.parts.length } : null
    },

    activeScreen(viewW: number, viewH: number): { x: number; y: number } | null {
      if (!active) return null
      const canvasPt = projectPoint(camera, active.root.getWorldPosition(new THREE.Vector3()), viewW, viewH)
      return { x: viewW - canvasPt.x, y: canvasPt.y }
    },

    pullApart(apart: boolean): string | null {
      if (!active || !isModel(active)) return null
      active.apartTarget = apart ? 1 : 0
      return active.label
    },

    spinActive(): string | null {
      if (!active) return null
      active.spin = { x: 0.4, y: 3.5 }
      return active.label
    },

    stopActive(): string | null {
      if (!active) return null
      active.spin = { x: 0, y: 0 }
      return active.label
    },

    scaleActive(factor: number): string | null {
      if (!active) return null
      active.userScale = Math.min(3.4, Math.max(0.28, active.userScale * factor))
      active.model.scale.setScalar(active.baseScale * active.userScale)
      return active.label
    },

    pushActive(delta: number): string | null {
      if (!active) return null
      setDepth(active, active.depth + delta)
      return active.label
    },

    throwActiveAway(): string | null {
      const side = Math.random() < 0.5 ? -1 : 1
      return throwActive({ x: side * 1900, y: -500 }, lastView.h)
    },

    update(frame: PropFrame | null): PropUpdate {
      const label = active?.label ?? ''
      const now = performance.now()
      if (!frame) {
        heldTrail.length = 0
        held = false
        dual = null
        refreshLook(false, false)
        return { held: false, dual: false, label }
      }
      lastView = { w: frame.viewW, h: frame.viewH }

      swipeShapes(frame, now, held ? active : null)

      const grabbing = frame.hands.filter((hand) => hand.grabbing)
      const grabs = grabbing.map((hand) => toCanvas(hand.x, hand.y, frame.viewW))

      if (grabs.length >= 2) {
        held = false
        heldTrail.length = 0
        const a = grabs[0]
        const b = grabs[1]
        const midX = (a.x + b.x) * 0.5
        const midY = (a.y + b.y) * 0.5
        const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 8)
        const angle = Math.atan2(b.y - a.y, b.x - a.x)

        if (!dual) {
          const target =
            nearestPuppet(midX, midY, frame.viewW, frame.viewH, DUAL_HIT_PX, active)?.puppet ||
            nearestPuppet(a.x, a.y, frame.viewW, frame.viewH, DUAL_HIT_PX, active)?.puppet ||
            active
          if (target) {
            setActive(target)
            target.spin = { x: 0, y: 0 }
            const at = screenToWorld(midX, midY, frame.viewW, frame.viewH, target.depth)
            dual = {
              puppet: target,
              startDist: dist,
              startAngle: angle,
              startScale: target.userScale,
              startApart: target.apart,
              startQuat: target.root.quaternion.clone(),
              grabOffset: target.root.position.clone().sub(at),
            }
          }
        }

        if (dual) {
          const puppet = dual.puppet
          const factor = Math.min(3.4, Math.max(0.28, dist / dual.startDist))
          if (isModel(puppet)) {
            // Models come apart when the fists spread, and go back together when they close.
            puppet.apart = Math.max(0, Math.min(1, dual.startApart + (factor - 1) * 0.9))
            puppet.apartTarget = puppet.apart
            placeParts(puppet)
          } else {
            puppet.userScale = Math.min(3.4, Math.max(0.28, dual.startScale * factor))
            puppet.model.scale.setScalar(puppet.baseScale * puppet.userScale)
          }

          const delta = angle - dual.startAngle
          rotDelta.setFromAxisAngle(axisY, -delta)
          puppet.root.quaternion.copy(dual.startQuat).premultiply(rotDelta)
          rotDelta.setFromAxisAngle(axisZ, delta * 0.35)
          puppet.root.quaternion.premultiply(rotDelta)
          puppet.root.quaternion.normalize()

          const at = screenToWorld(midX, midY, frame.viewW, frame.viewH, puppet.depth)
          puppet.root.position.copy(at.add(dual.grabOffset.clone()))
          puppet.root.position.z = -puppet.depth
          active = puppet
        }

        refreshLook(Boolean(dual), Boolean(dual))
        return {
          held: Boolean(dual),
          dual: Boolean(dual),
          label: active?.label ?? label,
          apart: active && isModel(active) ? active.apart : undefined,
        }
      }

      dual = null

      const primary = grabs[0]
      const primaryHand = grabbing[0]
      if (!primary || frame.menuBlocks) {
        // The fist opened. A fast release throws the shape away.
        let thrown: string | null = null
        if (held && active && !frame.menuBlocks) {
          const velocity = releaseVelocity(heldTrail)
          if (isThrow(velocity)) thrown = throwActive(velocity, frame.viewH)
        }
        heldTrail.length = 0
        held = false
        refreshLook(false, false)
        return thrown
          ? { held: false, dual: false, label: active?.label ?? '', thrown }
          : { held: false, dual: false, label }
      }

      let pulledOut: string | undefined
      if (!held) {
        const hit = nearestPuppet(primary.x, primary.y, frame.viewW, frame.viewH, BODY_HIT_PX, active)
        if (hit) {
          // In a pulled-apart model, a fist on a piece takes that piece out.
          const target = hit.part && isModel(hit.puppet) ? pullOut(hit.puppet, hit.part) : hit.puppet
          if (target !== hit.puppet) pulledOut = target.label
          setActive(target)
          target.spin = { x: 0, y: 0 }
          held = true
          heldTrail.length = 0
          const at = screenToWorld(primary.x, primary.y, frame.viewW, frame.viewH, target.depth)
          grabOffset.copy(target.root.position).sub(at)
          smoothSpan = primaryHand.span ?? 0
          grabStart = { depth: target.depth, span: smoothSpan }
        }
      }

      if (held && active) {
        // Push the fist toward the camera to bring the shape closer, pull back to send it away.
        if (primaryHand.span) {
          smoothSpan = smoothSpan ? smoothSpan + (primaryHand.span - smoothSpan) * 0.25 : primaryHand.span
          active.depth = depthFromSpan(grabStart.depth, grabStart.span, smoothSpan)
        }
        const at = screenToWorld(primary.x, primary.y, frame.viewW, frame.viewH, active.depth)
        active.root.position.copy(at.add(grabOffset))
        active.root.position.z = -active.depth
        heldTrail.push({ x: primary.x, y: primary.y, t: now })
        trimTrail(heldTrail, now)
      } else {
        held = false
      }

      refreshLook(false, held)
      return {
        held,
        dual: false,
        label: active?.label ?? label,
        pulledOut,
        depth: held && active ? active.depth : undefined,
      }
    },

    render(): void {
      const now = performance.now()
      const dtMs = Math.min(now - lastRender, 100)
      lastRender = now
      holoTime.value = (now - startTime) / 1000
      stepPuppets(dtMs)
      stepFlights(dtMs)
      refreshLook(look.dual, look.grip)
      renderer.render(scene, camera)
    },

    dispose(): void {
      clear()
      renderer.dispose()
    },
  }
}
