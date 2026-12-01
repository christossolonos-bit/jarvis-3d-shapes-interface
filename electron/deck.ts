/**
 * The command deck: tiles for everyday apps and a list of projects, opened by hand or by voice.
 * What can be opened comes only from deck.json (or deck.example.json); the page just names an id.
 */
import { execFile, spawn } from 'child_process'
import { shell } from 'electron'
import fs from 'fs'
import path from 'path'
import type { DeckFile, DeckItem } from '../src/types'

/** The deck file next to the app: your own deck.json if there is one, else the example. */
export function loadDeck(appDir: string): DeckFile {
  for (const name of ['deck.json', 'deck.example.json']) {
    const file = path.join(appDir, name)
    if (!fs.existsSync(file)) continue
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<DeckFile>
      return { browser: data.browser, apps: data.apps ?? [], projects: data.projects ?? [] }
    } catch (error) {
      console.log(`[deck] ${name} could not be read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { apps: [], projects: [] }
}

/** Everything on the deck as one list, for the screen and for voice. */
export function deckItems(deck: DeckFile): DeckItem[] {
  return [
    ...deck.apps.map((app): DeckItem => ({ id: app.id, name: app.name, group: 'app', color: app.color, also: app.also })),
    ...deck.projects.map(
      (project): DeckItem => ({
        id: project.id,
        name: project.name,
        group: 'project',
        color: project.color,
        also: project.also,
        about: project.about,
        starts: Boolean(project.start && fs.existsSync(path.join(project.folder, project.start))),
      }),
    ),
  ]
}

function detached(command: string, args: string[], options: { cwd?: string; verbatim?: boolean } = {}): void {
  const child = spawn(command, args, {
    cwd: options.cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    windowsVerbatimArguments: options.verbatim,
  })
  child.unref()
}

/**
 * Select an open browser tab whose title contains `match`.
 * Returns the browser window's handle so it can be brought forward, or null when no tab matched.
 */
function focusTab(scriptsDir: string, browserExe: string, match: string): Promise<string | null> {
  const processName = path.basename(browserExe).replace(/\.exe$/i, '')
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, 'focus-tab.ps1'), '-Match', match, '-Process', processName],
      { windowsHide: true, timeout: 8000 },
      (error, stdout) => {
        const found = String(stdout).match(/FOUND (\d+)/)
        if (error && !found) console.log(`[deck] tab search: ${error.message}`)
        resolve(found ? found[1] : null)
      },
    )
  })
}

export type LaunchResult = { ok: boolean; text: string; /** A window to bring forward. */ hwnd?: string }

/** Open one deck item. Returns a short line saying what happened. */
export async function launchItem(
  deck: DeckFile,
  id: string,
  browserExe: string | null,
  scriptsDir: string,
): Promise<LaunchResult> {
  const app = deck.apps.find((item) => item.id === id)
  if (app) {
    // An installed Windows app, such as WhatsApp, opens on its own without a browser.
    if (app.appId) {
      if (!/^[\w.-]+![\w.-]+$/.test(app.appId)) return { ok: false, text: `${app.name}: the app id looks wrong.` }
      detached('explorer.exe', [`shell:AppsFolder\\${app.appId}`])
      return { ok: true, text: `Opening ${app.name}.` }
    }
    if (!app.url || !/^https?:\/\//i.test(app.url)) return { ok: false, text: `${app.name} has no web address.` }
    const browser = deck.browser && fs.existsSync(deck.browser) ? deck.browser : browserExe
    if (!browser) {
      await shell.openExternal(app.url)
      return { ok: true, text: `Opening ${app.name}.` }
    }
    // Switch to the tab you already have open; only open a new tab when there is none.
    const hwnd = await focusTab(scriptsDir, browser, app.tab ?? app.name)
    if (hwnd) return { ok: true, text: `Switching to ${app.name}.`, hwnd }
    detached(browser, [app.url])
    return { ok: true, text: `Opening ${app.name} in a new tab.` }
  }

  const project = deck.projects.find((item) => item.id === id)
  if (project) {
    if (!fs.existsSync(project.folder)) return { ok: false, text: `${project.name}: folder not found.` }
    const start = project.start ? path.join(project.folder, project.start) : ''
    if (start && fs.existsSync(start)) {
      // Run the project's own start script in its folder, in a window of its own.
      detached('cmd.exe', ['/c', 'start', '"Jarvis"', '/D', `"${project.folder}"`, `"${start}"`], {
        cwd: project.folder,
        verbatim: true,
      })
      return { ok: true, text: `Starting ${project.name}.` }
    }
    const error = await shell.openPath(project.folder)
    return error ? { ok: false, text: `${project.name}: ${error}` } : { ok: true, text: `Opening the ${project.name} folder.` }
  }

  return { ok: false, text: 'That is not on the deck.' }
}

/** Open a project's folder, even when it has a start script. */
export async function openFolder(deck: DeckFile, id: string): Promise<{ ok: boolean; text: string }> {
  const project = deck.projects.find((item) => item.id === id)
  if (!project) return { ok: false, text: 'That is not a project.' }
  const error = await shell.openPath(project.folder)
  return error ? { ok: false, text: `${project.name}: ${error}` } : { ok: true, text: `Opening the ${project.name} folder.` }
}
