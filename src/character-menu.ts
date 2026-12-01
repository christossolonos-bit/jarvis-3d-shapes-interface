import type { AvatarEntry } from './types'

export type MenuHit = {
  kind: 'tab' | 'card' | 'scroll'
  group?: string
  entry?: AvatarEntry
  scroll?: 'up' | 'down'
}

export type CharacterMenu = {
  setAvatars(entries: AvatarEntry[]): void
  setGroup(group: string): void
  setHover(id: string | null): void
  hitTest(x: number, y: number): MenuHit | null
  /** Keep scrolling while the tip rests on the strip edges. */
  tickScroll(x: number, y: number, now: number): void
  root: HTMLElement
}

const GROUPS = ['Adults', 'Children', 'Professions', 'Animals'] as const

/**
 * On-screen cast menu: point with a fingertip, pinch a portrait to spawn.
 * Lives outside the mirrored stage so labels stay readable.
 */
export function createCharacterMenu(host: HTMLElement): CharacterMenu {
  const root = document.createElement('div')
  root.id = 'cast-menu'
  root.innerHTML = `
    <div class="cast-title">Characters</div>
    <div class="cast-tabs"></div>
    <div class="cast-scroll-up" data-scroll="up">▲</div>
    <div class="cast-grid"></div>
    <div class="cast-scroll-down" data-scroll="down">▼</div>
    <div class="cast-hint">Point + pinch to cast</div>
  `
  host.appendChild(root)

  const tabsEl = root.querySelector('.cast-tabs') as HTMLElement
  const gridEl = root.querySelector('.cast-grid') as HTMLElement
  const upEl = root.querySelector('.cast-scroll-up') as HTMLElement
  const downEl = root.querySelector('.cast-scroll-down') as HTMLElement

  let avatars: AvatarEntry[] = []
  let group: string = GROUPS[0]
  let hoverId: string | null = null
  let lastScroll = 0

  function visible(): AvatarEntry[] {
    return avatars.filter((item) => item.group === group)
  }

  function renderTabs(): void {
    tabsEl.innerHTML = ''
    for (const name of GROUPS) {
      const count = avatars.filter((item) => item.group === name).length
      if (!count) continue
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `cast-tab${name === group ? ' active' : ''}`
      btn.dataset.group = name
      btn.textContent = `${name}`
      tabsEl.appendChild(btn)
    }
  }

  function renderGrid(): void {
    gridEl.innerHTML = ''
    for (const entry of visible()) {
      const card = document.createElement('button')
      card.type = 'button'
      card.className = `cast-card${hoverId === entry.id ? ' hover' : ''}`
      card.dataset.id = entry.id
      card.innerHTML = `
        <img src="${entry.previewUrl}" alt="" loading="lazy" draggable="false" />
        <span>${entry.name}</span>
      `
      gridEl.appendChild(card)
    }
  }

  function refresh(): void {
    renderTabs()
    renderGrid()
  }

  function contains(el: Element, x: number, y: number): boolean {
    const r = el.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  return {
    root,

    setAvatars(entries: AvatarEntry[]): void {
      avatars = entries
      if (!GROUPS.includes(group as (typeof GROUPS)[number]) || !entries.some((e) => e.group === group)) {
        group = GROUPS.find((g) => entries.some((e) => e.group === g)) || group
      }
      refresh()
    },

    setGroup(next: string): void {
      if (next === group) return
      group = next
      gridEl.scrollTop = 0
      refresh()
    },

    setHover(id: string | null): void {
      if (hoverId === id) return
      hoverId = id
      for (const card of Array.from(gridEl.querySelectorAll('.cast-card'))) {
        card.classList.toggle('hover', (card as HTMLElement).dataset.id === id)
      }
      for (const tab of Array.from(tabsEl.querySelectorAll('.cast-tab'))) {
        tab.classList.toggle('hot', false)
      }
    },

    hitTest(x: number, y: number): MenuHit | null {
      if (!contains(root, x, y)) return null
      if (contains(upEl, x, y)) return { kind: 'scroll', scroll: 'up' }
      if (contains(downEl, x, y)) return { kind: 'scroll', scroll: 'down' }
      for (const tab of Array.from(tabsEl.querySelectorAll('.cast-tab'))) {
        if (contains(tab, x, y)) {
          return { kind: 'tab', group: (tab as HTMLElement).dataset.group }
        }
      }
      for (const card of Array.from(gridEl.querySelectorAll('.cast-card'))) {
        if (contains(card, x, y)) {
          const id = (card as HTMLElement).dataset.id
          const entry = avatars.find((item) => item.id === id)
          if (entry) return { kind: 'card', entry }
        }
      }
      return { kind: 'scroll' }
    },

    tickScroll(x: number, y: number, now: number): void {
      if (now - lastScroll < 80) return
      if (contains(upEl, x, y)) {
        gridEl.scrollTop -= 48
        lastScroll = now
      } else if (contains(downEl, x, y)) {
        gridEl.scrollTop += 48
        lastScroll = now
      }
    },
  }
}
