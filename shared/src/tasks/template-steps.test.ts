import { describe, expect, it } from 'vitest'
import {
  readTemplateStep,
  stepTemplatePayloadSchema,
  templateSteps,
  type TemplateDto,
} from '../contracts/templates.js'
import type { StatusCategory } from '../constants.js'
import { stepsToTemplate, type StepForTemplate } from './template-steps.js'

/** Schritte aus «A», «B<A:50», «C<B,A»; `state` setzt den Status einzelner. */
function flow(specs: string[], state: Record<string, StatusCategory> = {}): StepForTemplate[] {
  const statusOf = (title: string) => state[title] ?? 'OPEN'
  return specs.map((spec) => {
    const [title = '', edges = ''] = spec.split('<')
    return {
      id: title.toLowerCase(),
      title,
      descriptionMd: null,
      estimatedDurationMinutes: null,
      statusCategory: statusOf(title),
      places: [],
      shopId: null,
      blockedBy: edges
        .split(',')
        .filter(Boolean)
        .map((edge) => {
          const [name = '', wait] = edge.split(':')
          return {
            id: name.toLowerCase(),
            title: name,
            statusCategory: statusOf(name),
            waitMinutes: wait ? Number(wait) : null,
          }
        }),
    }
  })
}

/** «A», «B<:50» (nach vorherigem, 50 Minuten); Verluste als «C<A». */
function result(steps: StepForTemplate[]) {
  const { steps: payloads, losses } = stepsToTemplate(steps)
  return {
    steps: payloads.map(
      (step) =>
        step.title +
        (step.afterPrevious ? '<' : '') +
        (step.waitMinutesAfterPrevious ? `:${step.waitMinutesAfterPrevious}` : ''),
    ),
    losses: losses.map((loss) => `${loss.step}<${loss.blocker}`),
  }
}

describe('stepsToTemplate', () => {
  it('behält Reihenfolge, «nach vorherigem» und Wartezeit; Lücken bleiben Lücken', () => {
    expect(result(flow(['A', 'B<A:50', 'C', 'D<C']))).toEqual({
      steps: ['A', 'B<:50', 'C', 'D<'],
      losses: [],
    })
  })

  it('trägt Notiz, Dauer und lebende Orte, ohne leere Felder', () => {
    const [step] = flow(['A'])
    const place = { name: 'x', kind: 'STORE' as const, websiteUrl: null }
    const full = {
      ...step!,
      descriptionMd: '60 Grad',
      estimatedDurationMinutes: 10,
      places: [
        { ...place, id: 'lebt', deleted: false },
        { ...place, id: 'tot', deleted: true },
      ],
    }
    expect(stepsToTemplate([full]).steps).toEqual([
      {
        title: 'A',
        descriptionMd: '60 Grad',
        estimatedDurationMinutes: 10,
        placeIds: ['lebt'],
        afterPrevious: false,
        waitMinutesAfterPrevious: null,
      },
    ])
    expect(stepsToTemplate([step!]).steps).toEqual([
      { title: 'A', afterPrevious: false, waitMinutesAfterPrevious: null },
    ])
  })

  it('der Ort eines Gangs wird ein möglicher Ort', () => {
    const [step] = flow(['Einkaufen'])
    expect(stepsToTemplate([{ ...step!, shopId: 'laden' }]).steps[0]!.placeIds).toEqual(['laden'])
  })

  it('erledigte gehen mit, abgebrochene nicht', () => {
    const steps = flow(['A', 'B<A:50', 'C'], { A: 'DONE', C: 'CANCELLED' })
    expect(result(steps)).toEqual({ steps: ['A', 'B<:50'], losses: [] })
  })

  it('überbrückt abgebrochene mit der Wartezeit nach dem Vorgänger, auch mehrere', () => {
    expect(result(flow(['A', 'B<A:50', 'C<B:120'], { B: 'CANCELLED' }))).toEqual({
      steps: ['A', 'C<:50'],
      losses: [],
    })
    const chain = flow(['A', 'B<A:50', 'C<B:120', 'D<C:5'], { B: 'CANCELLED', C: 'CANCELLED' })
    expect(result(chain)).toEqual({ steps: ['A', 'D<:50'], losses: [] })
  })

  it('zwei Wege zum selben Vorgänger: die längere Wartezeit gilt', () => {
    for (const own of [10, 90]) {
      const steps = flow(['A', 'B<A:50', `C<A:${own},B`], { B: 'CANCELLED' })
      expect(result(steps)).toEqual({ steps: ['A', `C<:${Math.max(own, 50)}`], losses: [] })
    }
  })

  it('nennt weitere, nicht direkt vorherige, spätere und fremde Vorgänger', () => {
    expect(result(flow(['A<C', 'B', 'C<B:5,A', 'D<B', 'E<Fremd']))).toEqual({
      steps: ['A', 'B', 'C<:5', 'D', 'E'],
      losses: ['A<C', 'C<A', 'D<B', 'E<Fremd'],
    })
  })

  it('ein abgebrochener Vorgänger ausserhalb hält nichts auf und ist kein Verlust', () => {
    expect(result(flow(['A<Fremd'], { Fremd: 'CANCELLED' }))).toEqual({ steps: ['A'], losses: [] })
  })

  it('ist der erste abgebrochen, wartet der nächste auf nichts', () => {
    expect(result(flow(['A', 'B<A:50'], { A: 'CANCELLED' }))).toEqual({ steps: ['B'], losses: [] })
  })
})

