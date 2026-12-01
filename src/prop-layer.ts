import * as THREE from 'three'
import { shapeKind, type ShapeKind } from './shapes'

const PLACE_Z = -2.15
const FOV_Y = 58
const BODY_HIT_PX = 120
const BODY_HOLD_PX = 220
const DUAL_HIT_PX = 200
const MAX_SHAPES = 6

export type HandPointer = {
  x: number
  y: number
  grabbing: boolean
}

export type PropFrame = {
  hands: HandPointer[]
  viewW: number
  viewH: number
  menuBlocks?: boolean
}

export type PropLayer = {
  resize(width: number, height: number): void
  clear(): void
  removeActive(): string | null
  castShape(kind: ShapeKind | string): { name: string; replaced?: string }
  activeScreen(viewW: number, viewH: number): { x: number; y: number } | null
  count(): number
  update(frame: PropFrame | null): { held: boolean; dual: boolean; label: string }
  render(): void
  dispose(): void
}

type Puppet = {
  root: THREE.Group
  model: THREE.Object3D
  body: THREE.Mesh
  edges: THREE.LineSegments
  label: string
  color: number
  baseScale: number
  userScale: number
  depth: number
}

type DualGrab = {
  puppet: Puppet
  startDist: number
  startAngle: number
  startScale: number
  startQuat: THREE.Quaternion
  grabOffset: THREE.Vector3
}

function holoMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.15,
    metalness: 0.05,
    roughness: 0.28,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  })
}

function lineMaterial(color: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 })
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

/**
 * Workshop holograms: bright active shape, dim others, capped cast count, sticky grab.
 */
