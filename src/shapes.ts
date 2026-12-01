import * as THREE from 'three'

export type ShapeKind = {
  id: string
  name: string
  color: number
  make: () => THREE.BufferGeometry
}

export const SHAPE_KINDS: ShapeKind[] = [
  { id: 'icosahedron', name: 'Icosahedron', color: 0x4fc3f7, make: () => new THREE.IcosahedronGeometry(0.38, 1) },
  { id: 'box', name: 'Box', color: 0x80deea, make: () => new THREE.BoxGeometry(0.5, 0.5, 0.5) },
  { id: 'octahedron', name: 'Octahedron', color: 0xffab40, make: () => new THREE.OctahedronGeometry(0.34) },
  { id: 'torus-knot', name: 'Torus knot', color: 0xce93d8, make: () => new THREE.TorusKnotGeometry(0.22, 0.07, 80, 12) },
  { id: 'tetrahedron', name: 'Tetrahedron', color: 0x69f0ae, make: () => new THREE.TetrahedronGeometry(0.4) },
  { id: 'dodecahedron', name: 'Dodecahedron', color: 0x82b1ff, make: () => new THREE.DodecahedronGeometry(0.32) },
  { id: 'sphere', name: 'Sphere', color: 0xff8a80, make: () => new THREE.SphereGeometry(0.28, 24, 16) },
  { id: 'cone', name: 'Cone', color: 0xffe082, make: () => new THREE.ConeGeometry(0.28, 0.55, 20) },
  { id: 'torus', name: 'Torus', color: 0xa5d6a7, make: () => new THREE.TorusGeometry(0.28, 0.1, 12, 32) },
  { id: 'cylinder', name: 'Cylinder', color: 0x90caf9, make: () => new THREE.CylinderGeometry(0.22, 0.22, 0.5, 20) },
]

export function shapeKind(id: string): ShapeKind | undefined {
  return SHAPE_KINDS.find((item) => item.id === id)
}
