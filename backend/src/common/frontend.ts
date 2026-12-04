import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { NextFunction, Request, Response } from 'express'

/** Gehashte Dateinamen ändern sich mit jedem Inhalt — sie dürfen ewig im Cache liegen. */
const IMMUTABLE = 'public, max-age=31536000, immutable'
/** Alles andere muss der Browser vor jeder Verwendung neu bestätigen. */
const REVALIDATE = 'no-cache'

/**
 * Welche Dateien gehasht sind: alles unter `assets/` (Vite) und die
 * Workbox-Laufzeit (`workbox-<hash>.js`). `index.html`, `sw.js`,
 * `registerSW.js` und das Manifest heissen immer gleich — würden sie lange
 * zwischengespeichert, käme ein Update nie beim Browser an.
 */
export function cacheControlFor(relativePath: string): string {
  const path = relativePath.replace(/\\/g, '/')
  if (path.startsWith('assets/')) return IMMUTABLE
  if (/^workbox-[\w-]+\.js$/.test(path)) return IMMUTABLE
  return REVALIDATE
}

/** Pfade, die nie die App-Hülle bekommen: die API und alles mit Dateiendung. */
export function wantsAppShell(method: string, path: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (path === '/api' || path.startsWith('/api/')) return false
  // Eine fehlende Datei (z. B. ein Asset eines alten Builds) bekommt 404 und
  // nicht index.html — sonst speichert der Browser HTML als Skript.
  const lastSegment = path.slice(path.lastIndexOf('/') + 1)
  return !lastSegment.includes('.')
}

/**
 * Liefert das gebaute Frontend aus (nur im Container, siehe FRONTEND_DIR).
 *
 * Frontend und API teilen sich so eine Herkunft: keine CORS-Regeln, die
 * Cookies gelten für beides, und die Herkunftsprüfung vergleicht gegen genau
 * eine Adresse. Jeder Pfad ausserhalb von `/api`, der keine Datei ist, bekommt
 * `index.html` — der Vue-Router entscheidet dann, was angezeigt wird.
 *
 * Muss VOR `listen()` laufen: Nest hängt seine Routen erst beim Start an,
 * diese Middleware steht damit vor ihnen.
 */
export function serveFrontend(app: NestExpressApplication, dir: string): void {
  const indexFile = join(dir, 'index.html')
  if (!existsSync(indexFile)) {
    throw new Error(`FRONTEND_DIR enthält keine index.html: ${dir}`)
  }

  app.useStaticAssets(dir, {
    index: false,
    // serve-static setzt Cache-Control nur, wenn es noch fehlt — der Wert
    // aus setHeaders gewinnt also.
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', cacheControlFor(relative(dir, filePath)))
    },
  })

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!wantsAppShell(req.method, req.path)) {
      next()
      return
    }
    res.sendFile(indexFile, { headers: { 'Cache-Control': REVALIDATE } }, (error) => {
      if (error) next(error)
    })
  })
}