export function createPropLayer(canvas: HTMLCanvasElement): PropLayer {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setClearColor(0x000000, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV_Y, 1, 0.05, 40)
  camera.position.set(0, 0.12, 0)

  scene.add(new THREE.AmbientLight(0x66aacc, 0.35))
  const key = new THREE.DirectionalLight(0xffffff, 0.55)
  key.position.set(1.5, 2.5, 1)
  scene.add(key)
  scene.add(new THREE.PointLight(0x44ccff, 1.4, 12).translateY(1.1))

  const puppets: Puppet[] = []
  let active: Puppet | null = null
  let held = false
  let dual: DualGrab | null = null
  let grabOffset = new THREE.Vector3()
  let spawnSlot = 0
  const rotDelta = new THREE.Quaternion()
  const axisY = new THREE.Vector3(0, 1, 0)
  const axisZ = new THREE.Vector3(0, 0, 1)

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.38, 0.5, 64),
    new THREE.MeshBasicMaterial({
      color: 0x7ad7ff,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthTest: false,
    }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.visible = false
  ring.renderOrder = 8
  scene.add(ring)

  function disposeObject(root: THREE.Object3D): void {
    root.traverse((node) => {
      const mesh = node as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.geometry?.dispose()
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
      for (const mat of mats) mat.dispose()
    })
  }

  function paintPuppet(puppet: Puppet, mode: 'idle' | 'active' | 'held'): void {
    const body = puppet.body.material as THREE.MeshStandardMaterial
    const edge = puppet.edges.material as THREE.LineBasicMaterial
    if (mode === 'held') {
      body.opacity = 0.58
      body.emissiveIntensity = 1.65
      edge.opacity = 0.55
    } else if (mode === 'active') {
      body.opacity = 0.46
      body.emissiveIntensity = 1.25
      edge.opacity = 0.4
    } else {
      body.opacity = 0.18
      body.emissiveIntensity = 0.35
      edge.opacity = 0.12
    }
    body.needsUpdate = true
    edge.needsUpdate = true
  }

  function refreshLook(dualMode: boolean, gripping: boolean): void {
    for (const puppet of puppets) {
      if (puppet === active) paintPuppet(puppet, gripping ? 'held' : 'active')
      else paintPuppet(puppet, 'idle')
    }
    if (!active) {
      ring.visible = false
      return
    }
    ring.visible = true
    ;(ring.material as THREE.MeshBasicMaterial).color.setHex(dualMode ? 0xffd27a : gripping ? 0x9fffff : 0x7ad7ff)
    ;(ring.material as THREE.MeshBasicMaterial).opacity = gripping ? 0.9 : 0.55
    ring.position.set(active.root.position.x, active.root.position.y - 0.42, active.root.position.z)
    const pulse = 0.92 + 0.1 * Math.sin(performance.now() / 200)
    ring.scale.setScalar(pulse * Math.max(0.75, active.userScale))
  }

  function setActive(next: Puppet | null): void {
    active = next
    held = false
    dual = null
  }

  function makeShape(kind: ShapeKind): { group: THREE.Group; body: THREE.Mesh; edges: THREE.LineSegments } {
    const geometry = kind.make()
    const group = new THREE.Group()
    const body = new THREE.Mesh(geometry, holoMaterial(kind.color))
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), lineMaterial(kind.color))
    group.add(body, edges)
    return { group, body, edges }
  }

  function clear(): void {
    for (const puppet of puppets) {
      scene.remove(puppet.root)
      disposeObject(puppet.root)
    }
    puppets.length = 0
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
    const col = slot % 3
    const row = Math.floor(slot / 3)
    return {
      x: (col - 1) * 1.05,
      y: 0.25 - row * 0.7,
      depth: Math.abs(PLACE_Z) + row * 0.22 + (col % 2) * 0.08,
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

    const built = makeShape(kind)
    const root = new THREE.Group()
    root.add(built.group)
    const pose = nextSpawnPose()
    root.position.set(pose.x, pose.y, -pose.depth)
    scene.add(root)

    const puppet: Puppet = {
      root,
      model: built.group,
      body: built.body,
      edges: built.edges,
      label: kind.name,
      color: kind.color,
      baseScale: 1,
      userScale: 1,
      depth: pose.depth,
    }
    puppets.push(puppet)
    setActive(puppet)
    refreshLook(false, false)
    return replaced ? { name: kind.name, replaced } : { name: kind.name }
  }

  function nearestPuppet(
    canvasX: number,
    canvasY: number,
    viewW: number,
    viewH: number,
    maxDist: number,
    prefer?: Puppet | null,
  ): Puppet | null {
    // Sticky: once held, keep the same shape inside a wider radius.
    if (prefer && (held || dual)) {
      const screen = projectPoint(camera, prefer.root.getWorldPosition(new THREE.Vector3()), viewW, viewH)
      if (Math.hypot(canvasX - screen.x, canvasY - screen.y) < BODY_HOLD_PX) return prefer
    }
    let best: Puppet | null = null
    let bestDist = maxDist
    for (const puppet of puppets) {
      const screen = projectPoint(camera, puppet.root.getWorldPosition(new THREE.Vector3()), viewW, viewH)
      const dist = Math.hypot(canvasX - screen.x, canvasY - screen.y)
      // Prefer the currently active shape slightly when distances are close.
      const bias = puppet === active ? -18 : 0
      const score = dist + bias
      if (score < bestDist) {
        bestDist = score
        best = puppet
      }
    }
    return best
  }

  castShape('icosahedron')

  return {
    resize(width: number, height: number): void {
      if (width < 1 || height < 1) return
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

    activeScreen(viewW: number, viewH: number): { x: number; y: number } | null {
      if (!active) return null
      const canvasPt = projectPoint(camera, active.root.getWorldPosition(new THREE.Vector3()), viewW, viewH)
      return { x: viewW - canvasPt.x, y: canvasPt.y }
    },

    update(frame: PropFrame | null): { held: boolean; dual: boolean; label: string } {
      const label = active?.label ?? ''
      if (!frame) {
        held = false
        dual = null
        refreshLook(false, false)
        return { held: false, dual: false, label }
      }

      const grabs = frame.hands
        .filter((hand) => hand.grabbing)
        .map((hand) => toCanvas(hand.x, hand.y, frame.viewW))

      if (grabs.length >= 2) {
        held = false
        const a = grabs[0]
        const b = grabs[1]
        const midX = (a.x + b.x) * 0.5
        const midY = (a.y + b.y) * 0.5
        const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 8)
        const angle = Math.atan2(b.y - a.y, b.x - a.x)

        if (!dual) {
          const target =
            nearestPuppet(midX, midY, frame.viewW, frame.viewH, DUAL_HIT_PX, active) ||
            nearestPuppet(a.x, a.y, frame.viewW, frame.viewH, DUAL_HIT_PX, active) ||
            active
          if (target) {
            setActive(target)
            const at = screenToWorld(midX, midY, frame.viewW, frame.viewH, target.depth)
            dual = {
              puppet: target,
              startDist: dist,
              startAngle: angle,
              startScale: target.userScale,
              startQuat: target.root.quaternion.clone(),
              grabOffset: target.root.position.clone().sub(at),
            }
          }
        }

        if (dual) {
          const puppet = dual.puppet
          const factor = Math.min(3.4, Math.max(0.28, dist / dual.startDist))
          puppet.userScale = Math.min(3.4, Math.max(0.28, dual.startScale * factor))
          puppet.model.scale.setScalar(puppet.baseScale * puppet.userScale)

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
        return { held: Boolean(dual), dual: Boolean(dual), label: active?.label ?? label }
      }

      dual = null

      const primary = grabs[0]
      if (!primary || frame.menuBlocks) {
        held = false
        refreshLook(false, false)
        return { held: false, dual: false, label }
      }

      const pickRadius = held ? BODY_HOLD_PX : BODY_HIT_PX
      const hit = nearestPuppet(primary.x, primary.y, frame.viewW, frame.viewH, pickRadius, active)
      if (!held) {
        if (hit) {
          setActive(hit)
          held = true
          const at = screenToWorld(primary.x, primary.y, frame.viewW, frame.viewH, hit.depth)
          grabOffset.copy(hit.root.position).sub(at)
        }
      }

      if (held && active) {
        const at = screenToWorld(primary.x, primary.y, frame.viewW, frame.viewH, active.depth)
        active.root.position.copy(at.add(grabOffset))
        active.root.position.z = -active.depth
      } else {
        held = false
      }

      refreshLook(false, held)
      return { held, dual: false, label: active?.label ?? label }
    },

    render(): void {
      renderer.render(scene, camera)
    },

    dispose(): void {
      clear()
      renderer.dispose()
    },
  }
}
