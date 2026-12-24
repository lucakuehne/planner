import { describe, expect, it } from 'vitest'
import type { DictationTargetCandidate } from '../contracts/dictation.js'
import { HEUTE, SHOPS, context, modelEntry, said } from './__fixtures__/entwurf.js'
import { applyChange, selectedCandidate } from './change.js'
import { draftFromModelEntry } from './draft-from-model.js'
import { answerModelKind, focusOnTarget, titleCloseness, withFixedTarget } from './target-answer.js'
import { taskSnapshot } from './target-snapshot.js'

/**
 * «Antwort sagen» im Durchgang Vervollständigen (Paket V2,
 * `docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.3): höchstens eine
 * Änderung für genau den festen Eintrag, der Rest fällt weg.
 */

const AUTO = { kind: 'TASK' as const, title: 'Auto waschen' }

describe('Antwort für einen festen Eintrag', () => {
  it('nimmt die Änderung der KI und setzt sie auf den festen Eintrag', () => {
    const answer = focusOnTarget(
      [
        modelEntry({
          kind: 'CHANGE',
          changeOp: 'UPDATE',
          targetKind: 'NONE',
          targetTitle: 'Autowäsche',
          targetPlace: 'Hinwil',
          durationMinutes: 30,
          places: ['Waschstrasse Hinwil', 'Waschstrasse Wetzikon'],
          unsure: ['targetTitle', 'places'],
        }),
      ],
      AUTO,
    )
    expect(answer.discarded).toBe(0)
    expect(answer.entry).toMatchObject({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'TASK',
      targetTitle: 'Auto waschen',
      targetPlace: '',
      durationMinutes: 30,
      places: ['Waschstrasse Hinwil', 'Waschstrasse Wetzikon'],
      // Was den gewählten Eintrag betrifft, ist nicht mehr unsicher; der Rest bleibt.
      unsure: ['places'],
    })
  })

  it('macht aus einem neu erfassten Eintrag derselben Art eine Änderung, ohne umzubenennen', () => {
    const answer = focusOnTarget(
      [modelEntry({ kind: 'TASK', title: 'Auto waschen bei Hinwil', durationMinutes: 60 })],
      AUTO,
    )
    expect(answer.entry).toMatchObject({ kind: 'CHANGE', title: '', durationMinutes: 60 })
    // Auch ein Eintrag ohne Art (UNKNOWN) zählt als Antwort.
    expect(focusOnTarget([modelEntry({ kind: 'UNKNOWN' })], AUTO).entry?.kind).toBe('CHANGE')
  })

  it('verwirft alles, was andere Einträge betrifft, und zählt es', () => {
    const answer = focusOnTarget(
      [
        modelEntry({ kind: 'EVENT', title: 'Zahnarzt', location: 'Praxis Meier' }),
        modelEntry({
          kind: 'CHANGE',
          changeOp: 'UPDATE',
          targetKind: 'EVENT',
          targetTitle: 'Zahnarzt',
        }),
        modelEntry({ kind: 'CHANGE', changeOp: 'UPDATE', targetKind: 'TASK', durationMinutes: 30 }),
        modelEntry({ kind: 'PURCHASE', title: 'Milch' }),
      ],
      AUTO,
    )
    expect(answer.entry?.durationMinutes).toBe(30)
    expect(answer.discarded).toBe(3)
  })

  it('«erledigt» und «löschen» gehören nicht in den Durchgang', () => {
    const answer = focusOnTarget(
      [modelEntry({ kind: 'CHANGE', changeOp: 'DELETE', targetKind: 'TASK' })],
      AUTO,
    )
    expect(answer).toEqual({ entry: null, discarded: 1 })
    expect(focusOnTarget([], AUTO)).toEqual({ entry: null, discarded: 0 })
  })

  it('nimmt unter mehreren Änderungen die zum festen Eintrag, in jeder Reihenfolge', () => {
    const steuer = modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'TASK',
      targetTitle: 'Steuererklärung',
      durationMinutes: 120,
    })
    const auto = modelEntry({
      kind: 'CHANGE',
      changeOp: 'UPDATE',
      targetKind: 'TASK',
      targetTitle: 'Auto waschen',
      durationMinutes: 30,
    })
    for (const entries of [
      [steuer, auto],
      [auto, steuer],
    ]) {
      const answer = focusOnTarget(entries, AUTO)
      expect(answer.entry?.durationMinutes).toBe(30)
      expect(answer.discarded).toBe(1)
    }
    // Ohne genannten Titel («das hier») gilt die Änderung dem festen Eintrag.
    const here = modelEntry({ ...auto, targetTitle: '' })
    expect(focusOnTarget([steuer, here], AUTO).entry?.durationMinutes).toBe(30)
    // Umschrieben («Autowäsche») passt besser als ein anderer Eintrag.
    const paraphrase = modelEntry({ ...auto, targetTitle: 'Autowäsche' })
    expect(focusOnTarget([steuer, paraphrase], AUTO).entry?.durationMinutes).toBe(30)
  })

  it('nimmt keine von mehreren Änderungen, die alle andere Einträge nennen', () => {
    const other = (title: string) =>
      modelEntry({ kind: 'CHANGE', changeOp: 'UPDATE', targetKind: 'TASK', targetTitle: title })
    expect(focusOnTarget([other('Steuererklärung'), other('Velo putzen')], AUTO)).toEqual({
      entry: null,
      discarded: 2,
    })
  })

  it('ein neuer Eintrag mit fremdem Titel neben anderem wird keine Änderung', () => {
    const answer = focusOnTarget(
      [
        modelEntry({ kind: 'TASK', title: 'Steuern', dueDate: said('2026-12-04', 'WEEKDAY') }),
        modelEntry({ kind: 'PURCHASE', title: 'Milch' }),
      ],
      AUTO,
    )
    expect(answer).toEqual({ entry: null, discarded: 2 })
    // Passt der Titel, gilt er als Antwort, auch neben anderem.
    const fits = focusOnTarget(
      [
        modelEntry({ kind: 'PURCHASE', title: 'Milch' }),
        modelEntry({ kind: 'TASK', title: 'Auto waschen', durationMinutes: 30 }),
      ],
      AUTO,
    )
    expect(fits.entry?.durationMinutes).toBe(30)
    expect(fits.discarded).toBe(1)
  })

  it('titleCloseness: gleich, enthalten, offen, verwandt, fremd', () => {
    expect(titleCloseness('auto  WASCHEN', 'Auto waschen')).toBe(4)
    expect(titleCloseness('Auto waschen', 'Auto waschen bei Hinwil')).toBe(3)
    expect(titleCloseness('', 'Auto waschen')).toBe(2)
    expect(titleCloseness('Autowäsche', 'Auto waschen')).toBe(1)
    expect(titleCloseness('Steuererklärung', 'Auto waschen')).toBe(0)
  })

  it('Besorgungen heissen bei der KI PURCHASE', () => {
    expect(answerModelKind('ITEM')).toBe('PURCHASE')
    const answer = focusOnTarget([modelEntry({ kind: 'PURCHASE', places: ['Coop'] })], {
      kind: 'ITEM',
      title: 'Milch',
    })
    expect(answer.entry).toMatchObject({ kind: 'CHANGE', targetKind: 'PURCHASE' })
  })

  it('die Karte hat genau einen Kandidaten, gewählt; «nachher» rechnet sich daraus', () => {
    const entry = focusOnTarget(
      [
        modelEntry({
          kind: 'TASK',
          durationMinutes: 30,
          dueDate: said('2026-12-04', 'WEEKDAY', { weekday: 5 }),
        }),
      ],
      AUTO,
    ).entry!
    const draft = draftFromModelEntry(entry, context())
    expect(draft.kind).toBe('CHANGE')
    if (draft.kind !== 'CHANGE') return
    const candidate: DictationTargetCandidate = {
      entityKind: 'TASK',
      entityId: '11111111-1111-4111-8111-111111111111',
      label: 'Aufgabe Auto waschen',
      score: 1,
      before: taskSnapshot({
        title: 'Auto waschen',
        earliestStartAt: null,
        latestEndAt: null,
        estimatedMinutes: null,
        statusCategory: 'OPEN',
        places: [],
        errand: false,
        openSteps: [],
        parent: null,
      }),
    }
    const fixed = withFixedTarget(draft, candidate, { today: HEUTE, shops: SHOPS })
    expect(fixed.targetState).toBe('FOUND')
    expect(selectedCandidate(fixed)?.entityId).toBe(candidate.entityId)
    expect(fixed.flags.filter((f) => f.level === 'INVALID')).toEqual([])
    const applied = applyChange(candidate.before, 'UPDATE', fixed.changes)
    expect(applied.touched).toEqual(expect.arrayContaining(['estimatedMinutes', 'dates']))
    expect(applied.after).toMatchObject({ estimatedMinutes: 30, dueDate: '2026-12-04' })
  })
})
