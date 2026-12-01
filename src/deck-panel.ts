import type { DeckItem } from './types'

export type DeckHit = { kind: 'item'; item: DeckItem } | { kind: 'scroll'; scroll?: 'up' | 'down' }

export type DeckPanel = {
  root: HTMLElement
  setItems(items: DeckItem[]): void
  setHover(id: string | null): void
  /** Flash a tile that was just opened. */
  flash(id: string): void
  hitTest(x: number, y: number): DeckHit | null
  tickScroll(x: number, y: number, now: number): void
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

/** One or two letters for a tile's glowing badge. */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length > 1 && /^[A-Za-z]/.test(words[1])) return (words[0][0] + words[1][0]).toUpperCase()
  return name.slice(0, 1).toUpperCase()
}

/**
 * The command deck on the left: app tiles on top, projects below.
 * Point at one and make a fist to open it.
 */
export function createDeckPanel(host: HTMLElement): DeckPanel {
  const root = document.createElement('div')
  root.id = 'deck'
  root.innerHTML = `
    <div class="deck-title">Command deck</div>
    <div class="deck-apps"></div>
    <div class="deck-sub">Projects</div>
    <div class="deck-scroll-up" data-scroll="up">▲</div>
    <div class="deck-projects"></div>
    <div class="deck-scroll-down" data-scroll="down">▼</div>
  `
  host.appendChild(root)

  const appsEl = root.querySelector('.deck-apps') as HTMLElement
  const projectsEl = root.querySelector('.deck-projects') as HTMLElement
  const upEl = root.querySelector('.deck-scroll-up') as HTMLElement
  const downEl = root.querySelector('.deck-scroll-down') as HTMLElement
  let items: DeckItem[] = []
  let hoverId: string | null = null
  let lastScroll = 0

  function contains(el: Element, x: number, y: number, pad = 0): boolean {
    const r = el.getBoundingClientRect()
    return r.width > 0 && x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad
  }

  function tile(item: DeckItem): string {
    const glow = item.color ?? '#7ad7ff'
    const note = item.group === 'project' ? (item.starts ? '▶ start' : 'folder') : ''
    return `
      <div class="deck-glyph" style="--glow:${escapeHtml(glow)}">${escapeHtml(initials(item.name))}</div>
      <div class="deck-text">
        <span class="deck-name">${escapeHtml(item.name)}</span>
        ${item.group === 'project' && item.about ? `<span class="deck-about">${escapeHtml(item.about)}</span>` : ''}
      </div>
      ${note ? `<span class="deck-note">${note}</span>` : ''}
    `
  }

  return {
    root,

    setItems(next: DeckItem[]): void {
      items = next
      appsEl.innerHTML = ''
      projectsEl.innerHTML = ''
      for (const item of items) {
        const el = document.createElement('div')
        el.className = `deck-item deck-${item.group}`
        el.dataset.id = item.id
        el.innerHTML = tile(item)
        ;(item.group === 'app' ? appsEl : projectsEl).appendChild(el)
      }
      root.classList.toggle('empty', items.length === 0)
    },

    setHover(id: string | null): void {
      if (hoverId === id) return
      hoverId = id
      for (const el of Array.from(root.querySelectorAll('.deck-item'))) {
        el.classList.toggle('hover', (el as HTMLElement).dataset.id === id)
      }
    },

    flash(id: string): void {
      const el = root.querySelector(`.deck-item[data-id="${CSS.escape(id)}"]`)
      if (!el) return
      el.classList.remove('flash')
      void (el as HTMLElement).offsetWidth
      el.classList.add('flash')
    },

    hitTest(x: number, y: number): DeckHit | null {
      if (!contains(root, x, y, 8)) return null
      if (contains(upEl, x, y, 6)) return { kind: 'scroll', scroll: 'up' }
      if (contains(downEl, x, y, 6)) return { kind: 'scroll', scroll: 'down' }
      for (const el of Array.from(root.querySelectorAll('.deck-item'))) {
        // Projects scrolled out of the list are not hit.
        if (el.parentElement === projectsEl) {
          const list = projectsEl.getBoundingClientRect()
          const r = el.getBoundingClientRect()
          if (r.bottom < list.top + 6 || r.top > list.bottom - 6) continue
        }
        if (!contains(el, x, y)) continue
        const item = items.find((entry) => entry.id === (el as HTMLElement).dataset.id)
        if (item) return { kind: 'item', item }
      }
      return { kind: 'scroll' }
    },

    tickScroll(x: number, y: number, now: number): void {
      if (now - lastScroll < 80) return
      if (contains(upEl, x, y)) {
        projectsEl.scrollTop -= 40
        lastScroll = now
      } else if (contains(downEl, x, y)) {
        projectsEl.scrollTop += 40
        lastScroll = now
      }
    },
  }
}
