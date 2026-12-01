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
export type EarMessage = {
  kind: 'heard' | 'unsure' | 'ready' | 'error'
  text: string
  /** Which phrases matched: a fixed command, or free talk (heard less reliably). */
  list?: 'command' | 'talk'
}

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

/** A web app on the command deck. */
export type DeckApp = {
  id: string
  name: string
  /** A web app: Jarvis switches to its open tab in your browser, or opens it in a new tab. */
  url?: string
  /** Text in the tab's title that finds the open tab. The app's name when missing. */
  tab?: string
  /** An installed Windows app instead, such as "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App". */
  appId?: string
  /** Tile glow, as a CSS colour. */
  color?: string
  /** Other words people may say for it. */
  also?: string[]
}

/** A project on the command deck: its folder, and optionally a start script inside it. */
export type DeckProject = {
  id: string
  name: string
  folder: string
  /** File name of a .bat (or similar) in the folder that starts it. */
  start?: string
  /** One line about it, shown under the name and told to Nova. */
  about?: string
  color?: string
  also?: string[]
}

export type DeckFile = {
  /** Your browser (Brave, Chrome or Edge), where web apps' tabs are found. Edge is used when missing. */
  browser?: string
  apps: DeckApp[]
  projects: DeckProject[]
}

/** What the screen and the voice listener know about a deck item. Paths stay in the main process. */
export type DeckItem = {
  id: string
  name: string
  group: 'app' | 'project'
  color?: string
  also?: string[]
  about?: string
  /** A project with a start script: opening it runs the project. */
  starts?: boolean
}
