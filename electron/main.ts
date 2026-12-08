import { execFile, spawn, type ChildProcess } from 'child_process'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  protocol,
  session,
  screen,
} from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { plain } from '../src/desktop'
import { cardUvToWindowPixel } from '../src/input-map'
import { SITES } from '../src/sites'
import { commandSentences, setLaunchables } from '../src/voice-commands'
import { deckItems, launchItem, loadDeck, openFolder } from './deck'
import { isNoise, transcribe, vocabulary, whisperReady } from './whisper'
import { createHash } from 'crypto'
import { askNova, speak, type NovaContext } from './nova'
import type {
  AppConfig,
  AssetUrls,
  AvatarEntry,
  DesktopPointer,
  EarMessage,
  HubApp,
  HubFile,
  HubPose,
  InstalledApp,
  KeyStroke,
  OpenedWindow,
  PointerAction,
} from '../src/types'
import {
  closeWindow,
  focusWindow,
  frameRect,
  hideCursor,
  hwndIdFromBuffer,
  listWindows,
  placeWindow,
  raiseUnderTopmost,
  restoreWindow,
  sendKey,
  sendMouse,
  setTopmost,
  showCursor,
  unminimizeWindow,
  windowAlive,
  windowRect,
  type WindowInfo,
  type WindowRect,
} from './win32'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'jarvis',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
      bypassCSP: true,
    },
  },
])

/** Read keys from the .env file next to the app. Values already set in the environment win. */
function loadEnv(): void {
  const file = path.join(__dirname, '..', '.env')
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}
loadEnv()

/** Everything printed also goes to jarvis.log next to the app, fresh each run, to look at afterwards. */
function logToFile(): void {
  const file = path.join(__dirname, '..', 'jarvis.log')
  try {
    fs.writeFileSync(file, `Jarvis started ${new Date().toISOString()}\n`)
  } catch {
    return
  }
  const write = (args: unknown[]): void => {
    const line = args.map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.stack ?? arg.message : JSON.stringify(arg))).join(' ')
    try {
      fs.appendFileSync(file, `${new Date().toTimeString().slice(0, 8)} ${line}\n`)
    } catch {
      /* logging must never stop the app */
    }
  }
  const log = console.log.bind(console)
  const error = console.error.bind(console)
  console.log = (...args: unknown[]) => {
    log(...args)
    write(args)
  }
  console.error = (...args: unknown[]) => {
    error(...args)
    write(args)
  }
}
logToFile()

const smoke = process.env.JARVIS_SMOKE === '1'
const inputSmoke = process.env.JARVIS_INPUT_SMOKE === '1'
const windowed = smoke || inputSmoke
/** A test line that is handled as if the voice listener had heard it. */
const smokeSay = smoke ? (process.env.JARVIS_SMOKE_SAY ?? '').trim() : ''
/** Test pinches as "x,y;x,y" in page pixels, pressed one second apart after the test line. */
const smokeTaps = smoke
  ? (process.env.JARVIS_SMOKE_TAPS ?? '')
      .split(';')
      .map((pair) => pair.split(',').map(Number))
      .filter((pair) => pair.length === 2 && pair.every(Number.isFinite))
  : []
/** Test scrolls as "x,y,dy;..." in page pixels, one second apart after the taps. */
const smokeScrolls = smoke
  ? (process.env.JARVIS_SMOKE_SCROLLS ?? '')
      .split(';')
      .map((item) => item.split(',').map(Number))
      .filter((item) => item.length === 3 && item.every(Number.isFinite))
  : []
/** Text text typed into the last clicked app after the taps and scrolls. */
const smokeType = smoke ? (process.env.JARVIS_SMOKE_TYPE ?? '') : ''
/** How long a test run stays open. */
const smokeMs = Number(process.env.JARVIS_SMOKE_MS) || (smokeSay ? 34000 : 18000)

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
]

let mainWindow: BrowserWindow | null = null
let lyraEar: ChildProcess | null = null
let pendingSourceId: string | null = null
let engaged = false
let restoreTimer: NodeJS.Timeout | null = null
let apps: AppConfig[] = []
/** Real windows that are shown inside Jarvis. */
const attached = new Set<string>()
/** True between a pinch down and its release inside an app. */
let buttonHeld = false
let quitting = false

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function loadApps(): AppConfig[] {
  const file = path.join(app.getAppPath(), 'apps.json')
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { apps: AppConfig[] }
  return parsed.apps.map((entry) => {
    if (fs.existsSync(entry.exe)) return entry
    if (entry.id !== 'edge') return entry
    const found = EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate))
    if (!found) return entry
    const chrome = found.toLowerCase().includes('chrome')
    return {
      ...entry,
      exe: found,
      name: chrome ? 'Chrome' : 'Edge',
      titleIncludes: chrome ? 'Chrome' : 'Edge',
    }
  })
}

function hubFile(): string {
  return path.join(app.getAppPath(), 'hub.json')
}

function isPose(value: unknown): value is HubPose {
  if (!value || typeof value !== 'object') return false
  const pose = value as HubPose
  return [pose.x, pose.y, pose.z, pose.rotY].every((item) => typeof item === 'number' && Number.isFinite(item))
}

