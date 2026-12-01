import { SHAPE_KINDS, type ShapeKind } from './shapes'

export type ShapeMenuHit = {
  kind: 'card' | 'scroll' | 'trash'
  shape?: ShapeKind
  scroll?: 'up' | 'down'
}

export type ShapeMenu = {
  setHover(id: string | null): void
  setTrashHot(on: boolean): void
  trashHit(x: number, y: number): boolean
  hitTest(x: number, y: number): ShapeMenuHit | null
  tickScroll(x: number, y: number, now: number): void
  root: HTMLElement
  trash: HTMLElement
}

/**
 * Shape cast menu + trash drop target. Hands do move / scale / turn — no tool buttons.
 */
export function createShapeMenu(host: HTMLElement): ShapeMenu {
  const root = document.createElement('div')
  root.id = 'cast-menu'
  root.innerHTML = `
    <div class="cast-title">Shapes</div>
    <div class="cast-scroll-up" data-scroll="up">▲</div>
    <div class="cast-grid"></div>
    <div class="cast-scroll-down" data-scroll="down">▼</div>
    <div class="cast-hint">Fist = move · two fists = scale, or pull a model apart · say "Nova, …"</div>
  `
  host.appendChild(root)

  const trash = document.createElement('div')
  trash.id = 'trash'
  trash.innerHTML = `
    <div class="trash-icon" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="44" height="44">
        <path fill="currentColor" d="M20 12h24l2 6h10v6H8v-6h10l2-6zm4 14h4v24h-4V26zm12 0h4v24h-4V26zm-6-20c-1.1 0-2 .9-2 2h-8v4h28v-4h-8c0-1.1-.9-2-2-2h-8z"/>
        <path fill="currentColor" d="M16 22h32v34a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V22z" opacity=".35"/>
      </svg>
    </div>
    <div class="trash-label">Drop to delete</div>
  `
  host.appendChild(trash)

  const gridEl = root.querySelector('.cast-grid') as HTMLElement
  const upEl = root.querySelector('.cast-scroll-up') as HTMLElement
  const downEl = root.querySelector('.cast-scroll-down') as HTMLElement

  let hoverId: string | null = null
  let lastScroll = 0

  for (const shape of SHAPE_KINDS) {
    const card = document.createElement('button')
    card.type = 'button'
    card.className = 'cast-card'
    card.dataset.id = shape.id
    const swatch = `#${shape.color.toString(16).padStart(6, '0')}`
    card.innerHTML = `
      <div class="shape-swatch" style="--swatch:${swatch}"></div>
      <span>${shape.name}${shape.parts ? ' <em>· parts</em>' : ''}</span>
    `
    gridEl.appendChild(card)
  }

  function contains(el: Element, x: number, y: number, pad = 0): boolean {
    const r = el.getBoundingClientRect()
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad
  }

  return {
    root,
    trash,

    setTrashHot(on: boolean): void {
      trash.classList.toggle('hot', on)
    },

    trashHit(x: number, y: number): boolean {
      return contains(trash, x, y, 22)
    },

    setHover(id: string | null): void {
      if (hoverId === id) return
      hoverId = id
      for (const card of Array.from(gridEl.querySelectorAll('.cast-card'))) {
        card.classList.toggle('hover', (card as HTMLElement).dataset.id === id)
      }
    },

    hitTest(x: number, y: number): ShapeMenuHit | null {
      if (contains(trash, x, y, 22)) return { kind: 'trash' }
      if (!contains(root, x, y, 8)) return null
      if (contains(upEl, x, y, 10)) return { kind: 'scroll', scroll: 'up' }
      if (contains(downEl, x, y, 10)) return { kind: 'scroll', scroll: 'down' }
      for (const card of Array.from(gridEl.querySelectorAll('.cast-card'))) {
        if (!contains(card, x, y)) continue
        const id = (card as HTMLElement).dataset.id
        const shape = SHAPE_KINDS.find((item) => item.id === id)
        if (shape) return { kind: 'card', shape }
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
