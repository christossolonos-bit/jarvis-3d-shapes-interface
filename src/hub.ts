import * as THREE from 'three'
import { closedFingers, edgeAffects, edgeAt, FINGER_TIPS, fingerExtended, type WindowEdge } from './fingers'
import { clamp, coverRect, tipToNdc, wrapAngle } from './hub-math'
import type { AppConfig, HubApp, HubFile, HubPose, Point } from './types'

const ADD_ID = '__add'

export type TrackedHand = {
  landmarks: Point[]
  label: string
}

export type HubInput = {
  hands: TrackedHand[]
  now: number
  viewWidth: number
  viewHeight: number
  videoWidth: number
  videoHeight: number
  menuRect: { x: number; y: number; w: number; h: number } | null
}

export type HubEvent =
  | { type: 'tap'; app: HubApp; u: number; v: number }
  | { type: 'pointer'; app: HubApp; u: number; v: number; action: 'move' | 'down' | 'up' | 'scroll'; delta?: number }
  | { type: 'add' }
  | { type: 'save' }

export type DrawnHand = {
  label: string
  points: { x: number; y: number }[]
  curled: boolean[]
}

export type HubResult = {
  hands: DrawnHand[]
  presses: { x: number; y: number }[]
  anchor: { x: number; y: number } | null
  events: HubEvent[]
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

type Aim = {
  id: string
  u: number
  v: number
  x: number
  y: number
  edge: WindowEdge
}

type Arm = { panelId: string; u: number; v: number; x: number; y: number; px: number; py: number; at: number }

type Track = {
  id: number
  smooth: Point[]
  wrist: Point
  fist: boolean
  arms: (Arm | null)[]
  pending: Arm | null
  depthPanel: string | null
  depthPalm: number
  depthMoved: boolean
  middleOut: boolean
  lastTipY: number | null
  lastU: number
  lastV: number
}

type Hold = {
  mode: 'move' | 'resize' | 'orbit'
  panelId: string
  edge: WindowEdge
  lastNdcX: number
  lastNdcY: number
  lastPalm: number
  lastAngle: number
  right: THREE.Vector3
  up: THREE.Vector3
  forward: THREE.Vector3
  moved: boolean
}

function paintLabel(canvas: HTMLCanvasElement, title: string, sub: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const width = canvas.width
  const height = canvas.height
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = 'rgba(4, 16, 26, 0.78)'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = 'rgba(126, 224, 255, 0.95)'
  ctx.lineWidth = 8
  ctx.strokeRect(16, 16, width - 32, height - 32)
  ctx.fillStyle = '#e7f8ff'
  ctx.font = '600 68px Segoe UI, sans-serif'
  ctx.fillText(title.slice(0, 22), 48, height * 0.46)
  ctx.font = '28px Segoe UI, sans-serif'
  ctx.fillStyle = 'rgba(198, 236, 255, 0.8)'
  ctx.fillText(sub.slice(0, 48), 48, height * 0.46 + 54)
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

function palmSize(hand: Point[]): number {
  return Math.hypot(hand[9].x - hand[0].x, hand[9].y - hand[0].y)
}

function handAngle(hand: Point[]): number {
  return Math.atan2(hand[9].y - hand[0].y, hand[9].x - hand[0].x)
}

export function createHub(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    premultipliedAlpha: false,
  })
  renderer.setClearColor(0x000000, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(48, 1, 0.08, 40)
  scene.add(new THREE.AmbientLight(0xb7e7ff, 1.4))
  const key = new THREE.DirectionalLight(0xffffff, 0.8)
  key.position.set(2.5, 4, 3)
  scene.add(key)

  const panels = new Map<string, Panel>()
  const faces: THREE.Object3D[] = []
  const owners = new Map<THREE.Object3D, string>()
  const raycaster = new THREE.Raycaster()
  const look = new THREE.Vector3(0, 0.15, 0)

  let yaw = 0
  let pitch = 0.18
  let radius = 4.8
  let nextHandId = 1
  const tracks = new Map<number, Track>()
  const holds = new Map<number, Hold>()

  function placeCamera(): void {
    const flat = Math.cos(pitch)
    camera.position.set(
      look.x + Math.sin(yaw) * flat * radius,
      look.y + Math.sin(pitch) * radius,
      look.z + Math.cos(yaw) * flat * radius,
    )
    camera.lookAt(look)
  }

  function applyScale(panel: Panel): void {
    panel.content.scale.set(panel.userScaleX, panel.userScaleY * panel.aspectScaleY, 1)
  }

  function clampPosition(group: THREE.Group): void {
    group.position.x = clamp(group.position.x, -6, 6)
    group.position.y = clamp(group.position.y, -2.2, 3)
    group.position.z = clamp(group.position.z, -5, 4.2)
  }

  function applyPose(panel: Panel, pose: HubPose): void {
    panel.group.position.set(clamp(pose.x, -6, 6), clamp(pose.y, -2.2, 3), clamp(pose.z, -5, 4.2))
    panel.group.rotation.y = pose.rotY
    if (typeof pose.scaleX === 'number' && Number.isFinite(pose.scaleX)) panel.userScaleX = clamp(pose.scaleX, 0.45, 2.6)
    if (typeof pose.scaleY === 'number' && Number.isFinite(pose.scaleY)) panel.userScaleY = clamp(pose.scaleY, 0.45, 2.6)
    applyScale(panel)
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
      opacity: 0.94,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
    face.position.z = 0.02
    const glow = new THREE.MeshBasicMaterial({
      color: 0x7ee0ff,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.08, height + 0.08), glow)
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

  const addPanel = makePanel(ADD_ID, 'add', '+', 'Tap to add', 0.92, 0.92)
  applyPose(addPanel, { x: 0, y: -1.2, z: 0.35, rotY: 0 })

  function sync(panel: Panel): HubApp | null {
    if (!panel.app) return null
    panel.app = { ...panel.app, ...readPose(panel) }
    return panel.app
  }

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

  function highlight(hot: Map<string, 'edge' | 'body'>): void {
    for (const panel of panels.values()) {
      const mode = hot.get(panel.id)
      panel.glow.opacity = mode ? 0.9 : 0.28
      panel.glow.color.set(mode === 'edge' ? 0xffb25a : 0x7ee0ff)
      panel.material.color.set(mode ? 0xd8f7ff : 0xffffff)
    }
  }

  function poseInFront(): HubPose {
    const dir = new THREE.Vector3()
    camera.getWorldDirection(dir)
    const pos = camera.position.clone().addScaledVector(dir, radius * 0.48)
    const count = [...panels.values()].filter((panel) => panel.kind === 'app').length
    return {
      x: clamp(pos.x + (count % 4) * 0.28 - 0.4, -6, 6),
      y: clamp(pos.y - 0.05 + (count % 3) * 0.18, -2.2, 3),
      z: clamp(pos.z, -4, 3.2),
      rotY: yaw,
    }
  }

  function hitAt(ndcX: number, ndcY: number): { id: string; u: number; v: number } | null {
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera)
    const hits = raycaster.intersectObjects(faces, false)
    const hit = hits[0]
    if (!hit) return null
    const id = owners.get(hit.object)
    if (!id) return null
    const u = hit.uv?.x ?? 0.5
    const v = 1 - (hit.uv?.y ?? 0.5)
    return { id, u, v }
  }

  function axes(): { right: THREE.Vector3; up: THREE.Vector3; forward: THREE.Vector3 } {
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    const forward = new THREE.Vector3()
    camera.updateMatrixWorld()
    right.setFromMatrixColumn(camera.matrixWorld, 0).normalize()
    up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
    camera.getWorldDirection(forward)
    return { right, up, forward }
  }

  function insideMenu(x: number, y: number, rect: HubInput['menuRect']): boolean {
    if (!rect) return false
    return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
  }

  function chooseHit(hits: Aim[]): Aim | null {
    if (!hits.length) return null
    const groups = new Map<string, Aim[]>()
    for (const hit of hits) {
      const list = groups.get(hit.id) ?? []
      list.push(hit)
      groups.set(hit.id, list)
    }
    let best: Aim[] = hits
    for (const list of groups.values()) {
      if (list.length > best.length) best = list
    }
    let chosen = best[0]
    let border = Infinity
    for (const hit of best) {
      const distance = Math.min(hit.u, 1 - hit.u, hit.v, 1 - hit.v)
      if (distance < border) {
        border = distance
        chosen = hit
      }
    }
    return { ...chosen, edge: edgeAt(chosen.u, chosen.v) }
  }

  function resizePanel(panel: Panel, hold: Hold, dNdcX: number, dNdcY: number): void {
    const startX = panel.userScaleX
    const startY = panel.userScaleY
    let scaleX = startX
    let scaleY = startY
    if (edgeAffects(hold.edge, 'left')) scaleX -= dNdcX * 1.8
    if (edgeAffects(hold.edge, 'right')) scaleX += dNdcX * 1.8
    if (edgeAffects(hold.edge, 'top')) scaleY += dNdcY * 1.8
    if (edgeAffects(hold.edge, 'bottom')) scaleY -= dNdcY * 1.8
    scaleX = clamp(scaleX, 0.45, 2.6)
    scaleY = clamp(scaleY, 0.45, 2.6)
    const grownX = (scaleX - startX) * panel.baseWidth
    const grownY = (scaleY - startY) * panel.baseHeight * panel.aspectScaleY
    panel.userScaleX = scaleX
    panel.userScaleY = scaleY
    applyScale(panel)
    if (edgeAffects(hold.edge, 'right')) panel.group.position.addScaledVector(hold.right, grownX / 2)
    if (edgeAffects(hold.edge, 'left')) panel.group.position.addScaledVector(hold.right, -grownX / 2)
    if (edgeAffects(hold.edge, 'top')) panel.group.position.addScaledVector(hold.up, grownY / 2)
    if (edgeAffects(hold.edge, 'bottom')) panel.group.position.addScaledVector(hold.up, -grownY / 2)
    clampPosition(panel.group)
    if (Math.abs(scaleX - startX) > 0.02 || Math.abs(scaleY - startY) > 0.02) hold.moved = true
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
        const panel = makePanel(app.id, 'app', app.name, 'Tap to open', 1.72, 1.02)
        panel.app = { ...app }
        applyPose(panel, app)
      }
      if (file.add) applyPose(addPanel, file.add)
      if (Number.isFinite(file.camera?.yaw)) yaw = file.camera.yaw
      if (Number.isFinite(file.camera?.pitch)) pitch = clamp(file.camera.pitch, -0.85, 1.05)
      if (Number.isFinite(file.camera?.radius)) radius = clamp(file.camera.radius, 1.8, 9)
      placeCamera()
    },

    add(app: AppConfig): HubApp {
      const pose = poseInFront()
      const hubApp: HubApp = { ...app, ...pose }
      const panel = makePanel(app.id, 'app', app.name, 'Tap to open', 1.72, 1.02)
      panel.app = hubApp
      applyPose(panel, pose)
      return hubApp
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
      const ctx = scratch.getContext('2d')
      ctx?.drawImage(source, 0, 0, width, height)
      panel.frameTex.needsUpdate = true
      panel.aspectScaleY = clamp((panel.baseWidth * (height / width)) / panel.baseHeight, 0.72, 1.45)
      applyScale(panel)
    },

    snapshot(): HubFile {
      return {
        apps: [...panels.values()].flatMap((panel) => {
          const app = sync(panel)
          return app ? [app] : []
        }),
        add: readPose(addPanel),
        camera: { yaw, pitch, radius },
      }
    },

    frame(input: HubInput): HubResult {
      const events: HubEvent[] = []
      const presses: { x: number; y: number }[] = []
      const drawn: DrawnHand[] = []
      const hot = new Map<string, 'edge' | 'body'>()
      const cover = coverRect(input.videoWidth, input.videoHeight, input.viewWidth, input.viewHeight)
      const seen = new Set<number>()
      placeCamera()

      const incoming = input.hands.filter((hand) => hand.landmarks.length >= 21)
      const assigned: number[] = incoming.map(() => 0)
      const pairs: { index: number; id: number; distance: number }[] = []
      incoming.forEach((hand, index) => {
        const wrist = hand.landmarks[0]
        for (const track of tracks.values()) {
          const distance = Math.hypot(track.wrist.x - wrist.x, track.wrist.y - wrist.y)
          if (distance < 0.22) pairs.push({ index, id: track.id, distance })
        }
      })
      pairs.sort((a, b) => a.distance - b.distance)
      const usedIds = new Set<number>()
      for (const pair of pairs) {
        if (assigned[pair.index] || usedIds.has(pair.id)) continue
        assigned[pair.index] = pair.id
        usedIds.add(pair.id)
      }

      let orbitTaken = [...holds.values()].some((hold) => hold.mode === 'orbit')

      function firePress(arm: Arm): void {
        presses.push({ x: arm.x, y: arm.y })
        if (insideMenu(arm.x, arm.y, input.menuRect)) return
        const panel = panels.get(arm.panelId)
        if (panel?.kind === 'add') events.push({ type: 'add' })
        else if (panel?.app) {
          const app = { ...panel.app, ...readPose(panel) }
          events.push({ type: 'pointer', app, u: arm.u, v: arm.v, action: 'down' })
          events.push({ type: 'pointer', app, u: arm.u, v: arm.v, action: 'up' })
        }
      }

      incoming.forEach((hand, index) => {
        const id = assigned[index] || (nextHandId += 1)
        assigned[index] = id
        seen.add(id)
        let track = tracks.get(id)
        if (!track) {
          track = {
            id,
            smooth: hand.landmarks.map((point) => ({ ...point })),
            wrist: { ...hand.landmarks[0] },
            fist: false,
            arms: [null, null, null, null, null],
            pending: null,
            depthPanel: null,
            depthPalm: 0,
            depthMoved: false,
            middleOut: false,
            lastTipY: null,
            lastU: -1,
            lastV: -1,
          }
          tracks.set(id, track)
        } else {
          for (let point = 0; point < 21; point += 1) {
            track.smooth[point].x += (hand.landmarks[point].x - track.smooth[point].x) * 0.5
            track.smooth[point].y += (hand.landmarks[point].y - track.smooth[point].y) * 0.5
          }
        }
        const points = track.smooth
        track.wrist = { ...points[0] }
        const wasFist = track.fist
        const curledCount = closedFingers(points)
        const indexOut = fingerExtended(points, 1)
        const wasMiddle = track.middleOut
        track.middleOut = fingerExtended(points, 2)
        const indexAim = track.arms[1]
        const aimedWithIndex = Boolean(indexAim && input.now - indexAim.at < 240)
        if (!track.fist && !indexOut && curledCount >= 3 && !(aimedWithIndex && !wasMiddle)) track.fist = true
        else if (track.fist && (indexOut || curledCount <= 1)) track.fist = false
        const becameFist = !wasFist && track.fist
        const released = wasFist && !track.fist

        const screen = points.map((point) => tipToNdc(point, cover, input.viewWidth, input.viewHeight))
        const curled = FINGER_TIPS.map((_, finger) => !fingerExtended(points, finger))
        drawn.push({
          label: hand.label,
          points: screen.map((point) => ({ x: point.sx, y: point.sy })),
          curled,
        })

        const hits: Aim[] = []
        const aimIndexes = [...FINGER_TIPS, 9]
        for (const landmark of aimIndexes) {
          const aimed = screen[landmark]
          if (insideMenu(aimed.sx, aimed.sy, input.menuRect)) continue
          const hit = hitAt(aimed.x, aimed.y)
          if (!hit) continue
          hits.push({ ...hit, x: aimed.sx, y: aimed.sy, edge: edgeAt(hit.u, hit.v) })
        }
        const chosen = chooseHit(hits)
        if (chosen) hot.set(chosen.id, chosen.edge === 'body' ? hot.get(chosen.id) ?? 'body' : 'edge')

        const palm = screen[9]
        const palmWide = Math.max(palmSize(points), 1e-4)
        const angle = handAngle(points)

        const recentAim = track.arms.find(
          (arm) => arm && input.now - arm.at < 240 && (arm.panelId || insideMenu(arm.x, arm.y, input.menuRect)),
        )
        if (released) {
          const hold = holds.get(id)
          if (track.pending && !hold?.moved) firePress(track.pending)
          track.pending = null
          if (hold?.moved) events.push({ type: 'save' })
          holds.delete(id)
          if (hold?.mode === 'orbit') orbitTaken = [...holds.values()].some((item) => item.mode === 'orbit')
        } else if (track.fist) {
          if (becameFist && recentAim) track.pending = recentAim
          track.arms = [null, null, null, null, null]
          let hold = holds.get(id)
          const pending = track.pending
          const pendingSlid = pending ? Math.hypot(points[9].x - pending.px, points[9].y - pending.py) : 0
          const promote = Boolean(pending && (pendingSlid > 0.07 || input.now - pending.at > 420))
          if (promote) track.pending = null
          if (!hold && (promote || (becameFist && !recentAim))) {
            const edge = chosen?.edge ?? (pending ? edgeAt(pending.u, pending.v) : 'body')
            const panelId = chosen?.id || pending?.panelId || ''
            if (panelId) {
              const basis = axes()
              hold = {
                mode: edge === 'body' ? 'move' : 'resize',
                panelId,
                edge,
                lastNdcX: palm.x,
                lastNdcY: palm.y,
                lastPalm: palmWide,
                lastAngle: angle,
                ...basis,
                moved: false,
              }
              holds.set(id, hold)
            } else if (!orbitTaken && !insideMenu(palm.sx, palm.sy, input.menuRect)) {
              hold = {
                mode: 'orbit',
                panelId: '',
                edge: 'body',
                lastNdcX: palm.x,
                lastNdcY: palm.y,
                lastPalm: palmWide,
                lastAngle: angle,
                right: new THREE.Vector3(),
                up: new THREE.Vector3(),
                forward: new THREE.Vector3(),
                moved: false,
              }
              holds.set(id, hold)
              orbitTaken = true
            }
          }
          if (hold) {
            const dX = palm.x - hold.lastNdcX
            const dY = palm.y - hold.lastNdcY
            hold.lastNdcX = palm.x
            hold.lastNdcY = palm.y
            if (hold.mode === 'orbit') {
              yaw -= dX * 2.2
              pitch = clamp(pitch + dY * 1.15, -0.85, 1.05)
              if (Math.hypot(dX, dY) > 0.01) hold.moved = true
              placeCamera()
            } else {
              const panel = panels.get(hold.panelId)
              if (panel && hold.mode === 'resize') resizePanel(panel, hold, dX, dY)
              else if (panel) {
                const pull = palmWide - hold.lastPalm
                const depth = Math.abs(pull) < 0.004 ? 0 : pull * 40
                const twist = wrapAngle(angle - hold.lastAngle)
                const appliedTwist = Math.abs(twist) < 0.05 ? 0 : twist
                panel.group.position
                  .addScaledVector(hold.right, dX * 3.2)
                  .addScaledVector(hold.up, dY * 2.2)
                  .addScaledVector(hold.forward, -depth)
                panel.group.rotation.y += appliedTwist
                clampPosition(panel.group)
                if (Math.hypot(dX * 3.2, dY * 2.2) > 0.03 || Math.abs(depth) > 0.05) hold.moved = true
              }
            }
            hold.lastPalm = palmWide
            hold.lastAngle = angle
            if (hold.mode !== 'orbit') hot.set(hold.panelId, hold.mode === 'resize' ? 'edge' : 'body')
          }
        } else {
          const openPalm = [1, 2, 3, 4].every((finger) => fingerExtended(points, finger))
          const palmTarget = chosen && chosen.edge === 'body' ? panels.get(chosen.id) : null
          if (openPalm && palmTarget?.app) {
            if (track.depthPanel !== palmTarget.id) {
              track.depthPanel = palmTarget.id
              track.depthPalm = palmWide
            } else {
              const pull = palmWide - track.depthPalm
              track.depthPalm = palmWide
              if (Math.abs(pull) > 0.004) {
                const { forward } = axes()
                palmTarget.group.position.addScaledVector(forward, -pull * 42)
                clampPosition(palmTarget.group)
                track.depthMoved = true
              }
            }
          } else if (track.depthPanel) {
            if (track.depthMoved) events.push({ type: 'save' })
            track.depthPanel = null
            track.depthMoved = false
          }

          const indexTip = screen[FINGER_TIPS[1]]
          const indexHit = hits.find((item) => Math.hypot(item.x - indexTip.sx, item.y - indexTip.sy) < 2)
          const indexPanel = indexHit ? panels.get(indexHit.id) : null
          if (!openPalm && indexOut && indexHit && indexPanel?.app && indexHit.edge === 'body') {
            if (track.middleOut) {
              if (track.lastTipY != null) {
                const delta = (points[8].y - track.lastTipY) * input.viewHeight
                if (Math.abs(delta) >= 18) {
                  events.push({
                    type: 'pointer',
                    app: { ...indexPanel.app, ...readPose(indexPanel) },
                    u: indexHit.u,
                    v: indexHit.v,
                    action: 'scroll',
                    delta,
                  })
                  track.lastTipY = points[8].y
                }
              } else track.lastTipY = points[8].y
            } else {
              track.lastTipY = null
              if (Math.abs(indexHit.u - track.lastU) > 0.012 || Math.abs(indexHit.v - track.lastV) > 0.012) {
                events.push({
                  type: 'pointer',
                  app: { ...indexPanel.app, ...readPose(indexPanel) },
                  u: indexHit.u,
                  v: indexHit.v,
                  action: 'move',
                })
                track.lastU = indexHit.u
                track.lastV = indexHit.v
              }
            }
          } else track.lastTipY = null

          for (let finger = 0; finger < 5; finger += 1) {
            const tip = FINGER_TIPS[finger]
            const aimed = screen[tip]
            const extended = fingerExtended(points, finger)
            const overMenu = insideMenu(aimed.sx, aimed.sy, input.menuRect)
            const hit = hits.find((item) => Math.hypot(item.x - aimed.sx, item.y - aimed.sy) < 2)
            if (extended && (overMenu || hit)) {
              track.arms[finger] = {
                panelId: hit?.id ?? '',
                u: hit?.u ?? 0,
                v: hit?.v ?? 0,
                x: aimed.sx,
                y: aimed.sy,
                px: points[9].x,
                py: points[9].y,
                at: input.now,
              }
            } else if (extended && track.arms[finger] && input.now - track.arms[finger]!.at > 220) {
              track.arms[finger] = null
            }
            if (!extended && track.arms[finger]) {
              const arm = track.arms[finger]!
              track.arms[finger] = null
              const slid = Math.hypot(points[9].x - arm.px, points[9].y - arm.py)
              const indexClick = finger === 1 && !track.middleOut
              if (input.now - arm.at < 320 && slid < 0.06 && (curledCount <= 1 || indexClick)) firePress(arm)
            }
          }
        }
      })

      for (const [id, hold] of holds) {
        if (seen.has(id)) continue
        if (hold.moved) events.push({ type: 'save' })
        holds.delete(id)
        tracks.delete(id)
      }
      for (const id of tracks.keys()) {
        if (!seen.has(id)) tracks.delete(id)
      }

      highlight(hot)
      const anchorWorld = new THREE.Vector3()
      addPanel.group.getWorldPosition(anchorWorld)
      anchorWorld.project(camera)
      const anchor =
        anchorWorld.z < 1
          ? { x: (anchorWorld.x * 0.5 + 0.5) * input.viewWidth, y: (-anchorWorld.y * 0.5 + 0.5) * input.viewHeight }
          : null
      renderer.render(scene, camera)
      return { hands: drawn, presses, anchor, events }
    },
  }
}

export type Hub = ReturnType<typeof createHub>