describe('Schritt einer Vorlage', () => {
  const parse = (body: Record<string, unknown>) =>
    stepTemplatePayloadSchema.safeParse({ title: 'A', ...body })

  it('Wartezeit 1 Minute bis 7 Tage und nur mit «nach vorherigem»', () => {
    const wait = (minutes: number, afterPrevious = true) =>
      parse({ afterPrevious, waitMinutesAfterPrevious: minutes }).success
    expect([wait(1), wait(10_080)]).toEqual([true, true])
    expect([wait(0), wait(10_081), wait(1.5), wait(5, false)]).toEqual([false, false, false, false])
    expect(parse({}).data).toEqual({
      title: 'A',
      afterPrevious: false,
      waitMinutesAfterPrevious: null,
    })
    expect(parse({ title: ' ' }).success).toBe(false)
  })

  it('streift Status, Daten und Zuständigkeit ab', () => {
    const step = parse({ statusId: 'x', latestEndAt: '2026-01-01', assigneeUserId: 'y' }).data
    expect(Object.keys(step!).sort()).toEqual([
      'afterPrevious',
      'title',
      'waitMinutesAfterPrevious',
    ])
  })

  it('liest nachsichtig: Unbrauchbares wird zur Vorgabe, der erste wartet nie', () => {
    const payload = { title: 'B', estimatedDurationMinutes: -1, afterPrevious: true }
    const wait = { waitMinutesAfterPrevious: 50 }
    expect(readTemplateStep({ ...payload, ...wait }, false)).toEqual({
      title: 'B',
      descriptionMd: null,
      estimatedDurationMinutes: null,
      placeIds: [],
      afterPrevious: true,
      waitMinutesAfterPrevious: 50,
    })
    expect(readTemplateStep({ ...payload, ...wait }, true)).toMatchObject({
      afterPrevious: false,
      waitMinutesAfterPrevious: null,
    })
    expect(readTemplateStep({}, false).title).toBe('Schritt')
  })

  it('templateSteps: nur die Schritte, nach Position', () => {
    const item = (position: number, title: string): TemplateDto['items'][number] => ({
      id: String(position),
      position,
      parentItemId: position === 0 ? null : '0',
      entityType: 'TASK',
      payload: { title, afterPrevious: true },
    })
    const items = [item(2, 'Zwei'), item(0, 'Wurzel'), item(1, 'Eins')]
    expect(templateSteps({ items }).map((step) => [step.title, step.afterPrevious])).toEqual([
      ['Eins', false],
      ['Zwei', true],
    ])
    expect(templateSteps({ items: [item(0, 'Wurzel')] })).toEqual([])
  })
})
