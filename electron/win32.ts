import * as koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const kernel32 = koffi.load('kernel32.dll')
const dwmapi = koffi.load('dwmapi.dll')

const RECT = koffi.struct('RECT', {
  left: 'long',
  top: 'long',
  right: 'long',
  bottom: 'long',
})

const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'long',
  dy: 'long',
  mouseData: 'uint32_t',
  dwFlags: 'uint32_t',
  time: 'uint32_t',
  dwExtraInfo: 'uintptr_t',
})

const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16_t',
  wScan: 'uint16_t',
  dwFlags: 'uint32_t',
  time: 'uint32_t',
  dwExtraInfo: 'uintptr_t',
})

const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', {
  uMsg: 'uint32_t',
  wParamL: 'uint16_t',
  wParamH: 'uint16_t',
})

const INPUT = koffi.struct('INPUT', {
  type: 'uint32_t',
  u: koffi.union({
    mi: MOUSEINPUT,
    ki: KEYBDINPUT,
    hi: HARDWAREINPUT,
  }),
})

const FindWindowExW = user32.func(
  'void * __stdcall FindWindowExW(void *parent, void *after, str16 cls, str16 title)',
)
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void *hwnd, _Out_ uint16 *buf, int max)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)')
const IsIconic = user32.func('bool __stdcall IsIconic(void *hwnd)')
const IsWindow = user32.func('bool __stdcall IsWindow(void *hwnd)')
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(void *hwnd, _Out_ RECT *rect)')
const GetWindowThreadProcessId = user32.func(
  'uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)',
)
const SetWindowPos = user32.func(
  'bool __stdcall SetWindowPos(void *hwnd, void *insertAfter, int x, int y, int cx, int cy, uint flags)',
)
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hwnd, int index)')
const SetWindowLongPtrW = user32.func(
  'intptr_t __stdcall SetWindowLongPtrW(void *hwnd, int index, intptr_t value)',
)
const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()')
const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()')
const AttachThreadInput = user32.func(
  'bool __stdcall AttachThreadInput(uint32_t from, uint32_t to, bool attach)',
)
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(void *hwnd)')
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void *hwnd)')
const ShowWindow = user32.func('bool __stdcall ShowWindow(void *hwnd, int cmd)')
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)')
const SendInput = user32.func('uint32_t __stdcall SendInput(uint32_t count, INPUT *inputs, int size)')
const PostMessageW = user32.func(
  'bool __stdcall PostMessageW(void *hwnd, uint msg, uintptr wparam, intptr lparam)',
)
const ShowCursor = user32.func('int __stdcall ShowCursor(bool show)')
const IsZoomed = user32.func('bool __stdcall IsZoomed(void *hwnd)')
const DwmGetWindowAttribute = dwmapi.func(
  'long __stdcall DwmGetWindowAttribute(void *hwnd, uint32_t attribute, _Out_ RECT *value, uint32_t size)',
)
const DWMWA_EXTENDED_FRAME_BOUNDS = 9
const SW_RESTORE = 9

const GWL_EXSTYLE = -20
const WS_EX_TRANSPARENT = 0x20n
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020
const SWP_SHOWWINDOW = 0x0040
const MOUSEEVENTF_MOVE = 0x0001
const MOUSEEVENTF_LEFTDOWN = 0x0002
const MOUSEEVENTF_LEFTUP = 0x0004
const MOUSEEVENTF_WHEEL = 0x0800
const MOUSEEVENTF_ABSOLUTE = 0x8000
const MOUSEEVENTF_VIRTUALDESK = 0x4000
const INPUT_KEYBOARD = 1
const KEYEVENTF_EXTENDEDKEY = 0x0001
const KEYEVENTF_KEYUP = 0x0002
const KEYEVENTF_UNICODE = 0x0004
const WM_CLOSE = 0x0010
const SM_XVIRTUALSCREEN = 76
const SM_YVIRTUALSCREEN = 77
const SM_CXVIRTUALSCREEN = 78
const SM_CYVIRTUALSCREEN = 79

const pointerCache = new Map<string, unknown>()

function specialHwnd(value: bigint): unknown {
  const raw = Buffer.alloc(8)
  raw.writeBigInt64LE(value)
  return koffi.decode(raw, 'void *')
}

const HWND_TOP = specialHwnd(0n)
const HWND_TOPMOST = specialHwnd(-1n)

export type WindowInfo = {
  hwnd: string
  title: string
  pid: number
  iconic: boolean
  left: number
  top: number
  width: number
  height: number
}

function remember(hwnd: unknown): string {
  const id = koffi.address(hwnd).toString()
  pointerCache.set(id, hwnd)
  return id
}

