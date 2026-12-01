import * as THREE from 'three'
import { clamp } from './hub-math'
import { createLocomotion, type LocomotionFrame } from './locomotion'
import type { AppConfig, HubApp, HubFile, HubPose, Point } from './types'

const ROOM = { half: 7, height: 4.2, floor: 0 }
const WALK_SPEED = 3.4
const TURN_SPEED = 1.9
const EDGE = 0.08

export type RoomHit = {
  id: string
  u: number
  v: number
  zone: 'title' | 'body' | 'edge'
}

type Panel = {
  id: string
  kind: 'app' | 'add'
  app: HubApp | null
  group: THREE.Group
  content: THREE.Group
  face: THREE.Mesh
  material: THREE.MeshBasicMaterial
  glow: THREE.MeshBasicMaterial
  labelCanvas: HTMLCanvasElement
  label: THREE.CanvasTexture
  videoTex: THREE.VideoTexture | null
  frameTex: THREE.CanvasTexture | null
  baseWidth: number
  baseHeight: number
  userScaleX: number
  userScaleY: number
  aspectScaleY: number
}

function paintLabel(canvas: HTMLCanvasElement, title: string, sub: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const width = canvas.width
  const height = canvas.height
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = 'rgba(6, 18, 28, 0.92)'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = 'rgba(20, 58, 78, 0.96)'
  ctx.fillRect(0, 0, width, height * 0.14)
  ctx.strokeStyle = 'rgba(126, 224, 255, 0.95)'
  ctx.lineWidth = 10
  ctx.strokeRect(12, 12, width - 24, height - 24)
  ctx.fillStyle = '#e7f8ff'
  ctx.font = '600 64px Segoe UI, sans-serif'
  ctx.fillText(title.slice(0, 24), 48, height * 0.1)
  ctx.font = '36px Segoe UI, sans-serif'
  ctx.fillStyle = 'rgba(198, 236, 255, 0.85)'
  ctx.fillText(sub.slice(0, 42), 48, height * 0.55)
}

function readPose(panel: Panel): HubPose {
  return {
    x: panel.group.position.x,
    y: panel.group.position.y,
    z: panel.group.position.z,
    rotY: panel.group.rotation.y,
    scaleX: panel.userScaleX,
    scaleY: panel.userScaleY,
  }
}