function isHubApp(value: unknown): value is HubApp {
  if (!value || typeof value !== 'object') return false
  const entry = value as HubApp
  return (
    typeof entry.id === 'string' &&
    typeof entry.name === 'string' &&
    typeof entry.exe === 'string' &&
    Array.isArray(entry.args) &&
    entry.args.every((arg) => typeof arg === 'string') &&
    typeof entry.titleIncludes === 'string' &&
    isPose(entry)
  )
}

function slot(index: number, count: number): HubPose {
  const gap = 2.35
  const x = count <= 1 ? 0 : (index - (count - 1) / 2) * gap
  return {
    x: Math.max(-5.2, Math.min(5.2, x)),
    y: 0.35,
    z: 0,
    rotY: -x * 0.12,
  }
}

function seedHub(): HubFile {
  return {
    apps: apps.map((entry, index) => ({ ...entry, ...slot(index, apps.length) })),
    add: { x: 0, y: -1.2, z: 0.35, rotY: 0 },
    camera: { yaw: 0, pitch: 0.18, radius: 4.8 },
  }
}

function loadHub(): HubFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(hubFile(), 'utf8')) as Partial<HubFile>
    const entries = Array.isArray(parsed.apps) ? parsed.apps.filter(isHubApp) : []
    if (!entries.length && !isPose(parsed.add)) return seedHub()
    return {
      apps: entries,
      add: isPose(parsed.add) ? parsed.add : seedHub().add,
      camera:
        parsed.camera &&
        [parsed.camera.yaw, parsed.camera.pitch, parsed.camera.radius].every((item) => typeof item === 'number' && Number.isFinite(item))
          ? parsed.camera
          : seedHub().camera,
    }
  } catch {
    const seeded = seedHub()
    saveHub(seeded)
    return seeded
  }
}

function saveHub(file: HubFile): void {
  const clean: HubFile = {
    apps: (file.apps ?? []).filter(isHubApp),
    add: isPose(file.add) ? file.add : seedHub().add,
    camera:
      file.camera &&
      [file.camera.yaw, file.camera.pitch, file.camera.radius].every((item) => typeof item === 'number' && Number.isFinite(item))
        ? file.camera
        : seedHub().camera,
  }
  fs.writeFileSync(hubFile(), JSON.stringify(clean, null, 2))
}

function coverScreen(win: BrowserWindow): void {
  const display = screen.getPrimaryDisplay()
  win.setBounds(display.bounds)
  win.setAlwaysOnTop(true, 'screen-saver')
}

async function pickApp(): Promise<AppConfig | null> {
  if (!mainWindow) return null
  mainWindow.setAlwaysOnTop(false)
  try {
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: 'Add an app',
      filters: [{ name: 'Programs', extensions: ['exe'] }],
      properties: ['openFile'],
    })
    if (chosen.canceled || !chosen.filePaths[0]) return null
    const exe = chosen.filePaths[0]
    const name = path.basename(exe, path.extname(exe))
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'
    return {
      id: `${slug}-${Date.now().toString(36)}`,
      name,
      exe,
      args: [],
      titleIncludes: name,
    }
  } finally {
    if (mainWindow && !windowed) coverScreen(mainWindow)
    else mainWindow?.setAlwaysOnTop(true, 'screen-saver')
  }
}

function splitArgs(value: string): string[] {
  const args: string[] = []
  for (const match of value.matchAll(/"([^"]*)"|(\S+)/g)) args.push(match[1] ?? match[2] ?? '')
  return args.filter((item) => item.length > 0)
}

function builtinPrograms(): InstalledApp[] {
  const candidates = [
    { name: 'Notepad', exe: 'C:\\Windows\\System32\\notepad.exe' },
    { name: 'Paint', exe: 'C:\\Windows\\System32\\mspaint.exe' },
    { name: 'Calculator', exe: 'C:\\Windows\\System32\\calc.exe' },
    { name: 'File Explorer', exe: 'C:\\Windows\\explorer.exe' },
  ]
  return candidates.filter((item) => fs.existsSync(item.exe)).map((item) => ({ ...item, args: [] }))
}

