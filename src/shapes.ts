import * as THREE from 'three'

type Vec = [number, number, number]

/** One piece of a model: where it sits, and where it goes when the model is pulled apart. */
export type PartSpec = {
  name: string
  make: () => THREE.BufferGeometry
  at: Vec
  rot?: Vec
  /** Offset when fully pulled apart. [0, 0, 0] marks the core piece that holds the model. */
  out: Vec
}

export type ShapeKind = {
  id: string
  name: string
  color: number
  /** Simple shapes are one piece. */
  make?: () => THREE.BufferGeometry
  /** Models are several pieces that can be pulled apart. */
  parts?: () => PartSpec[]
  /** Other words people may say for it. */
  also?: string[]
}

const PI = Math.PI

/** Pieces arranged around a circle in the floor plane, pointing outward. */
function ring(count: number, make: () => THREE.BufferGeometry, name: string, radius: number, y: number, outR: number, offset = 0): PartSpec[] {
  return Array.from({ length: count }, (_, i) => {
    const a = offset + (i / count) * PI * 2
    const c = Math.cos(a)
    const s = Math.sin(a)
    return {
      name: `${name} ${i + 1}`,
      make,
      at: [c * radius, y, s * radius] as Vec,
      // Lay the piece along the radius: tip it flat, then turn it to face outward.
      rot: [0, -a, PI / 2] as Vec,
      out: [c * outR, 0, s * outR] as Vec,
    }
  })
}

function engine(): PartSpec[] {
  const pistons = [-0.17, 0, 0.17].map((x, i) => ({
    name: `piston ${i + 1}`,
    make: () => new THREE.CylinderGeometry(0.065, 0.065, 0.2, 16),
    at: [x, 0.25, 0] as Vec,
    out: [x * 0.8, 0.42 + i * 0.06, 0] as Vec,
  }))
  return [
    { name: 'block', make: () => new THREE.BoxGeometry(0.56, 0.3, 0.32), at: [0, 0, 0], out: [0, 0, 0] },
    ...pistons,
    { name: 'head', make: () => new THREE.BoxGeometry(0.58, 0.05, 0.34), at: [0, 0.4, 0], out: [0, 0.85, 0] },
    { name: 'crankshaft', make: () => new THREE.CylinderGeometry(0.035, 0.035, 0.7, 12), at: [0, -0.2, 0], rot: [0, 0, PI / 2], out: [0, -0.4, 0] },
    { name: 'flywheel', make: () => new THREE.CylinderGeometry(0.16, 0.16, 0.04, 28), at: [0.36, -0.2, 0], rot: [0, 0, PI / 2], out: [0.45, -0.25, 0] },
    { name: 'intake', make: () => new THREE.BoxGeometry(0.5, 0.06, 0.1), at: [0, 0.1, 0.21], out: [0, 0.05, 0.45] },
    { name: 'exhaust', make: () => new THREE.CylinderGeometry(0.03, 0.03, 0.5, 10), at: [0, 0.05, -0.2], rot: [0, 0, PI / 2], out: [0, 0, -0.45] },
  ]
}

function tower(): PartSpec[] {
  const floors = [0, 1, 2, 3].map((i) => {
    const w = 0.4 - i * 0.05
    return {
      name: `floor ${i + 1}`,
      make: () => new THREE.BoxGeometry(w, 0.14, w),
      at: [0, -0.27 + i * 0.16, 0] as Vec,
      out: [0, (i - 1.5) * 0.2, 0] as Vec,
    }
  })
  return [
    { name: 'base', make: () => new THREE.CylinderGeometry(0.32, 0.36, 0.08, 28), at: [0, -0.4, 0], out: [0, -0.3, 0] },
    ...floors,
    { name: 'ring', make: () => new THREE.TorusGeometry(0.3, 0.015, 8, 48), at: [0, 0, 0], rot: [PI / 2, 0, 0], out: [0, 0, 0.45] },
    { name: 'spire', make: () => new THREE.ConeGeometry(0.08, 0.35, 14), at: [0, 0.5, 0], out: [0, 0.55, 0] },
    { name: 'beacon', make: () => new THREE.SphereGeometry(0.035, 12, 8), at: [0, 0.72, 0], out: [0, 0.85, 0] },
    // The spine that holds the floors together stays put.
    { name: 'spine', make: () => new THREE.CylinderGeometry(0.03, 0.03, 0.7, 8), at: [0, -0.05, 0], out: [0, 0, 0] },
  ]
}

