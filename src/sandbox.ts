import * as THREE from 'three'
import { FINGER_TIPS } from './fingers'
import {
  createVecFilter,
  handToWorld,
  isPinching,
  poseFromSample,
  type HandPose,
  type HandSample,
  type Vec3,
} from './hand-space'
import { clamp } from './hub-math'

export { handToWorld, isPinching }

const FOV_Y = 58
const GRAB_RADIUS = 0.55

type Shape = {
  mesh: THREE.Group
  body: THREE.Mesh
  heldBy: number | null
  home: THREE.Vector3
}

type HandTrack = {
  id: number
  label: string
  pinch: boolean
  pos: THREE.Vector3
  lastPos: THREE.Vector3
  quat: THREE.Quaternion
  lastQuat: THREE.Quaternion
  filter: ReturnType<typeof createVecFilter>
  pose: HandPose | null
}

function toThree(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.y, v.z)
}

function holoMaterial(color: number, opacity = 0.28): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.65,
    metalness: 0.1,
    roughness: 0.35,
    transparent: true,
    opacity,
    depthWrite: false,
  })
}

function lineMaterial(color: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 })
}

/**
 * Iron Man–style projection room with metric depth + palm direction from MediaPipe world landmarks.
 */
export function createSandbox(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setClearColor(0x000000, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2(0x02060c, 0.045)
  const camera = new THREE.PerspectiveCamera(FOV_Y, 1, 0.05, 40)
  camera.position.set(0, 0.15, 0)

  scene.add(new THREE.AmbientLight(0x88ccee, 0.55))
  const key = new THREE.DirectionalLight(0xffffff, 0.7)
  key.position.set(1.5, 2.5, 1)
  scene.add(key)
  scene.add(new THREE.PointLight(0x33aaff, 1.1, 10).translateY(1.2))

  const grid = new THREE.GridHelper(8, 24, 0x1a6a88, 0x0a3040)
  grid.position.y = -1.15
  scene.add(grid)
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(3.6, 64),
    new THREE.MeshBasicMaterial({ color: 0x041820, transparent: true, opacity: 0.55 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -1.149
  scene.add(floor)
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(2.4, 2.48, 64),
    new THREE.MeshBasicMaterial({ color: 0x3ecbff, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = -1.14
  scene.add(ring)

  // Room depth rulers (meters from camera).
  for (const z of [-1, -1.5, -2, -2.5]) {
    const mark = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.1, 32),
      new THREE.MeshBasicMaterial({ color: 0x1e88a8, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
    )
    mark.position.set(0, -1.05, z)
    mark.rotation.x = -Math.PI / 2
    scene.add(mark)
  }

  const shapes: Shape[] = []
  const handGroups = new Map<number, THREE.Group>()
  const tracks = new Map<number, HandTrack>()
  let nextId = 1
  let aspect = 1
  let dualScale: { shape: Shape; startDist: number; startScale: number } | null = null
  let readout: HandPose[] = []
  /** During mapping, hide holograms so only camera + pinpoints show. */
  let mappingMode = true
  const roomBits = [grid, floor, ring]

  function addHolo(geometry: THREE.BufferGeometry, color: number, x: number, y: number, z: number, scale = 1): void {
    const group = new THREE.Group()
    const body = new THREE.Mesh(geometry, holoMaterial(color))
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), lineMaterial(color))
    group.add(body, edges)
    group.position.set(x, y, z)
    group.scale.setScalar(scale)
    scene.add(group)
    shapes.push({ mesh: group, body, heldBy: null, home: group.position.clone() })
  }

  addHolo(new THREE.IcosahedronGeometry(0.38, 1), 0x4fc3f7, 0, 0.35, -2.3, 1)
  addHolo(new THREE.BoxGeometry(0.5, 0.5, 0.5), 0x80deea, -1.05, 0.15, -2.5)
  addHolo(new THREE.OctahedronGeometry(0.34), 0xffab40, 1.0, 0.25, -2.4)
  addHolo(new THREE.TorusKnotGeometry(0.22, 0.07, 100, 16), 0xce93d8, -0.45, -0.25, -2.0)
  addHolo(new THREE.TetrahedronGeometry(0.4), 0x69f0ae, 0.7, -0.35, -2.7)
  addHolo(new THREE.DodecahedronGeometry(0.32), 0x82b1ff, -0.15, 0.85, -2.8)
  addHolo(new THREE.SphereGeometry(0.26, 24, 16), 0xff8a80, 0.35, 0.05, -1.85)

  /** Only pinpoint trackers: fingertips + palm. No RGB axes, no bone wires. */
  function makeHandVisual(): THREE.Group {
    const group = new THREE.Group()
    const pins: THREE.Mesh[] = []
    const pinIndexes = [...FINGER_TIPS, 9]
    for (const index of pinIndexes) {
      const tip = FINGER_TIPS.includes(index)
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(tip ? 0.014 : 0.02, 12, 12),
        new THREE.MeshBasicMaterial({ color: tip ? 0xffe082 : 0x80d8ff }),
      )
      group.add(ball)
      pins.push(ball)
    }
    group.userData.pins = pins
    group.userData.pinIndexes = pinIndexes
    return group
  }

  function basisQuat(pose: HandPose): THREE.Quaternion {
    const m = new THREE.Matrix4().makeBasis(toThree(pose.right), toThree(pose.up), toThree(pose.forward))
    return new THREE.Quaternion().setFromRotationMatrix(m)
  }

  function nearestFree(at: THREE.Vector3, handId: number): Shape | null {
    let best: Shape | null = null
    let bestDist = GRAB_RADIUS
    for (const shape of shapes) {
      if (shape.heldBy != null && shape.heldBy !== handId) continue
      const d = shape.mesh.position.distanceTo(at)
      if (d < bestDist) {
        bestDist = d
        best = shape
      }
    }
    return best
  }

  return {
    resize(width: number, height: number): void {
      if (width < 1 || height < 1) return
      aspect = width / height
      camera.aspect = aspect
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    },

    setMappingMode(on: boolean): void {
      mappingMode = on
      for (const bit of roomBits) bit.visible = !on
      for (const shape of shapes) shape.mesh.visible = !on
      if (on) {
        for (const visual of handGroups.values()) visual.visible = false
      }
    },

    /** Latest stabilized poses for the on-screen readout. */
    readout(): HandPose[] {
      return readout
    },

    update(samples: HandSample[], now: number): void {
      const usable = samples.filter((hand) => hand.image.length >= 21)
      const provisional = usable.map((sample) => {
        const was =
          [...tracks.values()].find((track) => track.label && track.label === sample.label)?.pinch ?? false
        return poseFromSample(sample, aspect, FOV_Y, was)
      })
      const assignPairs: { hand: number; track: number; far: number }[] = []
      provisional.forEach((pose, h) => {
        for (const [id, track] of tracks) {
          const labelBoost = track.label && usable[h].label && track.label === usable[h].label ? 0 : 0.15
          const far = track.pos.distanceTo(toThree(pose.rawPosition)) + labelBoost
          if (far < 0.95) assignPairs.push({ hand: h, track: id, far })
        }
      })
      assignPairs.sort((a, b) => a.far - b.far)
      const takenHands = new Set<number>()
      const takenTracks = new Set<number>()
      const assign = new Map<number, number>()
      for (const pair of assignPairs) {
        if (takenHands.has(pair.hand) || takenTracks.has(pair.track)) continue
        takenHands.add(pair.hand)
        takenTracks.add(pair.track)
        assign.set(pair.hand, pair.track)
      }

      const live = new Set<number>()
      readout = []

      usable.forEach((sample, h) => {
        const built = provisional[h]
        let id = assign.get(h)
        if (id == null) {
          id = nextId++
          const pos = toThree(built.rawPosition)
          tracks.set(id, {
            id,
            label: sample.label,
            pinch: false,
            pos: pos.clone(),
            lastPos: pos.clone(),
            quat: basisQuat({
              ...built,
              position: built.rawPosition,
              joints: built.rawJoints,
            }),
            lastQuat: new THREE.Quaternion(),
            filter: createVecFilter(1.4, 0.45),
            pose: null,
          })
          tracks.get(id)!.lastQuat.copy(tracks.get(id)!.quat)
          const visual = makeHandVisual()
          visual.visible = !mappingMode
          scene.add(visual)
          handGroups.set(id, visual)
        }
        live.add(id)
        const track = tracks.get(id)!
        track.label = sample.label || track.label

        const smoothed = track.filter.next(built.rawPosition, now)
        const pose: HandPose = {
          label: built.label || track.label,
          score: built.score,
          position: smoothed,
          right: built.right,
          up: built.up,
          forward: built.forward,
          yaw: built.yaw,
          pitch: built.pitch,
          roll: built.roll,
          depthM: built.depthM,
          pinch: built.pinch,
          pinching: built.pinching,
          joints: built.rawJoints.map((joint, index) => {
            const delta = {
              x: joint.x - built.rawPosition.x,
              y: joint.y - built.rawPosition.y,
              z: joint.z - built.rawPosition.z,
            }
            return { x: smoothed.x + delta.x, y: smoothed.y + delta.y, z: smoothed.z + delta.z }
          }),
        }
        track.pose = pose
        readout.push(pose)

        track.lastPos.copy(track.pos)
        track.pos.set(smoothed.x, smoothed.y, smoothed.z)
        track.lastQuat.copy(track.quat)
        track.quat.copy(basisQuat(pose))

        const wasPinch = track.pinch
        track.pinch = pose.pinching

        if (track.pinch && !wasPinch) {
          const target = nearestFree(track.pos, id)
          if (target) {
            for (const shape of shapes) if (shape.heldBy === id) shape.heldBy = null
            target.heldBy = id
          }
        }
        if (!track.pinch && wasPinch) {
          for (const shape of shapes) if (shape.heldBy === id) shape.heldBy = null
        }

        const held = shapes.find((shape) => shape.heldBy === id)
        const dual = [...tracks.values()].filter((other) => other.pinch && other.pose).length >= 2
        if (held && !dual) {
          held.mesh.position.add(track.pos.clone().sub(track.lastPos))
          const deltaQ = track.quat.clone().multiply(track.lastQuat.clone().invert())
          held.mesh.quaternion.premultiply(deltaQ)
        }

        const visual = handGroups.get(id)
        if (visual) {
          visual.visible = !mappingMode
          if (!mappingMode) {
            const pins = visual.userData.pins as THREE.Mesh[]
            const pinIndexes = visual.userData.pinIndexes as number[]
            const origin = toThree(pose.joints[9] ?? pose.position)
            visual.position.copy(origin)
            pins.forEach((pin, index) => {
              const joint = pose.joints[pinIndexes[index]] ?? pose.position
              pin.position.copy(toThree(joint).sub(origin))
              const mat = pin.material as THREE.MeshBasicMaterial
              mat.color.set(track.pinch ? 0xffb25a : pinIndexes[index] === 9 ? 0x80d8ff : 0xffe082)
            })
          }
        }
      })

      const pinching = [...tracks.values()].filter((track) => track.pinch && track.pose)
      const shared = shapes.find((shape) => {
        if (shape.heldBy == null) return false
        return pinching.filter((track) => track.pos.distanceTo(shape.mesh.position) < GRAB_RADIUS * 1.4).length >= 2
      })
      if (shared && pinching.length >= 2) {
        const dist = pinching[0].pos.distanceTo(pinching[1].pos)
        if (!dualScale || dualScale.shape !== shared) {
          dualScale = { shape: shared, startDist: Math.max(dist, 0.05), startScale: shared.mesh.scale.x }
        } else {
          const factor = clamp(dist / dualScale.startDist, 0.35, 3.2)
          shared.mesh.scale.setScalar(clamp(dualScale.startScale * factor, 0.35, 3.5))
        }
        const mid = pinching[0].pos.clone().add(pinching[1].pos).multiplyScalar(0.5)
        const lastMid = pinching[0].lastPos.clone().add(pinching[1].lastPos).multiplyScalar(0.5)
        shared.mesh.position.add(mid.sub(lastMid))
      } else {
        dualScale = null
      }

      for (const id of [...tracks.keys()]) {
        if (live.has(id)) continue
        for (const shape of shapes) if (shape.heldBy === id) shape.heldBy = null
        const visual = handGroups.get(id)
        if (visual) {
          scene.remove(visual)
          handGroups.delete(id)
        }
        tracks.delete(id)
      }

      if (!mappingMode) {
        const t = performance.now() * 0.001
        shapes.forEach((shape, index) => {
          const mat = shape.body.material as THREE.MeshStandardMaterial
          if (shape.heldBy != null) {
            mat.emissiveIntensity = 1.15
            mat.opacity = 0.42
          } else {
            mat.emissiveIntensity = 0.55 + Math.sin(t * 2 + index) * 0.08
            mat.opacity = 0.28
            shape.mesh.rotation.y += 0.003 + index * 0.0004
            shape.mesh.position.y = shape.home.y + Math.sin(t * 0.8 + index) * 0.025
          }
        })
        ring.rotation.z = t * 0.15
      }
      renderer.render(scene, camera)
    },
  }
}
