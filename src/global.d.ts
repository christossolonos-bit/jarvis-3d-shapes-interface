import type {
  AppConfig,
  AssetUrls,
  AvatarEntry,
  DesktopPointer,
  EarMessage,
  HubFile,
  InstalledApp,
  KeyStroke,
  OpenedWindow,
  PointerAction,
} from './types'
import type { NovaAnswer, NovaContext } from '../electron/nova'

declare global {
  interface Window {
    jarvis: {
      assets(): Promise<AssetUrls>
      listAvatars(): Promise<AvatarEntry[]>
      listApps(): Promise<AppConfig[]>
      openApp(app: string | AppConfig): Promise<OpenedWindow>
      /** Resize the real window to a size in page pixels. Returns the size it settled at. */
      fitApp(hwnd: string, width: number, height: number): Promise<{ width: number; height: number }>
      /** The browser that web pages open in, or null when none is installed. */
      browser(): Promise<AppConfig | null>
      loadHub(): Promise<HubFile>
      saveHub(file: HubFile): Promise<void>
      listPrograms(): Promise<InstalledApp[]>
      pickApp(): Promise<AppConfig | null>
      closeApp(hwnd: string): Promise<void>
      windowFrame(sourceId: string): Promise<string | null>
      prepareCapture(sourceId: string): Promise<void>
      pointer(action: PointerAction): Promise<void>
      key(stroke: KeyStroke): Promise<void>
      desktopPointer(action: DesktopPointer): Promise<void>
      quit(): Promise<void>
      /** Ask Nova something. She answers in text, with her voice as mp3 when it works. */
      askNova(text: string, context: NovaContext): Promise<NovaAnswer>
      log(message: string): void
      onLyra(callback: (message: EarMessage) => void): () => void
    }
  }
}

export {}
