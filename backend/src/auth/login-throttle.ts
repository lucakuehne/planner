import { HttpException, HttpStatus, Injectable } from '@nestjs/common'

/** Zeitfenster, in dem Fehlversuche zählen. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000
/** Fehlversuche pro Absender-IP im Fenster, danach 429. */
export const LOGIN_MAX_FAILURES_PER_IP = 20
/** Fehlversuche pro Konto (E-Mail-Adresse) im Fenster, danach 429. */
export const LOGIN_MAX_FAILURES_PER_ACCOUNT = 10
/** Ab dieser Grösse werden abgelaufene Einträge weggeräumt. */
const PRUNE_THRESHOLD = 10_000

interface Bucket {
  failures: number
  /** Zeitpunkt (ms), ab dem das Fenster abgelaufen ist. */
  resetAt: number
}

/**
 * Bremse gegen Durchprobieren von Passwörtern.
 *
 * Gezählt werden nur Fehlversuche, getrennt nach Absender-IP und Konto. Ist
 * eine der beiden Grenzen erreicht, antwortet die Anmeldung bis zum Ende des
 * Fensters mit 429 — noch bevor argon2 rechnet, damit eine Flut von Versuchen
 * auch den Server nicht auslastet. Eine erfolgreiche Anmeldung setzt den
 * Zähler des Kontos zurück.
 *
 * Bewusst im Speicher: Es läuft genau eine Instanz, und ein Neustart darf
 * die Zähler verlieren. Die IP stimmt hinter dem Reverse Proxy, weil
 * `trust proxy` in Produktion private Netze als Proxy anerkennt (main.ts).
 */
@Injectable()
export class LoginThrottle {
  private readonly buckets = new Map<string, Bucket>()

  /** Uhr; in Tests überschreibbar. */
  protected now(): number {
    return Date.now()
  }

  /** Wirft 429, wenn für IP oder Konto zu viele Fehlversuche vorliegen. */
  assertAllowed(ip: string, account: string): void {
    const now = this.now()
    const waits = [
      this.blockedFor(ipKey(ip), LOGIN_MAX_FAILURES_PER_IP, now),
      this.blockedFor(accountKey(account), LOGIN_MAX_FAILURES_PER_ACCOUNT, now),
    ]
    const waitMs = Math.max(...waits)
    if (waitMs > 0) {
      const minutes = Math.ceil(waitMs / 60_000)
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Zu viele fehlgeschlagene Anmeldungen. Bitte in ${minutes} Minute${minutes === 1 ? '' : 'n'} erneut versuchen.`,
          retryAfterSeconds: Math.ceil(waitMs / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  recordFailure(ip: string, account: string): void {
    const now = this.now()
    this.bump(ipKey(ip), now)
    this.bump(accountKey(account), now)
    if (this.buckets.size > PRUNE_THRESHOLD) this.prune(now)
  }

  recordSuccess(account: string): void {
    this.buckets.delete(accountKey(account))
  }

  private blockedFor(key: string, max: number, now: number): number {
    const bucket = this.buckets.get(key)
    if (!bucket || bucket.resetAt <= now) return 0
    return bucket.failures >= max ? bucket.resetAt - now : 0
  }

  private bump(key: string, now: number): void {
    const bucket = this.buckets.get(key)
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { failures: 1, resetAt: now + LOGIN_WINDOW_MS })
    } else {
      bucket.failures += 1
    }
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key)
    }
  }
}

function ipKey(ip: string): string {
  return `ip:${ip}`
}

function accountKey(account: string): string {
  return `konto:${account.trim().toLowerCase()}`
}