function scanStartMenu(): Promise<InstalledApp[]> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$shell = New-Object -ComObject WScript.Shell
$roots = @(
  [Environment]::GetFolderPath('CommonPrograms'),
  [Environment]::GetFolderPath('Programs')
)
$seen = @{}
$rows = foreach ($root in $roots) {
  if (-not (Test-Path $root)) { continue }
  Get-ChildItem -Path $root -Filter *.lnk -Recurse | ForEach-Object {
    $s = $shell.CreateShortcut($_.FullName)
    $exe = [string]$s.TargetPath
    if ($exe -notmatch '(?i)\\.exe$') { return }
    $key = $exe.ToLower()
    if ($seen.ContainsKey($key)) { return }
    $seen[$key] = $true
    $name = $_.BaseName
    if ($name -match '(?i)uninstall|readme|help|website|documentation|license') { return }
    [PSCustomObject]@{ name = $name; exe = $exe; args = [string]$s.Arguments }
  }
}
if ($rows) { $rows | ConvertTo-Json -Compress }
`
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error || !stdout.trim()) {
          resolve([])
          return
        }
        try {
          const parsed = JSON.parse(stdout) as { name?: string; exe?: string; args?: string } | { name?: string; exe?: string; args?: string }[]
          const rows = Array.isArray(parsed) ? parsed : [parsed]
          resolve(
            rows.flatMap((row) => {
              if (!row.exe || !row.name) return []
              return [{ name: row.name, exe: row.exe, args: splitArgs(row.args ?? '') }]
            }),
          )
        } catch {
          resolve([])
        }
      },
    )
  })
}

let programScan: Promise<InstalledApp[]> | null = null

function listPrograms(): Promise<InstalledApp[]> {
  programScan ??= scanStartMenu().then((scanned) => {
    const merged: InstalledApp[] = []
    const seen = new Set<string>()
    const seeded = apps.map((item) => ({ name: item.name, exe: item.exe, args: item.args }))
    for (const item of [...seeded, ...builtinPrograms(), ...scanned]) {
      const key = item.exe.toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      merged.push(item)
    }
    merged.sort((a, b) => a.name.localeCompare(b.name))
    return merged
  })
  return programScan
}

/** The browser that web pages open in. */
function browserApp(): AppConfig | null {
  const known = apps.find((entry) => entry.id === 'edge' && fs.existsSync(entry.exe))
  const exe = known?.exe ?? EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate))
  if (!exe) return null
  const chrome = exe.toLowerCase().includes('chrome')
  return {
    id: 'browser',
    name: chrome ? 'Chrome' : 'Edge',
    exe,
    // A covered browser window stops drawing unless these are set.
    args: ['--new-window', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    titleIncludes: chrome ? 'Chrome' : 'Edge',
  }
}

const ROCKETBOX_ROOT = 'D:\\microsoft avatar and animations'

function rocketboxUrl(absPath: string): string {
  const rel = path.relative(ROCKETBOX_ROOT, absPath).split(path.sep).map(encodeURIComponent).join('/')
  return `jarvis://rocketbox/${rel}`
}

function scanAvatarGroup(group: string, dir: string, out: AvatarEntry[]): void {
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir)) {
    const folder = path.join(dir, name)
    if (!fs.statSync(folder).isDirectory()) continue
    const preview = path.join(folder, `${name}.png`)
    const model = path.join(folder, 'Export', `${name}.fbx`)
    if (!fs.existsSync(preview) || !fs.existsSync(model)) continue
    const resource = folder.endsWith(path.sep) ? folder : folder + path.sep
    out.push({
      id: `${group}/${name}`,
      name: name.replace(/_/g, ' '),
      group,
      previewUrl: rocketboxUrl(preview),
      modelUrl: rocketboxUrl(model),
      resourceUrl: rocketboxUrl(resource).replace(/\/?$/, '/'),
    })
  }
}

function listAvatars(): AvatarEntry[] {
  const out: AvatarEntry[] = []
  scanAvatarGroup('Adults', path.join(ROCKETBOX_ROOT, 'Assets', 'Avatars', 'Adults'), out)
  scanAvatarGroup('Children', path.join(ROCKETBOX_ROOT, 'Assets', 'Avatars', 'Children'), out)
  scanAvatarGroup('Professions', path.join(ROCKETBOX_ROOT, 'Assets', 'Avatars', 'Professions'), out)
  scanAvatarGroup('Animals', path.join(ROCKETBOX_ROOT, 'Assets', 'Animals'), out)
  return out
}

function registerAssets(): void {
  const root = app.getAppPath()
  const roots: Record<string, string> = {
    wasm: path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'),
    model: path.join(root, 'models'),
    rocketbox: ROCKETBOX_ROOT,
  }
  protocol.handle('jarvis', async (request) => {
    const url = new URL(request.url)
    const base = roots[url.hostname]
    if (!base) return new Response('not found', { status: 404 })
    const rel = decodeURIComponent(url.pathname).replace(/^[/\\]+/, '')
    const file = path.resolve(base, rel)
    const resolvedBase = path.resolve(base).toLowerCase()
    const resolvedFile = file.toLowerCase()
    if (resolvedFile !== resolvedBase && !resolvedFile.startsWith(resolvedBase + path.sep)) {
      return new Response('forbidden', { status: 403 })
    }
    try {
      const data = await fs.promises.readFile(file)
      const ext = path.extname(file).toLowerCase()
      const type =
        ext === '.wasm'
          ? 'application/wasm'
          : ext === '.js'
            ? 'text/javascript'
            : ext === '.png'
              ? 'image/png'
              : ext === '.jpg' || ext === '.jpeg'
                ? 'image/jpeg'
                : ext === '.tga'
                  ? 'image/x-tga'
                  : ext === '.fbx'
                    ? 'application/octet-stream'
                    : 'application/octet-stream'
      return new Response(new Uint8Array(data), {
        headers: {
          'Content-Type': type,
          'Access-Control-Allow-Origin': '*',
        },
      })
    } catch (error) {
      console.error('[jarvis] missing asset', request.url, error)
      return new Response('missing', { status: 404 })
    }
  })
}

function hudId(): string {
  if (!mainWindow) throw new Error('window is not open')
  return hwndIdFromBuffer(mainWindow.getNativeWindowHandle())
}