function asHwnd(id: string): unknown {
  const cached = pointerCache.get(id)
  if (cached) return cached
  const raw = Buffer.alloc(8)
  raw.writeBigUInt64LE(BigInt(id))
  const decoded = koffi.decode(raw, 'void *')
  pointerCache.set(id, decoded)
  return decoded
}

export function hwndIdFromBuffer(buffer: Buffer): string {
  const id = buffer.readBigUInt64LE(0).toString()
  const raw = Buffer.alloc(8)
  raw.writeBigUInt64LE(BigInt(id))
  pointerCache.set(id, koffi.decode(raw, 'void *'))
  return id
}

function windowTitle(hwnd: unknown): string {
  const buf = Buffer.alloc(1024)
  const length = GetWindowTextW(hwnd, buf, 512) as number
  if (!length) return ''
  return buf.toString('utf16le', 0, length * 2)
}

export function listWindows(): WindowInfo[] {
  const found: WindowInfo[] = []
  let hwnd: unknown = 0
  for (;;) {
    hwnd = FindWindowExW(0, hwnd, null, null)
    if (!hwnd) break
    if (!IsWindowVisible(hwnd)) continue
    const title = windowTitle(hwnd)
    if (!title) continue
    try {
      const pidBox = [0]
      GetWindowThreadProcessId(hwnd, pidBox)
      const rect: { left?: number; top?: number; right?: number; bottom?: number } = {}
      if (!GetWindowRect(hwnd, rect)) continue
      const left = rect.left ?? 0
      const top = rect.top ?? 0
      const right = rect.right ?? left
      const bottom = rect.bottom ?? top
      found.push({
        hwnd: remember(hwnd),
        title,
        pid: Number(pidBox[0] ?? 0),
        iconic: Boolean(IsIconic(hwnd)),
        left,
        top,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
      })
    } catch {
      continue
    }
  }
  return found
}

export type WindowRect = { left: number; top: number; width: number; height: number }

export function windowRect(hwnd: string): WindowRect {
  const rect: { left?: number; top?: number; right?: number; bottom?: number } = {}
  const ok = GetWindowRect(asHwnd(hwnd), rect) as boolean
  if (!ok) throw new Error('window is gone')
  const left = rect.left ?? 0
  const top = rect.top ?? 0
  return {
    left,
    top,
    width: Math.max(1, (rect.right ?? left) - left),
    height: Math.max(1, (rect.bottom ?? top) - top),
  }
}

/**
 * The part of a window a person can see. `windowRect` also counts the invisible
 * resize border Windows adds around most windows, which a captured picture leaves out.
 */
export function frameRect(hwnd: string): WindowRect {
  try {
    const rect: { left?: number; top?: number; right?: number; bottom?: number } = {}
    const result = DwmGetWindowAttribute(asHwnd(hwnd), DWMWA_EXTENDED_FRAME_BOUNDS, rect, koffi.sizeof(RECT)) as number
    const left = rect.left ?? 0
    const top = rect.top ?? 0
    const width = (rect.right ?? left) - left
    const height = (rect.bottom ?? top) - top
    if (result === 0 && width > 0 && height > 0) return { left, top, width, height }
  } catch {
    // Fall through to the outer rectangle.
  }
  return windowRect(hwnd)
}

/** Bring a minimized or maximized window back to a normal, sizable window. */
export function restoreWindow(hwnd: string): void {
  const handle = asHwnd(hwnd)
  if (IsIconic(handle) || IsZoomed(handle)) ShowWindow(handle, SW_RESTORE)
}

/** Bring back a minimized window, leaving a maximized one maximized. */
export function unminimizeWindow(hwnd: string): void {
  const handle = asHwnd(hwnd)
  if (IsIconic(handle)) ShowWindow(handle, SW_RESTORE)
}

/** Move and size a window. The numbers are the outer rectangle in screen pixels. */
export function placeWindow(hwnd: string, left: number, top: number, width: number, height: number): void {
  SetWindowPos(asHwnd(hwnd), 0, left, top, width, height, SWP_NOZORDER | SWP_NOACTIVATE)
}

export function windowAlive(hwnd: string): boolean {
  try {
    return Boolean(IsWindow(asHwnd(hwnd)))
  } catch {
    return false
  }
}

function asStyle(value: unknown): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return BigInt(value)
  return 0n
}

export function setClickThrough(hwnd: string, on: boolean): void {
  const handle = asHwnd(hwnd)
  const current = asStyle(GetWindowLongPtrW(handle, GWL_EXSTYLE))
  const next = on ? current | WS_EX_TRANSPARENT : current & ~WS_EX_TRANSPARENT
  SetWindowLongPtrW(handle, GWL_EXSTYLE, next)
  SetWindowPos(
    handle,
    0,
    0,
    0,
    0,
    0,
    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
  )
}

