import * as THREE from 'three'

/** Shared clock for every hologram, in seconds. Updated once per frame. */
export const holoTime = { value: 0 }

const vertexShader = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying float vLocalY;
  varying float vWorldY;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 view = viewMatrix * world;
    vNormalV = normalize(normalMatrix * normal);
    vViewV = normalize(-view.xyz);
    vLocalY = position.y;
    vWorldY = world.y;
    gl_Position = projectionMatrix * view;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uGlow;
  uniform float uTime;
  uniform float uBuild;
  uniform float uMinY;
  uniform float uMaxY;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying float vLocalY;
  varying float vWorldY;
  void main() {
    // Build-up: the shape appears from the bottom, with a bright line at the edge.
    float h = (vLocalY - uMinY) / max(uMaxY - uMinY, 0.0001);
    if (h > uBuild + 0.001) discard;
    float front = uBuild < 0.999 ? smoothstep(0.08, 0.0, uBuild - h) : 0.0;

    // Edges facing away from you glow brighter, like light caught in glass.
    float rim = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vViewV))), 2.2);
    float scan = 0.78 + 0.22 * sin(vWorldY * 140.0 - uTime * 5.0);
    float flicker = 0.93 + 0.07 * sin(uTime * 41.0) * sin(uTime * 7.3);

    vec3 color = uColor * (0.25 + rim * 1.8) * uGlow * scan * flicker + front * vec3(0.7, 1.0, 1.0);
    float alpha = clamp((0.18 + rim * 0.9) * scan * flicker * uOpacity + front * 0.8, 0.0, 1.0);
    gl_FragColor = vec4(color, alpha);
  }
`

/**
 * Pure added light: colour is added to the camera picture and the canvas stays see-through.
 * Plain additive blending also adds alpha, which darkens the camera behind the hologram.
 */
export function addLight<T extends THREE.Material>(material: T): T {
  material.blending = THREE.CustomBlending
  material.blendEquation = THREE.AddEquation
  material.blendSrc = THREE.SrcAlphaFactor
  material.blendDst = THREE.OneFactor
  material.blendSrcAlpha = THREE.ZeroFactor
  material.blendDstAlpha = THREE.OneFactor
  return material
}

/** Glowing, scan-lined, flickering hologram surface. */
export function createHolo(geometry: THREE.BufferGeometry, color: number): THREE.ShaderMaterial {
  geometry.computeBoundingBox()
  const box = geometry.boundingBox ?? new THREE.Box3(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0, 0.5, 0))
  return addLight(new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 0.8 },
      uGlow: { value: 1 },
      uTime: holoTime,
      uBuild: { value: 1 },
      uMinY: { value: box.min.y },
      uMaxY: { value: box.max.y },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }))
}

export function createHoloLines(color: number): THREE.LineBasicMaterial {
  return addLight(
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    }),
  )
}

export function setHolo(material: THREE.ShaderMaterial, opacity: number, glow: number): void {
  material.uniforms.uOpacity.value = opacity
  material.uniforms.uGlow.value = glow
}

export function setBuild(material: THREE.ShaderMaterial, build: number): void {
  material.uniforms.uBuild.value = build
}
