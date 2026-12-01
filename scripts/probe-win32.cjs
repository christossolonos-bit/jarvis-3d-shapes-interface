const koffi = require('koffi')
const user32 = koffi.load('user32.dll')

const FindWindowExW = user32.func(
  'void * __stdcall FindWindowExW(void *parent, void *after, str16 cls, str16 title)',
)
const GetWindowTextW = user32.func(
  'int __stdcall GetWindowTextW(void *hwnd, _Out_ uint16 *buf, int max)',
)
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)')
const RECT = koffi.struct('RECT', {
  left: 'long',
  top: 'long',
  right: 'long',
  bottom: 'long',
})
const GetWindowRect = user32.func(
  'bool __stdcall GetWindowRect(void *hwnd, _Out_ RECT *rect)',
)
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

console.log('sizeof INPUT', koffi.sizeof(INPUT))
console.log('sizeof MOUSEINPUT', koffi.sizeof(MOUSEINPUT))

let hwnd = null
let sample = null
let count = 0
for (;;) {
  hwnd = FindWindowExW(0, hwnd, null, null)
  if (!hwnd) break
  if (!IsWindowVisible(hwnd)) continue
  const buf = Buffer.alloc(1024)
  const n = GetWindowTextW(hwnd, buf, 512)
  if (!n) continue
  const title = buf.toString('utf16le', 0, n * 2)
  const addr = koffi.address(hwnd)
  const rect = {}
  GetWindowRect(hwnd, rect)
  console.log(String(addr), title, rect)
  sample = { hwnd, addr }
  count += 1
  if (count >= 3) break
}

if (sample) {
  const raw = Buffer.alloc(8)
  raw.writeBigUInt64LE(sample.addr)
  const again = koffi.decode(raw, 'void *')
  const buf = Buffer.alloc(1024)
  const n = GetWindowTextW(again, buf, 512)
  console.log('roundtrip', String(koffi.address(again)), buf.toString('utf16le', 0, n * 2))
}