export function setTopmost(hwnd: string): void {
  SetWindowPos(asHwnd(hwnd), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
}

export function raiseUnderTopmost(hwnd: string): void {
  SetWindowPos(asHwnd(hwnd), HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
}

function threadIdOf(hwnd: unknown): number {
  const pidBox = [0]
  return Number(GetWindowThreadProcessId(hwnd, pidBox) ?? 0)
}

export function focusWindow(hwnd: string): void {
  const handle = asHwnd(hwnd)
  const foreground = GetForegroundWindow()
  const ours = Number(GetCurrentThreadId())
  const targetThread = threadIdOf(handle)
  const foregroundThread = foreground ? threadIdOf(foreground) : 0
  const attachForeground = Boolean(
    foreground && foregroundThread && foregroundThread !== ours && AttachThreadInput(ours, foregroundThread, true),
  )
  const attachTarget = Boolean(targetThread && targetThread !== ours && AttachThreadInput(ours, targetThread, true))
  if (!IsWindowVisible(handle) || IsIconic(handle)) ShowWindow(handle, 9)
  BringWindowToTop(handle)
  SetForegroundWindow(handle)
  if (attachTarget) AttachThreadInput(ours, targetThread, false)
  if (attachForeground) AttachThreadInput(ours, foregroundThread, false)
}

function absolutePoint(screenX: number, screenY: number): { x: number; y: number } {
  const originX = GetSystemMetrics(SM_XVIRTUALSCREEN) as number
  const originY = GetSystemMetrics(SM_YVIRTUALSCREEN) as number
  const width = GetSystemMetrics(SM_CXVIRTUALSCREEN) as number
  const height = GetSystemMetrics(SM_CYVIRTUALSCREEN) as number
  const x = Math.round(((screenX - originX) * 65535) / Math.max(1, width - 1))
  const y = Math.round(((screenY - originY) * 65535) / Math.max(1, height - 1))
  return { x: Math.max(0, Math.min(65535, x)), y: Math.max(0, Math.min(65535, y)) }
}

export function sendMouse(screenX: number, screenY: number, kind: 'down' | 'move' | 'up' | 'wheel', wheelDelta = 0): number {
  const point = absolutePoint(screenX, screenY)
  let flags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
  if (kind === 'down') flags |= MOUSEEVENTF_LEFTDOWN
  if (kind === 'up') flags |= MOUSEEVENTF_LEFTUP
  if (kind === 'wheel') flags |= MOUSEEVENTF_WHEEL
  const sent = SendInput(
    1,
    [
      {
        type: 0,
        u: {
          mi: {
            dx: point.x,
            dy: point.y,
            mouseData: wheelDelta >>> 0,
            dwFlags: flags >>> 0,
            time: 0,
            dwExtraInfo: 0,
          },
        },
      },
    ],
    koffi.sizeof(INPUT),
  ) as number
  return sent
}

/** One keyboard stroke into the focused window. Prefer `text` for letters; use `vk` for Enter, arrows, and the like. */
export function sendKey(stroke: { text?: string; vk?: number; down: boolean; extended?: boolean }): number {
  const up = stroke.down ? 0 : KEYEVENTF_KEYUP
  const extended = stroke.extended ? KEYEVENTF_EXTENDEDKEY : 0
  if (stroke.text && stroke.text.length > 0) {
    const code = stroke.text.codePointAt(0) ?? 0
    return SendInput(
      1,
      [
        {
          type: INPUT_KEYBOARD,
          u: {
            ki: {
              wVk: 0,
              wScan: code & 0xffff,
              dwFlags: (KEYEVENTF_UNICODE | up | extended) >>> 0,
              time: 0,
              dwExtraInfo: 0,
            },
          },
        },
      ],
      koffi.sizeof(INPUT),
    ) as number
  }
  if (!stroke.vk) return 0
  return SendInput(
    1,
    [
      {
        type: INPUT_KEYBOARD,
        u: {
          ki: {
            wVk: stroke.vk & 0xffff,
            wScan: 0,
            dwFlags: (up | extended) >>> 0,
            time: 0,
            dwExtraInfo: 0,
          },
        },
      },
    ],
    koffi.sizeof(INPUT),
  ) as number
}

export function closeWindow(hwnd: string): void {
  PostMessageW(asHwnd(hwnd), WM_CLOSE, 0, 0)
}

let cursorHidden = false

export function hideCursor(): void {
  if (cursorHidden) return
  ShowCursor(false)
  cursorHidden = true
}

export function showCursor(): void {
  if (!cursorHidden) return
  ShowCursor(true)
  cursorHidden = false
}
