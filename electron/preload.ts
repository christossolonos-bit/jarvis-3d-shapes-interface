import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppConfig,
  DeckItem,
  AssetUrls,
  AvatarEntry,
  DesktopPointer,
  EarMessage,
  HubFile,
  InstalledApp,
  KeyStroke,
  OpenedWindow,
  PointerAction,
} from '../src/types'
import type { TableFile } from '../src/prop-layer'
import type { NovaAnswer, NovaContext } from './nova'

const api = {
  assets: (): Promise<AssetUrls> => ipcRenderer.invoke('assets'),
  listAvatars: (): Promise<AvatarEntry[]> => ipcRenderer.invoke('list-avatars'),
  listApps: (): Promise<AppConfig[]> => ipcRenderer.invoke('list-apps'),
  openApp: (app: string | AppConfig): Promise<OpenedWindow> => ipcRenderer.invoke('open-app', app),
  fitApp: (hwnd: string, width: number, height: number): Promise<{ width: number; height: number }> =>
    ipcRenderer.invoke('fit-app', { hwnd, width, height }),
  browser: (): Promise<AppConfig | null> => ipcRenderer.invoke('browser'),
  loadHub: (): Promise<HubFile> => ipcRenderer.invoke('load-hub'),
  saveHub: (file: HubFile): Promise<void> => ipcRenderer.invoke('save-hub', file),
  listPrograms: (): Promise<InstalledApp[]> => ipcRenderer.invoke('list-programs'),
  pickApp: (): Promise<AppConfig | null> => ipcRenderer.invoke('pick-app'),
  closeApp: (hwnd: string): Promise<void> => ipcRenderer.invoke('close-app', hwnd),
  windowFrame: (sourceId: string): Promise<string | null> => ipcRenderer.invoke('window-frame', sourceId),
  prepareCapture: (sourceId: string): Promise<void> => ipcRenderer.invoke('prepare-capture', sourceId),
  pointer: (action: PointerAction): Promise<void> => ipcRenderer.invoke('pointer', action),
  key: (stroke: KeyStroke): Promise<void> => ipcRenderer.invoke('key', stroke),
  desktopPointer: (action: DesktopPointer): Promise<void> => ipcRenderer.invoke('desktop-pointer', action),
  quit: (): Promise<void> => ipcRenderer.invoke('quit'),
  askNova: (text: string, context: NovaContext, image?: string): Promise<NovaAnswer> =>
    ipcRenderer.invoke('nova-ask', { text, context, image }),
  deckItems: (): Promise<DeckItem[]> => ipcRenderer.invoke('deck-items'),
  deckLaunch: (id: string): Promise<{ ok: boolean; text: string }> => ipcRenderer.invoke('deck-launch', id),
  deckFolder: (id: string): Promise<{ ok: boolean; text: string }> => ipcRenderer.invoke('deck-folder', id),
  whisperReady: (): Promise<boolean> => ipcRenderer.invoke('whisper-ready'),
  transcribe: (wav: ArrayBuffer): Promise<string | null> => ipcRenderer.invoke('transcribe', wav),
  systemStats: (): Promise<{ cpu: number | null; mem: number }> => ipcRenderer.invoke('system-stats'),
  stepAside: (): Promise<void> => ipcRenderer.invoke('step-aside'),
  comeBack: (): Promise<void> => ipcRenderer.invoke('come-back'),
  onVisibility: (callback: (shown: boolean) => void): (() => void) => {
    const listener = (_event: unknown, shown: boolean): void => callback(shown)
    ipcRenderer.on('visibility', listener)
    return () => ipcRenderer.removeListener('visibility', listener)
  },
  novaSay: (text: string): Promise<string | null> => ipcRenderer.invoke('nova-say', text),
  loadTable: (): Promise<TableFile | null> => ipcRenderer.invoke('load-table'),
  saveTable: (table: TableFile): Promise<void> => ipcRenderer.invoke('save-table', table),
  log: (message: string): void => {
    ipcRenderer.send('log', message)
  },
  onLyra: (callback: (message: EarMessage) => void): (() => void) => {
    const listener = (_event: unknown, message: EarMessage): void => callback(message)
    ipcRenderer.on('lyra-ear', listener)
    return () => ipcRenderer.removeListener('lyra-ear', listener)
  },
}

contextBridge.exposeInMainWorld('jarvis', api)
