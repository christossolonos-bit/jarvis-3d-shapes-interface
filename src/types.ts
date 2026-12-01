export type Point = { x: number; y: number }

export type FaceBox = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type AppConfig = {
  id: string
  name: string
  exe: string
  args: string[]
  titleIncludes: string
  /** A window that is not saved when Jarvis closes, such as a web search. */
  temp?: boolean
}

/** What the voice listener reports to the screen. */
export type EarMessage = { kind: 'heard' | 'unsure' | 'ready' | 'error'; text: string }

export type InstalledApp = {
  name: string
  exe: string
  args: string[]
}

export type HubPose = {
  x: number
  y: number
  z: number
  rotY: number
  scaleX?: number
  scaleY?: number
  w?: number
  h?: number
}

export type HubApp = AppConfig & HubPose

export type HubFile = {
  apps: HubApp[]
  add: HubPose
  camera: { yaw: number; pitch: number; radius: number; x?: number; y?: number; z?: number }
}

export type OpenedWindow = {
  appId: string
  hwnd: string
  title: string
  sourceId: string
  width: number
  height: number
}

export type PointerAction = {
  hwnd: string
  action: 'down' | 'move' | 'up' | 'scroll'
  u: number
  v: number
  delta?: number
}

/** One keyboard stroke for a live app under Jarvis. */
export type KeyStroke = {
  hwnd: string
  text?: string
  vk?: number
  down: boolean
  extended?: boolean
}

export type DesktopPointer = {
  action: 'down' | 'move' | 'up' | 'scroll'
  u: number
  v: number
  delta?: number
}

export type AssetUrls = {
  wasmUrl: string
  faceModelUrl: string
  handModelUrl: string
}

/** One Rocketbox character / animal from the local Microsoft library. */
export type AvatarEntry = {
  id: string
  name: string
  group: string
  /** Portrait preview PNG. */
  previewUrl: string
  /** Main body FBX (not facial). */
  modelUrl: string
  /** Folder URL so FBX relative textures resolve. */
  resourceUrl: string
}
