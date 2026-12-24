import { describe, expect, it } from 'vitest'
import { parseWait, splitWait, waitOptions } from './wait'

describe('waitOptions', () => {
  it('bietet keine und die Schnellwahl', () => {
    const labels = ['keine', '30 min', '1 h', '1 h 30 min', '2 h']
    expect(waitOptions(null).map((option) => option.label)).toEqual(labels)
    expect(waitOptions(60).map((option) => option.label)).toEqual(labels)
  })

  it('reiht einen abweichenden Wert ein', () => {
    expect(waitOptions(45).map((option) => option.minutes)).toEqual([null, 30, 45, 60, 90, 120])
    expect(waitOptions(1440).at(-1)).toEqual({ minutes: 1440, label: '1 Tag' })
  })
})

describe('parseWait', () => {
  it('rechnet Zahl und Einheit in Minuten um', () => {
    expect(parseWait('45', 1)).toEqual({ minutes: 45 })
    expect(parseWait(' 3 ', 60)).toEqual({ minutes: 180 })
    expect(parseWait('7', 1440)).toEqual({ minutes: 10_080 })
  })

  it('nimmt Komma und Punkt, wenn ganze Minuten herauskommen', () => {
    expect(parseWait('1,5', 60)).toEqual({ minutes: 90 })
    expect(parseWait('1.1', 60)).toEqual({ minutes: 66 })
    expect(parseWait('0,5', 1440)).toEqual({ minutes: 720 })
    expect(parseWait('1,5', 1)).toEqual({ error: 'Das ergibt keine ganzen Minuten.' })
  })

  it('sagt, was nicht geht', () => {
    for (const text of ['', 'abc', '1e3', '1,', '1,2,3']) {
      expect(parseWait(text, 1), text).toEqual({ error: 'Bitte eine Zahl eingeben.' })
    }
    const range = { error: 'Zwischen 1 Minute und 7 Tagen.' }
    for (const text of ['0', '-5', '0,5', '10081']) expect(parseWait(text, 1), text).toEqual(range)
    expect(parseWait('8', 1440)).toEqual(range)
    expect(parseWait('169', 60)).toEqual(range)
  })
})

describe('splitWait', () => {
  it('nimmt die grösste glatte Einheit, und parseWait macht daraus denselben Wert', () => {
    expect(splitWait(45)).toEqual({ amount: '45', unitMinutes: 1 })
    expect(splitWait(180)).toEqual({ amount: '3', unitMinutes: 60 })
    expect(splitWait(2880)).toEqual({ amount: '2', unitMinutes: 1440 })
    for (const minutes of [1, 90, 1500, 10_080]) {
      const { amount, unitMinutes } = splitWait(minutes)
      expect(parseWait(amount, unitMinutes)).toEqual({ minutes })
    }
  })

  it('beginnt ohne Wert leer', () => {
    expect(splitWait(null)).toEqual({ amount: '', unitMinutes: 1 })
  })
})