/** First-person virtual room with live window panels and hand push/pull/turn locomotion. */
export function createRoom(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setClearColor(0x071018, 1)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0x071018, 10, 22)
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 40)
  const locomotion = createLocomotion()

  let yaw = 0
  let pitch = 0
  const eye = new THREE.Vector3(0, 1.55, 4.2)
  let steer: LocomotionFrame = { forward: 0, turn: 0, active: false }

  const panels = new Map<string, Panel>()
  const faces: THREE.Object3D[] = []
  const owners = new Map<THREE.Object3D, string>()
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()

  scene.add(new THREE.AmbientLight(0xb7e7ff, 0.7))
  const key = new THREE.DirectionalLight(0xffffff, 0.85)
  key.position.set(3, 6, 2)
  scene.add(key)
  const fill = new THREE.PointLight(0x4aa8ff, 0.55, 18)
  fill.position.set(0, 2.4, 0)
  scene.add(fill)

  function buildShell(): void {
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x0c1c28, roughness: 0.92, metalness: 0.05 })
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x102433, roughness: 0.96, metalness: 0.02 })
    const accent = new THREE.MeshStandardMaterial({ color: 0x1a3a4e, emissive: 0x0a2030, emissiveIntensity: 0.4 })
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.half * 2, ROOM.half * 2), floorMat)
    floor.rotation.x = -Math.PI / 2
    floor.position.y = ROOM.floor
    scene.add(floor)
    const grid = new THREE.GridHelper(ROOM.half * 2, 14, 0x2a6a88, 0x143246)
    grid.position.y = 0.01
    scene.add(grid)
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.half * 2, ROOM.half * 2), wallMat)
    ceiling.rotation.x = Math.PI / 2
    ceiling.position.y = ROOM.height
    scene.add(ceiling)
    const wallGeo = new THREE.PlaneGeometry(ROOM.half * 2, ROOM.height)
    const walls: { pos: THREE.Vector3; rotY: number }[] = [
      { pos: new THREE.Vector3(0, ROOM.height / 2, -ROOM.half), rotY: 0 },
      { pos: new THREE.Vector3(0, ROOM.height / 2, ROOM.half), rotY: Math.PI },
      { pos: new THREE.Vector3(-ROOM.half, ROOM.height / 2, 0), rotY: Math.PI / 2 },
      { pos: new THREE.Vector3(ROOM.half, ROOM.height / 2, 0), rotY: -Math.PI / 2 },
    ]
    for (const wall of walls) {
      const mesh = new THREE.Mesh(wallGeo, accent)
      mesh.position.copy(wall.pos)
      mesh.rotation.y = wall.rotY
      scene.add(mesh)
    }
  }
  buildShell()

  function placeCamera(): void {
    camera.position.copy(eye)
    camera.rotation.order = 'YXZ'
    camera.rotation.y = yaw
    camera.rotation.x = pitch
  }

  function clampEye(): void {
    const pad = 0.55
    eye.x = clamp(eye.x, -ROOM.half + pad, ROOM.half - pad)
    eye.z = clamp(eye.z, -ROOM.half + pad, ROOM.half - pad)
    eye.y = 1.55
  }

  function clampPanel(group: THREE.Group): void {
    group.position.x = clamp(group.position.x, -ROOM.half + 0.8, ROOM.half - 0.8)
    group.position.y = clamp(group.position.y, 0.7, ROOM.height - 0.6)
    group.position.z = clamp(group.position.z, -ROOM.half + 0.8, ROOM.half - 0.8)
  }

  function applyScale(panel: Panel): void {
    panel.content.scale.set(panel.userScaleX, panel.userScaleY * panel.aspectScaleY, 1)
  }

  function applyPose(panel: Panel, pose: HubPose): void {
    panel.group.position.set(pose.x, pose.y, pose.z)
    panel.group.rotation.y = pose.rotY
    if (typeof pose.scaleX === 'number' && Number.isFinite(pose.scaleX)) panel.userScaleX = clamp(pose.scaleX, 0.45, 2.8)
    if (typeof pose.scaleY === 'number' && Number.isFinite(pose.scaleY)) panel.userScaleY = clamp(pose.scaleY, 0.45, 2.8)
    applyScale(panel)
    clampPanel(panel.group)
  }

  function makePanel(id: string, kind: 'app' | 'add', title: string, sub: string, width: number, height: number): Panel {
    const group = new THREE.Group()
    const content = new THREE.Group()
    const labelCanvas = document.createElement('canvas')
    labelCanvas.width = 768
    labelCanvas.height = 448
    paintLabel(labelCanvas, title, sub)
    const label = new THREE.CanvasTexture(labelCanvas)
    label.colorSpace = THREE.SRGBColorSpace
    const material = new THREE.MeshBasicMaterial({
      map: label,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
    face.position.z = 0.02
    const glow = new THREE.MeshBasicMaterial({
      color: 0x7ee0ff,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.1, height + 0.1), glow)
    halo.raycast = () => undefined
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(width + 0.02, height + 0.02)),
      new THREE.LineBasicMaterial({ color: 0xb7f4ff, transparent: true, opacity: 0.9 }),
    )
    edges.position.z = 0.03
    edges.raycast = () => undefined
    content.add(halo, face, edges)
    group.add(content)
    scene.add(group)
    const panel: Panel = {
      id,
      kind,
      app: null,
      group,
      content,
      face,
      material,
      glow,
      labelCanvas,
      label,
      videoTex: null,
      frameTex: null,
      baseWidth: width,
      baseHeight: height,
      userScaleX: 1,
      userScaleY: 1,
      aspectScaleY: 1,
    }
    panels.set(id, panel)
    faces.push(face)
    owners.set(face, id)
    return panel
  }

  const ADD_ID = '__add'
  const addPanel = makePanel(ADD_ID, 'add', '+', 'Click to add an app', 0.9, 0.9)
  applyPose(addPanel, { x: -2.2, y: 1.4, z: -3.2, rotY: 0.35 })

  function disposePanel(panel: Panel): void {
    scene.remove(panel.group)
    panel.videoTex?.dispose()
    panel.frameTex?.dispose()
    panel.label.dispose()
    panel.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const material = mesh.material
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material?.dispose()
    })
    panels.delete(panel.id)
    owners.delete(panel.face)
    const index = faces.indexOf(panel.face)
    if (index >= 0) faces.splice(index, 1)
  }

  function poseInFront(): HubPose {
    const dir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    const pos = eye.clone().addScaledVector(dir, 2.4)
    const count = [...panels.values()].filter((panel) => panel.kind === 'app').length
    return {
      x: clamp(pos.x + ((count % 3) - 1) * 0.55, -ROOM.half + 1, ROOM.half - 1),
      y: clamp(1.45 + (count % 2) * 0.15, 0.9, 2.4),
      z: clamp(pos.z, -ROOM.half + 1, ROOM.half - 1),
      rotY: yaw + Math.PI,
    }
  }

  function zoneOf(u: number, v: number): RoomHit['zone'] {
    if (v < 0.12) return 'title'
    if (u < EDGE || u > 1 - EDGE || v > 1 - EDGE) return 'edge'
    return 'body'
  }

  function hitAt(clientX: number, clientY: number, viewW: number, viewH: number): RoomHit | null {
    ndc.x = (clientX / viewW) * 2 - 1
    ndc.y = -((clientY / viewH) * 2 - 1)
    raycaster.setFromCamera(ndc, camera)
    const hits = raycaster.intersectObjects(faces, false)
    const hit = hits[0]
    if (!hit) return null
    const id = owners.get(hit.object)
    if (!id) return null
    const u = hit.uv?.x ?? 0.5
    const v = 1 - (hit.uv?.y ?? 0.5)
    return { id, u, v, zone: zoneOf(u, v) }
  }

  function highlight(id: string | null, mode: 'body' | 'edge' | null): void {
    for (const panel of panels.values()) {
      const on = panel.id === id
      panel.glow.opacity = on ? 0.85 : 0.22
      panel.glow.color.set(on && mode === 'edge' ? 0xffb25a : 0x7ee0ff)
    }
  }

  function sync(panel: Panel): HubApp | null {
    if (!panel.app) return null
    panel.app = { ...panel.app, ...readPose(panel) }
    return panel.app
  }

  placeCamera()

  return {
    resize(width: number, height: number): void {
      if (width < 1 || height < 1) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    },

    load(file: HubFile): void {
      for (const panel of [...panels.values()]) {
        if (panel.kind === 'app') disposePanel(panel)
      }
      for (const app of file.apps) {
        const panel = makePanel(app.id, 'app', app.name, 'Opening…', 1.72, 1.02)
        panel.app = { ...app }
        // Old desk layouts used screen pixels; drop those into a fresh room pose.
        const desktopLegacy = Math.abs(app.x) > ROOM.half + 2 || Math.abs(app.y) > ROOM.height + 2
        applyPose(panel, desktopLegacy ? poseInFront() : app)
      }
      if (file.add) applyPose(addPanel, file.add)
      if (Number.isFinite(file.camera?.yaw)) yaw = file.camera.yaw
      if (Number.isFinite(file.camera?.pitch)) pitch = clamp(file.camera.pitch, -0.45, 0.45)
      if (typeof file.camera?.x === 'number') eye.x = file.camera.x
      if (typeof file.camera?.z === 'number') eye.z = file.camera.z
      clampEye()
      placeCamera()
    },

    add(app: AppConfig): HubApp {
      const pose = poseInFront()
      const hubApp: HubApp = { ...app, ...pose }
      const panel = makePanel(app.id, 'app', app.name, 'Opening…', 1.72, 1.02)
      panel.app = hubApp
      applyPose(panel, pose)
      return hubApp
    },

    remove(id: string): void {
      const panel = panels.get(id)
      if (panel?.kind === 'app') disposePanel(panel)
    },

    get(id: string): HubApp | null {
      const panel = panels.get(id)
      return panel ? sync(panel) : null
    },

    list(): HubApp[] {
      return [...panels.values()].flatMap((panel) => {
        const app = sync(panel)
        return app ? [app] : []
      })
    },

    setStatus(id: string, message: string): void {
      const panel = panels.get(id)
      if (!panel?.app) return
      paintLabel(panel.labelCanvas, panel.app.name, message)
      panel.label.needsUpdate = true
      panel.videoTex?.dispose()
      panel.videoTex = null
      panel.frameTex?.dispose()
      panel.frameTex = null
      panel.material.map = panel.label
      panel.material.needsUpdate = true
    },

    setVideo(id: string, video: HTMLVideoElement): void {
      const panel = panels.get(id)
      if (!panel) return
      panel.frameTex?.dispose()
      panel.frameTex = null
      panel.videoTex?.dispose()
      const tex = new THREE.VideoTexture(video)
      tex.colorSpace = THREE.SRGBColorSpace
      panel.videoTex = tex
      panel.material.map = tex
      panel.material.needsUpdate = true
      if (video.videoWidth > 0) {
        const aspect = video.videoHeight / video.videoWidth
        panel.aspectScaleY = clamp((panel.baseWidth * aspect) / panel.baseHeight, 0.72, 1.45)
        applyScale(panel)
      }
    },

    setFrame(id: string, source: CanvasImageSource): void {
      const panel = panels.get(id)
      if (!panel || panel.videoTex) return
      const width = source instanceof HTMLVideoElement ? source.videoWidth : source instanceof HTMLImageElement ? source.naturalWidth : 0
      const height = source instanceof HTMLVideoElement ? source.videoHeight : source instanceof HTMLImageElement ? source.naturalHeight : 0
      if (width < 2 || height < 2) return
      if (!panel.frameTex) {
        const scratch = document.createElement('canvas')
        scratch.width = width
        scratch.height = height
        const tex = new THREE.CanvasTexture(scratch)
        tex.colorSpace = THREE.SRGBColorSpace
        panel.frameTex = tex
        panel.material.map = tex
      }
      const scratch = panel.frameTex.image as HTMLCanvasElement
      if (scratch.width !== width || scratch.height !== height) {
        scratch.width = width
        scratch.height = height
      }
      scratch.getContext('2d')?.drawImage(source, 0, 0, width, height)
      panel.frameTex.needsUpdate = true
      panel.aspectScaleY = clamp((panel.baseWidth * (height / width)) / panel.baseHeight, 0.72, 1.45)
      applyScale(panel)
    },

    movePanel(id: string, dx: number, dy: number, dz = 0): void {
      const panel = panels.get(id)
      if (!panel) return
      const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
      const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
      panel.group.position.addScaledVector(right, dx)
      panel.group.position.y += dy
      panel.group.position.addScaledVector(forward, dz)
      clampPanel(panel.group)
      sync(panel)
    },

    resizePanel(id: string, grow: boolean): void {
      const panel = panels.get(id)
      if (!panel) return
      const factor = grow ? 1.18 : 0.85
      panel.userScaleX = clamp(panel.userScaleX * factor, 0.45, 2.8)
      panel.userScaleY = clamp(panel.userScaleY * factor, 0.45, 2.8)
      applyScale(panel)
      sync(panel)
    },

    hit(clientX: number, clientY: number, viewW: number, viewH: number): RoomHit | null {
      return hitAt(clientX, clientY, viewW, viewH)
    },

    setHover(hit: RoomHit | null): void {
      highlight(hit?.id ?? null, hit ? (hit.zone === 'edge' ? 'edge' : 'body') : null)
    },

    dragPanel(id: string, ndcDx: number, ndcDy: number): void {
      const panel = panels.get(id)
      if (!panel) return
      const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
      const up = new THREE.Vector3(0, 1, 0)
      panel.group.position.addScaledVector(right, ndcDx * 3.2)
      panel.group.position.addScaledVector(up, ndcDy * 2.2)
      clampPanel(panel.group)
      sync(panel)
    },

    faceCamera(id: string): void {
      const panel = panels.get(id)
      if (!panel) return
      panel.group.rotation.y = yaw + Math.PI
      sync(panel)
    },

    snapshot(): HubFile {
      return {
        apps: [...panels.values()].flatMap((panel) => {
          const app = sync(panel)
          return app && !app.temp ? [app] : []
        }),
        add: readPose(addPanel),
        camera: { yaw, pitch, radius: 4.8, x: eye.x, y: eye.y, z: eye.z },
      }
    },

    /** Feed the open steering hand each frame. */
    steerHand(landmarks: Point[] | null, now: number): void {
      steer = locomotion.update(landmarks ? { landmarks, now } : null)
    },

    tick(dt: number): void {
      if (steer.active) {
        yaw += steer.turn * TURN_SPEED * dt
        const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
        eye.addScaledVector(forward, steer.forward * WALK_SPEED * dt)
        clampEye()
      }
      placeCamera()
      for (const panel of panels.values()) {
        if (panel.videoTex) panel.videoTex.needsUpdate = true
      }
      renderer.render(scene, camera)
    },

    steering(): LocomotionFrame {
      return steer
    },

    isAdd(id: string): boolean {
      return id === ADD_ID
    },
  }
}

export type Room = ReturnType<typeof createRoom>
