import { describe, expect, it } from 'vitest'
import {
  createScrollLock,
  scrollLockMode,
  type CSSStyleDeclarationLike,
  type ScrollLockMode,
} from './scroll-lock'

/** Eine nachgebaute Umgebung: Stile als einfache Objekte, Scrollen als Zahlen. */
function environment(options: { y?: number; scrollbar?: number } = {}) {
  const blank = (): CSSStyleDeclarationLike => ({
    position: '',
    top: '',
    left: '',
    right: '',
    width: '',
    overflow: '',
    overscrollBehavior: '',
    paddingRight: '',
  })
  const state = {
    html: { style: blank() },
    body: { style: blank() },
    x: 0,
    y: options.y ?? 0,
    path: '/aufgaben/liste',
    scrolledTo: null as [number, number] | null,
  }
  const env = {
    html: state.html,
    body: state.body,
    scrollX: () => state.x,
    scrollY: () => state.y,
    scrollTo: (x: number, y: number) => {
      state.scrolledTo = [x, y]
      state.x = x
      state.y = y
    },
    scrollbarWidth: () => options.scrollbar ?? 0,
    location: () => state.path,
  }
  return { state, env }
}

function lockWith(mode: ScrollLockMode, options?: { y?: number; scrollbar?: number }) {
  const { state, env } = environment(options)
  return { state, lock: createScrollLock(env, () => mode) }
}

describe('scrollLockMode', () => {
  it('schmal fest, breit nur overflow', () => {
    expect(scrollLockMode(false)).toBe('FIXED')
    expect(scrollLockMode(true)).toBe('OVERFLOW')
  })

  it('auf Touch-Geräten in jeder Breite fest', () => {
    expect(scrollLockMode(true, true)).toBe('FIXED')
    expect(scrollLockMode(false, true)).toBe('FIXED')
  })
})

describe('FIXED', () => {
  it('setzt body fest und versetzt ihn um die Scrollhöhe', () => {
    const { state, lock } = lockWith('FIXED', { y: 420 })
    lock.lock()
    expect(state.body.style).toMatchObject({
      position: 'fixed',
      top: '-420px',
      left: '0',
      right: '0',
      width: '100%',
    })
    // Kein `overflow` an body: Sonst würde body zum Scroll-Container, und `sticky` hielte nicht.
    expect(state.body.style.overflow).toBe('')
    expect(state.html.style).toMatchObject({ overflow: 'hidden', overscrollBehavior: 'none' })
  })

  it('entfernt die Stile und stellt die Position wieder her', () => {
    const { state, lock } = lockWith('FIXED', { y: 420 })
    lock.lock()
    state.y = 0 // so verhält sich der Browser, solange body fest steht
    lock.unlock()
    expect(state.body.style.position).toBe('')
    expect(state.body.style.top).toBe('')
    expect(state.html.style.overflow).toBe('')
    expect(state.scrolledTo).toEqual([0, 420])
  })

  it('scrollt nach einem Seitenwechsel nicht zurück', () => {
    const { state, lock } = lockWith('FIXED', { y: 300 })
    lock.lock()
    state.path = '/erfassen'
    lock.unlock()
    expect(state.scrolledTo).toBeNull()
    expect(state.body.style.position).toBe('')
  })
})

describe('OVERFLOW', () => {
  it('sperrt html und gleicht die Bildlaufleiste aus', () => {
    const { state, lock } = lockWith('OVERFLOW', { y: 200, scrollbar: 15 })
    lock.lock()
    expect(state.html.style.overflow).toBe('hidden')
    expect(state.body.style.paddingRight).toBe('15px')
    expect(state.body.style.position).toBe('')
    lock.unlock()
    expect(state.html.style.overflow).toBe('')
    expect(state.body.style.paddingRight).toBe('')
    // Kein Zurückscrollen nötig: die Seite stand nie still versetzt.
    expect(state.scrolledTo).toBeNull()
  })

  it('setzt ohne Bildlaufleiste keinen Abstand', () => {
    const { state, lock } = lockWith('OVERFLOW', { scrollbar: 0 })
    lock.lock()
    expect(state.body.style.paddingRight).toBe('')
  })
})

describe('gezählt', () => {
  it('zwei Sperren, eine Freigabe: bleibt gesperrt', () => {
    const { state, lock } = lockWith('FIXED', { y: 50 })
    lock.lock()
    lock.lock()
    expect(lock.depth()).toBe(2)
    lock.unlock()
    expect(state.body.style.position).toBe('fixed')
    lock.unlock()
    expect(state.body.style.position).toBe('')
    expect(lock.depth()).toBe(0)
  })

  it('ein überzähliges unlock tut nichts', () => {
    const { state, lock } = lockWith('FIXED', { y: 50 })
    lock.unlock()
    expect(lock.depth()).toBe(0)
    expect(state.scrolledTo).toBeNull()
    lock.lock()
    lock.unlock()
    lock.unlock()
    expect(lock.depth()).toBe(0)
    lock.lock()
    expect(state.body.style.position).toBe('fixed')
  })

  it('die zweite Sperre setzt keine neue Position', () => {
    const { state, lock } = lockWith('FIXED', { y: 80 })
    lock.lock()
    state.y = 0
    lock.lock()
    expect(state.body.style.top).toBe('-80px')
  })
})

describe('Seitenwechsel bei offenem Fenster', () => {
  it('suspend setzt die Stile zurück und scrollt die alte Seite an ihre Position', () => {
    const { state, lock } = lockWith('FIXED', { y: 500 })
    lock.lock()
    state.y = 0
    lock.suspend()
    expect(state.body.style.position).toBe('')
    expect(state.html.style.overflow).toBe('')
    expect(state.scrolledTo).toEqual([0, 500])
    expect(lock.depth()).toBe(1)
  })

  it('die spätere Freigabe zählt nur herunter', () => {
    const { state, lock } = lockWith('FIXED', { y: 500 })
    lock.lock()
    lock.suspend()
    state.scrolledTo = null
    state.path = '/einstellungen'
    lock.unlock()
    expect(lock.depth()).toBe(0)
    expect(state.scrolledTo).toBeNull()
  })

  it('resume sperrt nach einem abgebrochenen Wechsel wieder', () => {
    const { state, lock } = lockWith('FIXED', { y: 120 })
    lock.lock()
    lock.suspend()
    lock.resume()
    expect(state.body.style.position).toBe('fixed')
    expect(state.body.style.top).toBe('-120px')
    lock.unlock()
    expect(state.body.style.position).toBe('')
  })

  it('resume ohne offenes Fenster tut nichts', () => {
    const { state, lock } = lockWith('FIXED', { y: 120 })
    lock.resume()
    expect(state.body.style.position).toBe('')
  })
})

describe('vorherige Inline-Stile', () => {
  it('bleiben erhalten', () => {
    const { state, lock } = lockWith('FIXED', { y: 10 })
    state.body.style.paddingRight = '4px'
    state.body.style.overflow = 'auto'
    state.html.style.overscrollBehavior = 'contain'
    lock.lock()
    lock.unlock()
    expect(state.body.style.paddingRight).toBe('4px')
    expect(state.body.style.overflow).toBe('auto')
    expect(state.html.style.overscrollBehavior).toBe('contain')
  })
})
