import { onScopeDispose, readonly, shallowRef, type ShallowRef } from 'vue'

/**
 * Die Uhr der Oberfläche: ein gemeinsamer Takt für alles, was von der Zeit
 * abhängt («ab 11:10», «noch 47 min»). Er springt auf die volle Minute und
 * läuft nur, solange ihn jemand braucht.
 *
 * Im Hintergrund hält das Handy Zeitgeber an. Deshalb stellt sich die Uhr
 * sofort nach, sobald die App wieder sichtbar ist.
 */
const MINUTE_MS = 60_000

const now = shallowRef(new Date())
let users = 0
let timer: ReturnType<typeof setTimeout> | undefined

function tick(): void {
  now.value = new Date()
  clearTimeout(timer)
  timer = setTimeout(tick, MINUTE_MS - (now.value.getTime() % MINUTE_MS))
}

function onReturn(): void {
  if (document.visibilityState !== 'hidden') tick()
}

export function useNow(): Readonly<ShallowRef<Date>> {
  users += 1
  if (users === 1) {
    tick()
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('pageshow', onReturn)
    window.addEventListener('focus', onReturn)
  }
  onScopeDispose(() => {
    users -= 1
    if (users > 0) return
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onReturn)
    window.removeEventListener('pageshow', onReturn)
    window.removeEventListener('focus', onReturn)
  })
  return readonly(now) as Readonly<ShallowRef<Date>>
}