function disengage(): void {
  if (restoreTimer) {
    clearTimeout(restoreTimer)
    restoreTimer = null
  }
  buttonHeld = false
  if (!engaged) return
  engaged = false
  try {
    const hud = hudId()
    mainWindow?.setIgnoreMouseEvents(false)
    if (!windowed) setTopmost(hud)
    focusWindow(hud)
    showCursor()
  } catch (error) {
    console.error('disengage failed', error)
    showCursor()
  }
}

function engage(hwnd: string): void {
  if (restoreTimer) {
    clearTimeout(restoreTimer)
    restoreTimer = null
  }
  if (engaged) return
  const hud = hudId()
  // Lets clicks fall through Jarvis to the app behind it. Electron sets both window
  // styles this needs; setting only one of them leaves Jarvis swallowing the click.
  mainWindow?.setIgnoreMouseEvents(true)
  hideCursor()
  raiseUnderTopmost(hwnd)
  focusWindow(hwnd)
  if (!windowed) setTopmost(hud)
  engaged = true
}

function scheduleDisengage(ms = 220): void {
  if (restoreTimer) clearTimeout(restoreTimer)
  restoreTimer = setTimeout(() => {
    restoreTimer = null
    disengage()
  }, ms)
}

async function handleKey(stroke: KeyStroke): Promise<void> {
  if (!windowAlive(stroke.hwnd)) throw new Error('window is gone')
  engage(stroke.hwnd)
  const sent = sendKey({
    text: stroke.text,
    vk: stroke.vk,
    down: stroke.down,
    extended: stroke.extended,
  })
  if (sent !== 1) throw new Error(`key event was rejected (${sent})`)
  // Keep the app focused long enough for the next letter of a typed word.
  scheduleDisengage(1800)
}

/**
 * Find the window an app just opened.
 * First choice is a new window with the app's name in its title. An app that was
 * already running shows no new window, so `reuse` allows its existing one. Some apps
 * leave their name out of the title, so the largest new window is the last choice.
 */
async function waitForNewWindow(before: Set<string>, titleIncludes: string, timeoutMs: number, reuse: boolean) {
  const needle = titleIncludes.toLowerCase()
  const start = Date.now()
  const free = (win: WindowInfo): boolean => win.title !== 'Jarvis' && !attached.has(win.hwnd)
  const named = (win: WindowInfo): boolean => win.title.toLowerCase().includes(needle)
  while (Date.now() - start < timeoutMs) {
    const waited = Date.now() - start
    const windows = listWindows().filter(free)
    const fresh = windows.filter((win) => !before.has(win.hwnd) && !win.iconic && win.width > 40 && win.height > 40)
    const match = fresh.find(named)
    if (match) return match
    if (reuse && waited > 2500) {
      const running = windows.find((win) => before.has(win.hwnd) && named(win))
      if (running) return running
    }
    if (waited > 5000) {
      const largest = fresh
        .filter((win) => win.width > 240 && win.height > 160)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0]
      if (largest) return largest
    }
    await delay(200)
  }
  return null
}

/**
 * Put a real window on the main screen, where injected clicks can reach it.
 * A width and height, in screen pixels, also resize the part a person can see.
 */
function settle(hwnd: string, width?: number, height?: number): WindowRect {
  const display = screen.getPrimaryDisplay()
  const scale = display.scaleFactor || 1
  const area = {
    left: Math.round(display.workArea.x * scale),
    top: Math.round(display.workArea.y * scale),
    width: Math.round(display.workArea.width * scale),
    height: Math.round(display.workArea.height * scale),
  }
  restoreWindow(hwnd)
  const outer = windowRect(hwnd)
  const frame = frameRect(hwnd)
  const padLeft = Math.max(0, frame.left - outer.left)
  const padTop = Math.max(0, frame.top - outer.top)
  const padWidth = Math.max(0, outer.width - frame.width)
  const padHeight = Math.max(0, outer.height - frame.height)
  const wide = Math.max(200, Math.min(area.width, Math.round(width ?? frame.width)))
  const tall = Math.max(160, Math.min(area.height, Math.round(height ?? frame.height)))
  const left = area.left + Math.round((area.width - wide) / 2)
  const top = area.top + Math.round((area.height - tall) / 2)
  placeWindow(hwnd, left - padLeft, top - padTop, wide + padWidth, tall + padHeight)
  return frameRect(hwnd)
}

/** Resize a real window to match its Jarvis window. Sizes are in page pixels. */
async function fitApp(hwnd: string, width: number, height: number): Promise<{ width: number; height: number }> {
  if (!windowAlive(hwnd)) throw new Error('window is gone')
  const scale = screen.getPrimaryDisplay().scaleFactor || 1
  settle(hwnd, width * scale, height * scale)
  await delay(120)
  const rect = frameRect(hwnd)
  return { width: rect.width / scale, height: rect.height / scale }
}

async function captureSource(hwnd: string, title: string) {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: false,
  })
  const byHandle = sources.find((source) => source.id.split(':')[1] === hwnd)
  if (byHandle) return byHandle
  const wanted = title.toLowerCase()
  return (
    sources.find((source) => source.name.toLowerCase() === wanted) ??
    sources.find((source) => source.name.toLowerCase().includes(wanted.slice(0, 24)) && source.name !== 'Jarvis')
  )
}