function reactor(): PartSpec[] {
  return [
    { name: 'core', make: () => new THREE.IcosahedronGeometry(0.16, 1), at: [0, 0, 0], out: [0, 0, 0] },
    { name: 'inner ring', make: () => new THREE.TorusGeometry(0.26, 0.025, 10, 48), at: [0, 0, 0], rot: [PI / 2, 0, 0], out: [0, 0.4, 0] },
    { name: 'outer ring', make: () => new THREE.TorusGeometry(0.4, 0.02, 10, 64), at: [0, 0, 0], out: [0, 0, -0.5] },
    ...ring(6, () => new THREE.CylinderGeometry(0.015, 0.015, 0.24, 8), 'spoke', 0.21, 0, 0.45),
    { name: 'top cap', make: () => new THREE.ConeGeometry(0.1, 0.12, 16), at: [0, 0.24, 0], out: [0, 0.62, 0] },
    { name: 'bottom cap', make: () => new THREE.ConeGeometry(0.1, 0.12, 16), at: [0, -0.24, 0], rot: [PI, 0, 0], out: [0, -0.62, 0] },
  ]
}

function drone(): PartSpec[] {
  const corners = [PI / 4, (3 * PI) / 4, (5 * PI) / 4, (7 * PI) / 4]
  const rotors = corners.map((a, i) => ({
    name: `rotor ${i + 1}`,
    make: () => new THREE.TorusGeometry(0.1, 0.012, 6, 28),
    at: [Math.cos(a) * 0.4, 0.05, Math.sin(a) * 0.4] as Vec,
    rot: [PI / 2, 0, 0] as Vec,
    out: [Math.cos(a) * 0.5, 0.2, Math.sin(a) * 0.5] as Vec,
  }))
  return [
    { name: 'body', make: () => new THREE.BoxGeometry(0.3, 0.1, 0.3), at: [0, 0, 0], out: [0, 0, 0] },
    { name: 'dome', make: () => new THREE.SphereGeometry(0.1, 16, 8, 0, PI * 2, 0, PI / 2), at: [0, 0.05, 0], out: [0, 0.38, 0] },
    ...ring(4, () => new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), 'arm', 0.27, 0, 0.25, PI / 4),
    ...rotors,
    { name: 'camera', make: () => new THREE.SphereGeometry(0.05, 12, 8), at: [0, -0.09, 0.1], out: [0, -0.35, 0.3] },
  ]
}

export const SHAPE_KINDS: ShapeKind[] = [
  { id: 'reactor', name: 'Reactor', color: 0x4dd0e1, parts: reactor, also: ['core', 'arc reactor'] },
  { id: 'engine', name: 'Engine', color: 0xffb74d, parts: engine, also: ['motor'] },
  { id: 'tower', name: 'Tower', color: 0x80cbc4, parts: tower, also: ['building', 'skyscraper'] },
  { id: 'drone', name: 'Drone', color: 0xb39ddb, parts: drone, also: ['quadcopter'] },
  { id: 'icosahedron', name: 'Icosahedron', color: 0x4fc3f7, make: () => new THREE.IcosahedronGeometry(0.38, 1) },
  { id: 'box', name: 'Box', color: 0x80deea, make: () => new THREE.BoxGeometry(0.5, 0.5, 0.5), also: ['cube'] },
  { id: 'octahedron', name: 'Octahedron', color: 0xffab40, make: () => new THREE.OctahedronGeometry(0.34) },
  { id: 'torus-knot', name: 'Torus knot', color: 0xce93d8, make: () => new THREE.TorusKnotGeometry(0.22, 0.07, 80, 12), also: ['knot'] },
  { id: 'tetrahedron', name: 'Tetrahedron', color: 0x69f0ae, make: () => new THREE.TetrahedronGeometry(0.4), also: ['pyramid'] },
  { id: 'dodecahedron', name: 'Dodecahedron', color: 0x82b1ff, make: () => new THREE.DodecahedronGeometry(0.32) },
  { id: 'sphere', name: 'Sphere', color: 0xff8a80, make: () => new THREE.SphereGeometry(0.28, 24, 16), also: ['ball'] },
  { id: 'cone', name: 'Cone', color: 0xffe082, make: () => new THREE.ConeGeometry(0.28, 0.55, 20) },
  { id: 'torus', name: 'Torus', color: 0xa5d6a7, make: () => new THREE.TorusGeometry(0.28, 0.1, 12, 32), also: ['ring', 'donut'] },
  { id: 'cylinder', name: 'Cylinder', color: 0x90caf9, make: () => new THREE.CylinderGeometry(0.22, 0.22, 0.5, 20) },
]

export function shapeKind(id: string): ShapeKind | undefined {
  return SHAPE_KINDS.find((item) => item.id === id)
}

/** The pieces of any shape. A simple shape is a single core piece. */
export function partsOf(kind: ShapeKind): PartSpec[] {
  if (kind.parts) return kind.parts()
  const make = kind.make ?? (() => new THREE.IcosahedronGeometry(0.3, 1))
  return [{ name: kind.name.toLowerCase(), make, at: [0, 0, 0], out: [0, 0, 0] }]
}

/** Every name a shape can be called by, lower case. */
export function spokenNames(kind: ShapeKind): string[] {
  return [kind.name.toLowerCase(), ...(kind.also ?? [])]
}
