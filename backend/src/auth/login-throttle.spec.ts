import { HttpException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import {
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  LOGIN_MAX_FAILURES_PER_IP,
  LOGIN_WINDOW_MS,
  LoginThrottle,
} from './login-throttle'

class TestThrottle extends LoginThrottle {
  time = 1_000_000
  protected override now(): number {
    return this.time
  }
}

function statusOf(fn: () => void): number | null {
  try {
    fn()
    return null
  } catch (error) {
    return error instanceof HttpException ? error.getStatus() : -1
  }
}

describe('LoginThrottle', () => {
  it('sperrt ein Konto nach zu vielen Fehlversuchen, auch von wechselnden IPs', () => {
    const throttle = new TestThrottle()
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_ACCOUNT; i++) {
      expect(statusOf(() => throttle.assertAllowed(`10.0.0.${i}`, 'a@example.com'))).toBeNull()
      throttle.recordFailure(`10.0.0.${i}`, 'a@example.com')
    }
    expect(statusOf(() => throttle.assertAllowed('10.0.1.1', 'A@Example.com '))).toBe(429)
    // Ein anderes Konto von einer neuen IP ist nicht betroffen.
    expect(statusOf(() => throttle.assertAllowed('10.0.1.1', 'b@example.com'))).toBeNull()
  })

  it('sperrt eine IP nach zu vielen Fehlversuchen über verschiedene Konten', () => {
    const throttle = new TestThrottle()
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_IP; i++) {
      throttle.recordFailure('203.0.113.7', `konto${i}@example.com`)
    }
    expect(statusOf(() => throttle.assertAllowed('203.0.113.7', 'neu@example.com'))).toBe(429)
    expect(statusOf(() => throttle.assertAllowed('203.0.113.8', 'neu@example.com'))).toBeNull()
  })

  it('gibt nach Ablauf des Fensters wieder frei', () => {
    const throttle = new TestThrottle()
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_ACCOUNT; i++) {
      throttle.recordFailure('10.0.0.1', 'a@example.com')
    }
    expect(statusOf(() => throttle.assertAllowed('10.0.0.1', 'a@example.com'))).toBe(429)
    throttle.time += LOGIN_WINDOW_MS
    expect(statusOf(() => throttle.assertAllowed('10.0.0.1', 'a@example.com'))).toBeNull()
  })

  it('setzt den Kontozähler nach erfolgreicher Anmeldung zurück', () => {
    const throttle = new TestThrottle()
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_ACCOUNT - 1; i++) {
      throttle.recordFailure('10.0.0.1', 'a@example.com')
    }
    throttle.recordSuccess('a@example.com')
    throttle.recordFailure('10.0.0.1', 'a@example.com')
    expect(statusOf(() => throttle.assertAllowed('10.0.0.1', 'a@example.com'))).toBeNull()
  })

  it('nennt die Wartezeit in der Antwort', () => {
    const throttle = new TestThrottle()
    for (let i = 0; i < LOGIN_MAX_FAILURES_PER_ACCOUNT; i++) {
      throttle.recordFailure('10.0.0.1', 'a@example.com')
    }
    try {
      throttle.assertAllowed('10.0.0.1', 'a@example.com')
      expect.fail('429 erwartet')
    } catch (error) {
      const body = (error as HttpException).getResponse() as {
        message: string
        retryAfterSeconds: number
      }
      expect(body.retryAfterSeconds).toBe(LOGIN_WINDOW_MS / 1000)
      expect(body.message).toContain('15 Minuten')
    }
  })
})