async function openApp(idOrConfig: string | AppConfig): Promise<OpenedWindow> {
  const entry = typeof idOrConfig === 'string' ? apps.find((appConfig) => appConfig.id === idOrConfig) : idOrConfig
  if (!entry) throw new Error(`Unknown app ${typeof idOrConfig === 'string' ? idOrConfig : 'request'}`)
  if (!fs.existsSync(entry.exe)) throw new Error(`Could not find ${entry.name}`)
  for (const hwnd of attached) if (!windowAlive(hwnd)) attached.delete(hwnd)
  const before = new Set(listWindows().map((win) => win.hwnd))
  const child = spawn(entry.exe, entry.args, { detached: true, stdio: 'ignore' })
  child.on('error', (error) => console.error(`could not start ${entry.name}`, error))
  child.unref()
  const found = await waitForNewWindow(before, entry.titleIncludes, 12000, entry.args.length === 0)
  if (!found) throw new Error(`${entry.name} opened, but its window did not appear`)
  attached.add(found.hwnd)
  await delay(300)
  let rect: WindowRect
  try {
    rect = settle(found.hwnd)
  } catch (error) {
    attached.delete(found.hwnd)
    throw error
  }
  const source = await captureSource(found.hwnd, found.title)
  if (!source) {
    attached.delete(found.hwnd)
    throw new Error(`${entry.name} opened, but its window could not be captured`)
  }
  console.log(`[open] ${found.title}: ${rect.width}x${rect.height} at ${rect.left},${rect.top}`)
  return {
    appId: entry.id,
    hwnd: found.hwnd,
    title: found.title,
    sourceId: source.id,
    width: rect.width,
    height: rect.height,
  }
}

async function handlePointer(message: PointerAction): Promise<void> {
  if (!windowAlive(message.hwnd)) throw new Error('window is gone')
  const rect = frameRect(message.hwnd)
  const pixel = cardUvToWindowPixel(message.u, message.v, rect.width, rect.height)
  const screenX = rect.left + pixel.x
  const screenY = rect.top + pixel.y
  if (message.action === 'down') {
    engage(message.hwnd)
    assertSent(sendMouse(screenX, screenY, 'down'))
    buttonHeld = true
    return
  }
  if (message.action === 'move') {
    if (!engaged) engage(message.hwnd)
    assertSent(sendMouse(screenX, screenY, 'move'))
    // A held drag keeps the app in front until the release arrives.
    if (!buttonHeld) scheduleDisengage()
    return
  }
  if (message.action === 'up') {
    if (!engaged) engage(message.hwnd)
    assertSent(sendMouse(screenX, screenY, 'up'))
    disengage()
    return
  }
  engage(message.hwnd)
  const notches = Math.round((message.delta ?? 0) / 28)
  if (notches !== 0) {
    const wheel = Math.max(-8, Math.min(8, notches))
    assertSent(sendMouse(screenX, screenY, 'wheel', -wheel * 120))
  }
  scheduleDisengage()
}

function assertSent(sent: number): void {
  if (sent !== 1) throw new Error(`mouse event was rejected (${sent})`)
}

function handToScreen(u: number, v: number): { x: number; y: number } {
  const area = screen.getPrimaryDisplay().bounds
  const inset = 0.12
  const span = 1 - inset * 2
  const x = Math.max(0, Math.min(1, (u - inset) / span))
  const y = Math.max(0, Math.min(1, (v - inset) / span))
  return {
    x: Math.round(area.x + x * Math.max(1, area.width - 1)),
    y: Math.round(area.y + y * Math.max(1, area.height - 1)),
  }
}

function handleDesktopPointer(message: DesktopPointer): void {
  const point = handToScreen(message.u, message.v)
  if (message.action === 'scroll') {
    const notches = Math.round((message.delta ?? 0) / 28)
    if (notches === 0) return
    const wheel = Math.max(-8, Math.min(8, notches))
    sendMouse(point.x, point.y, 'wheel', -wheel * 120)
    return
  }
  const kind = message.action === 'down' ? 'down' : message.action === 'up' ? 'up' : 'move'
  sendMouse(point.x, point.y, kind)
}

