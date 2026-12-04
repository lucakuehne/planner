import { describe, expect, it } from 'vitest'
import { cacheControlFor, wantsAppShell } from './frontend'

describe('cacheControlFor', () => {
  it('speichert gehashte Dateien dauerhaft', () => {
    expect(cacheControlFor('assets/index-BZVsomDZ.js')).toBe('public, max-age=31536000, immutable')
    expect(cacheControlFor('workbox-2fbc6a65.js')).toBe('public, max-age=31536000, immutable')
  })

  it('lässt Dateien mit festem Namen jedes Mal neu bestätigen', () => {
    for (const file of [
      'index.html',
      'sw.js',
      'registerSW.js',
      'manifest.webmanifest',
      'favicon.svg',
    ]) {
      expect(cacheControlFor(file)).toBe('no-cache')
    }
  })

  it('erkennt Windows-Pfadtrenner', () => {
    expect(cacheControlFor('assets\\index-abc.css')).toBe('public, max-age=31536000, immutable')
  })
})

describe('wantsAppShell', () => {
  it('liefert die App-Hülle für Tiefenlinks', () => {
    expect(wantsAppShell('GET', '/')).toBe(true)
    expect(wantsAppShell('GET', '/aufgaben/liste')).toBe(true)
    expect(wantsAppShell('HEAD', '/termine/kalender')).toBe(true)
  })

  it('lässt die API und schreibende Methoden aus', () => {
    expect(wantsAppShell('GET', '/api')).toBe(false)
    expect(wantsAppShell('GET', '/api/v1/gibtsnicht')).toBe(false)
    expect(wantsAppShell('POST', '/aufgaben/liste')).toBe(false)
  })

  it('beantwortet fehlende Dateien nicht mit HTML', () => {
    expect(wantsAppShell('GET', '/assets/alt-123.js')).toBe(false)
    expect(wantsAppShell('GET', '/favicon.ico')).toBe(false)
  })

  it('verwechselt Pfade, die nur mit «api» beginnen, nicht mit der API', () => {
    expect(wantsAppShell('GET', '/apigee')).toBe(true)
  })
})