function createWindow(): void {
  const display = screen.getPrimaryDisplay()
  const win = new BrowserWindow({
    x: windowed ? display.bounds.x + 40 : display.bounds.x,
    y: windowed ? display.bounds.y + 40 : display.bounds.y,
    width: windowed ? 1100 : display.bounds.width,
    height: windowed ? 700 : display.bounds.height,
    frame: false,
    transparent: !windowed,
    thickFrame: false,
    hasShadow: false,
    roundedCorners: false,
    fullscreenable: false,
    resizable: windowed,
    movable: windowed,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    focusable: true,
    skipTaskbar: !windowed,
    backgroundColor: windowed ? '#101418' : '#00000000',
    autoHideMenuBar: true,
    title: 'Jarvis',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  })
  mainWindow = win
  win.removeMenu()
  win.setMenuBarVisibility(false)
  const place = (): void => {
    if (windowed) win.setAlwaysOnTop(true, 'screen-saver')
    else coverScreen(win)
  }
  place()
  win.once('ready-to-show', place)
  win.webContents.on('console-message', (_event, _level, message) => {
    console.log(`[hud] ${message}`)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('page failed', code, description)
  })
  void win.loadFile(path.join(__dirname, 'index.html'))
  win.on('closed', () => {
    mainWindow = null
  })
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

app.whenReady().then(() => {
  apps = loadApps()
  registerAssets()
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'media' || permission === 'display-capture')
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => {
    return permission === 'media'
  })
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    void desktopCapturer
      .getSources({ types: ['window', 'screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false })
      .then((sources) => {
        const source = sources.find((item) => item.id === pendingSourceId) ?? sources[0]
        if (!source) {
          callback({})
          return
        }
        callback({ video: { id: source.id, name: source.name } })
      })
      .catch((error) => {
        console.error(error)
        callback({})
      })
  }, { useSystemPicker: false })

  const assets: AssetUrls = {
    wasmUrl: 'jarvis://wasm/',
    faceModelUrl: 'jarvis://model/face_landmarker.task',
    handModelUrl: 'jarvis://model/hand_landmarker.task',
  }

  ipcMain.handle('assets', () => assets)
  ipcMain.handle('list-avatars', () => listAvatars())
  ipcMain.handle('list-apps', () => apps)
  ipcMain.handle('open-app', async (_event, payload: string | AppConfig) => {
    const opened = await openApp(payload)
    // The new app takes the keyboard. Give it back so the search and voice boxes can be typed in.
    try {
      focusWindow(hudId())
    } catch (error) {
      console.error('refocus failed', error)
    }
    return opened
  })
  ipcMain.handle('fit-app', (_event, payload: { hwnd: string; width: number; height: number }) =>
    fitApp(payload.hwnd, payload.width, payload.height),
  )
  ipcMain.handle('browser', () => browserApp())
  ipcMain.handle('load-hub', () => loadHub())
  ipcMain.handle('save-hub', (_event, file: HubFile) => {
    saveHub(file)
  })
  ipcMain.handle('list-programs', () => listPrograms())
  ipcMain.handle('pick-app', () => pickApp())
  ipcMain.handle('close-app', (_event, hwnd: string) => {
    attached.delete(hwnd)
    closeWindow(hwnd)
  })
  ipcMain.handle('prepare-capture', (_event, sourceId: string) => {
    pendingSourceId = sourceId
  })
  ipcMain.handle('window-frame', async (_event, sourceId: string) => {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 960, height: 540 },
      fetchWindowIcons: false,
    })
    const source = sources.find((item) => item.id === sourceId)
    if (!source || source.thumbnail.isEmpty()) return null
    return source.thumbnail.toDataURL()
  })
  ipcMain.handle('pointer', async (_event, message: PointerAction) => {
    try {
      await handlePointer(message)
    } catch (error) {
      disengage()
      throw error
    }
  })
  ipcMain.handle('key', async (_event, stroke: KeyStroke) => {
    try {
      await handleKey(stroke)
    } catch (error) {
      disengage()
      throw error
    }
  })
  ipcMain.handle('desktop-pointer', (_event, message: DesktopPointer) => {
    handleDesktopPointer(message)
  })
  ipcMain.handle('quit', () => saveThenQuit())

  // The command deck: apps and projects. Re-read on each request, so edits to deck.json show up.
  ipcMain.handle('deck-items', () => deckItems(loadDeck(app.getAppPath())))
  ipcMain.handle('deck-launch', async (_event, id: string) => {
    const result = await launchItem(
      loadDeck(app.getAppPath()),
      String(id),
      browserApp()?.exe ?? null,
      path.join(app.getAppPath(), 'scripts'),
    )
    console.log(`[deck] ${id}: ${result.text}`)
    if (result.hwnd) {
      // The browser window with that tab comes to the front. Jarvis is the foreground app, so Windows allows it.
      try {
        unminimizeWindow(result.hwnd)
        focusWindow(result.hwnd)
      } catch (error) {
        console.log(`[deck] could not bring the browser forward: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    // Step aside so the app or project is not hidden behind the full-screen workshop.
    if (result.ok) setTimeout(stepAside, 700)
    return result
  })
  ipcMain.handle('deck-folder', async (_event, id: string) => {
    const result = await openFolder(loadDeck(app.getAppPath()), String(id))
    console.log(`[deck] folder ${id}: ${result.text}`)
    if (result.ok) setTimeout(stepAside, 700)
    return result
  })
  // Whisper: an accurate transcript of one spoken sentence. Null when there is no key or nothing was said.
  ipcMain.handle('whisper-ready', () => whisperReady())
  ipcMain.handle('transcribe', async (_event, wav: ArrayBuffer) => {
    if (!whisperReady()) return null
    const started = Date.now()
    try {
      const text = await transcribe(wav, vocabulary(deckItems(loadDeck(app.getAppPath()))))
      console.log(`[whisper] ${Date.now() - started} ms: ${text}`)
      return isNoise(text) ? null : text
    } catch (error) {
      console.log(`[whisper] failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  })
  // CPU and memory use, 0–1, for the helmet's status readout.
  let cpuBefore = os.cpus().map((cpu) => cpu.times)
  ipcMain.handle('system-stats', () => {
    const now = os.cpus().map((cpu) => cpu.times)
    let busy = 0
    let total = 0
    now.forEach((times, i) => {
      const before = cpuBefore[i] ?? times
      const spent = (key: keyof typeof times): number => times[key] - before[key]
      const all = spent('user') + spent('nice') + spent('sys') + spent('idle') + spent('irq')
      total += all
      busy += all - spent('idle')
    })
    cpuBefore = now
    return { cpu: total > 0 ? busy / total : null, mem: 1 - os.freemem() / os.totalmem() }
  })
  ipcMain.handle('step-aside', () => stepAside())
  ipcMain.handle('come-back', () => comeBack())
  ipcMain.handle('nova-ask', async (_event, payload: { text: string; context: NovaContext; image?: string }) => {
    console.log(`[nova] asked: ${payload.text}${payload.image ? ' (with a camera picture)' : ''}`)
    const answer = await askNova(payload.text, payload.context, payload.image)
    console.log(`[nova] replied: ${answer.reply}${answer.voiceError ? ` (voice failed: ${answer.voiceError})` : ''}`)
    return answer
  })

  // Short spoken lines, made once in Nova's voice and kept on disk, so they cost nothing after the first time.
  ipcMain.handle('nova-say', async (_event, text: string) => {
    const voice = process.env.FISH_VOICE_NOVA
    if (!voice || !process.env.FISH_API_KEY) return null
    const dir = path.join(app.getAppPath(), 'voice-cache')
    const file = path.join(dir, `${createHash('sha1').update(`${voice}|${text}`).digest('hex').slice(0, 16)}.mp3`)
    if (fs.existsSync(file)) return fs.readFileSync(file).toString('base64')
    try {
      const audio = await speak(text)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(file, Buffer.from(audio, 'base64'))
      console.log(`[nova] new voice line cached: ${text}`)
      return audio
    } catch (error) {
      console.log(`[nova] voice line failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  })

  // The holograms on the table, kept between runs.
  const tableFile = path.join(app.getAppPath(), 'table.json')
  ipcMain.handle('load-table', () => {
    try {
      return fs.existsSync(tableFile) ? JSON.parse(fs.readFileSync(tableFile, 'utf8')) : null
    } catch {
      return null
    }
  })
  ipcMain.handle('save-table', (_event, table: unknown) => {
    fs.writeFileSync(tableFile, JSON.stringify(table))
  })


  ipcMain.on('log', (_event, message: string) => {
    console.log(`[hud] ${message}`)
  })

  if (!inputSmoke) {
    globalShortcut.register('Escape', () => void saveThenQuit())
    // Brings Jarvis back after it stepped aside for an app, or sends it aside.
    globalShortcut.register('Control+Alt+J', () => (hidden ? comeBack() : stepAside()))
  }

  createWindow()
  // Nova listens for voice commands. Tests skip the microphone.
  if (!windowed && process.env.JARVIS_VOICE !== '0') void startNovaEar()

  if (smoke) {
    if (smokeSay) setTimeout(() => tellEar({ kind: 'heard', text: smokeSay }), 9000)
    smokeTaps.forEach(([x, y], index) => {
      setTimeout(() => {
        console.log(`tap ${x},${y}`)
        void mainWindow?.webContents.executeJavaScript(`window.jarvisTap(${x}, ${y})`).catch((error) => console.error(error))
      }, 20000 + index * 1000)
    })
    smokeScrolls.forEach(([x, y, dy], index) => {
      setTimeout(() => {
        console.log(`scroll ${x},${y},${dy}`)
        void mainWindow?.webContents
          .executeJavaScript(`window.jarvisScroll(${x}, ${y}, ${dy})`)
          .catch((error) => console.error(error))
      }, 20000 + smokeTaps.length * 1000 + index * 500)
    })
    if (smokeType) {
      const after = 20000 + smokeTaps.length * 1000 + smokeScrolls.length * 500 + 400
      setTimeout(() => {
        console.log(`type ${smokeType}`)
        void mainWindow?.webContents
          .executeJavaScript(`window.jarvisType(${JSON.stringify(smokeType)})`)
          .catch((error) => console.error(error))
      }, after)
    }
    // JARVIS_SMOKE_SHOT=path saves a picture of the window just before the test ends.
    const shot = process.env.JARVIS_SMOKE_SHOT
    if (shot) {
      setTimeout(() => {
        void mainWindow?.webContents
          .capturePage()
          .then((image) => fs.writeFileSync(shot, image.toPNG()))
          .catch((error) => console.error(error))
      }, Math.max(1000, smokeMs - 1500))
    }
    setTimeout(() => {
      for (const hwnd of attached) closeWindow(hwnd)
      void saveThenQuit()
    }, smokeMs)
  }

  if (inputSmoke) {
    setTimeout(() => {
      void (async () => {
        try {
          const opened = await openApp('notepad')
          console.log('opened', opened.title, opened.sourceId, opened.width, opened.height)
          await handlePointer({ hwnd: opened.hwnd, action: 'down', u: 0.5, v: 0.5 })
          await handlePointer({ hwnd: opened.hwnd, action: 'up', u: 0.5, v: 0.5 })
          console.log('INPUT_SMOKE_OK')
          closeWindow(opened.hwnd)
        } catch (error) {
          console.error('INPUT_SMOKE_FAIL', error)
          process.exitCode = 1
        } finally {
          app.quit()
        }
      })()
    }, 1200)
  }
})

function tellEar(message: EarMessage): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('lyra-ear', message)
}

/** The names the voice listener should know: web pages, windows on the desk, installed apps. */
async function voiceNames(): Promise<string[]> {
  const names = new Set<string>()
  const add = (value: string): void => {
    const name = plain(value)
    if (name.length >= 2 && name.length <= 40 && /[a-z]/.test(name)) names.add(name)
  }
  for (const site of SITES) {
    add(site.name)
    for (const other of site.also ?? []) add(other)
  }
  for (const entry of loadHub().apps) add(entry.name)
  for (const program of await listPrograms()) add(program.name)
  return [...names].slice(0, 500)
}

async function startLyraEar(): Promise<void> {
  const script = path.join(app.getAppPath(), 'scripts', 'lyra-ear.ps1')
  const namesFile = path.join(os.tmpdir(), 'jarvis-voice-names.txt')
  fs.writeFileSync(namesFile, (await voiceNames()).join('\n'), 'utf8')
  if (quitting) return
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, '-Names', namesFile],
    { windowsHide: true },
  )
  lyraEar = child
  let buffer = ''
  const read = (text: string): void => {
    const line = text.replace(/^\uFEFF/, '').trim()
    if (!line) return
    if (line === 'READY') {
      console.log('[ear] ready')
      tellEar({ kind: 'ready', text: '' })
      return
    }
    if (line.startsWith('ERR ')) {
      console.log(`[ear] ${line}`)
      tellEar({ kind: 'error', text: line.slice(4) })
      return
    }
    console.log(`[ear] ${line}`)
    const heard = line.match(/^HEARD \S+ (.+)$/)
    if (heard) tellEar({ kind: 'heard', text: heard[1] })
  }
  child.stdout?.on('data', (chunk: Buffer) => {
    const decoded = chunk.length >= 2 && chunk[1] === 0 ? chunk.toString('utf16le') : chunk.toString('utf8')
    buffer += decoded
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    lines.forEach(read)
  })
  child.on('error', (error) => tellEar({ kind: 'error', text: error.message }))
  child.on('exit', () => {
    if (lyraEar === child) lyraEar = null
  })
}

/** Jarvis is out of the way while you use an app; the voice listener keeps running. */
let hidden = false

function stepAside(): void {
  if (!mainWindow || mainWindow.isDestroyed() || hidden || windowed) return
  hidden = true
  // Apps use Escape themselves (YouTube full screen), so it must not quit Jarvis meanwhile.
  globalShortcut.unregister('Escape')
  mainWindow.setAlwaysOnTop(false)
  mainWindow.hide()
  mainWindow.webContents.send('visibility', false)
  console.log('[deck] stepped aside')
}

function comeBack(): void {
  if (!mainWindow || mainWindow.isDestroyed() || !hidden) return
  hidden = false
  coverScreen(mainWindow)
  mainWindow.show()
  mainWindow.focus()
  if (!inputSmoke && !globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => void saveThenQuit())
  mainWindow.webContents.send('visibility', true)
  console.log('[deck] back')
}

/** Let the page save the table, then quit. Never waits more than a second. */
let quitStarted = false
async function saveThenQuit(): Promise<void> {
  if (quitStarted) return
  quitStarted = true
  const page = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null
  if (page) {
    await Promise.race([
      page.executeJavaScript('window.jarvisSave ? window.jarvisSave() : null').catch(() => null),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ])
  }
  disengage()
  app.quit()
}

/** Start the speech listener for Nova's quick commands and free talk. */
async function startNovaEar(): Promise<void> {
  const script = path.join(app.getAppPath(), 'scripts', 'nova-ear.ps1')
  const sentencesFile = path.join(os.tmpdir(), 'jarvis-nova-sentences.txt')
  // The listener must know the deck's names to hear "open YouTube" reliably.
  setLaunchables(deckItems(loadDeck(app.getAppPath())))
  fs.writeFileSync(sentencesFile, commandSentences().join('\n'), 'utf8')
  if (quitting) return
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, '-Sentences', sentencesFile],
    { windowsHide: true },
  )
  lyraEar = child
  let buffer = ''
  const read = (text: string): void => {
    const line = text.replace(/^\uFEFF/, '').trim()
    if (!line) return
    console.log(`[ear] ${line}`)
    if (line === 'READY') return tellEar({ kind: 'ready', text: '' })
    if (line.startsWith('ERR ')) return tellEar({ kind: 'error', text: line.slice(4) })
    // HEARD/QUIET <confidence> [<phrase list>] <text>. QUIET is too unclear to act on as it is.
    const match = line.match(/^(HEARD|QUIET) \S+ (?:\[([^\]]+)\] )?(.+)$/)
    if (!match) return
    const list = match[2]?.includes('command') ? 'command' : 'talk'
    tellEar({ kind: match[1] === 'HEARD' ? 'heard' : 'unsure', text: match[3], list })
  }
  child.stdout?.on('data', (chunk: Buffer) => {
    const decoded = chunk.length >= 2 && chunk[1] === 0 ? chunk.toString('utf16le') : chunk.toString('utf8')
    buffer += decoded
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    lines.forEach(read)
  })
  child.on('error', (error) => tellEar({ kind: 'error', text: error.message }))
  child.on('exit', () => {
    if (lyraEar === child) lyraEar = null
  })
}

app.on('will-quit', () => {
  quitting = true
  disengage()
  lyraEar?.kill()
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  app.quit()
})
