import { z } from 'zod'
import {
  DICTATION_CHANGE_OPS,
  DICTATION_DRAFT_KINDS,
  DICTATION_ENTITY_KINDS,
  DICTATION_MAX_ENTRIES,
  DICTATION_MAX_TEXT_CHARS,
  DICTATION_STEPS_WIRE_MAX,
  dictationChangeValuesSchema,
  dictationEventDraftSchema,
  dictationItemDraftSchema,
  dictationShipmentDraftSchema,
  dictationTaskDraftSchema,
  dictationUntypedDraftSchema,
} from './dictation.js'

/**
 * Aufbewahrte Diktate («Proben»), um aus Fehlern der Erkennung zu lernen
 * (`docs/entwurf-mehrteilige-aufgaben.md`, 9 und 14; Paket P0).
 *
 * Eine Probe ist **ein** aufgeteilter Text (eine `parseId`) samt dem, was die
 * KI vorschlug und was davon übernommen wurde. Das Gerät schickt sie einmal,
 * wenn der Durchgang zu Ende ist (übernommen oder verworfen), getrennt vom
 * Übernehmen. Ob gespeichert wird, entscheidet der Server: Schalter der
 * Person (`dictationSamplesEnabled`) oder «Schlecht erkannt – aufbewahren»
 * (`flagged`).
 */

/** Wählbare Aufbewahrung in Tagen. */
export const DICTATION_SAMPLE_DAYS = [30, 90, 365] as const
export type DictationSampleDays = (typeof DICTATION_SAMPLE_DAYS)[number]
export const DICTATION_SAMPLE_DEFAULT_DAYS: DictationSampleDays = 90
export const DICTATION_SAMPLE_NOTE_MAX_CHARS = 500
/** So viele Zeilen liefert die Liste auf einmal. */
export const DICTATION_SAMPLES_PAGE = 50

/** `setting`: über den Schalter; `manual`: über den Knopf «Schlecht erkannt». */
export const DICTATION_SAMPLE_SOURCES = ['setting', 'manual'] as const
export type DictationSampleSource = (typeof DICTATION_SAMPLE_SOURCES)[number]

/** Unverändert übernommen, bearbeitet übernommen, nicht übernommen. */
export const DICTATION_SAMPLE_RESULTS = ['KEPT', 'EDITED', 'DISCARDED'] as const
export type DictationSampleResult = (typeof DICTATION_SAMPLE_RESULTS)[number]

// ── Senden ───────────────────────────────────────────────────────────────────

/**
 * Der Inhalt einer Karte ohne alles, was die App selbst nachführt (Marken,
 * Hinweise, Duplikat, «wieder auf die Liste», Verknüpfung des Termin-Orts)
 * und ohne Tags (zurzeit ausgeblendet). So zählt nur als Korrektur, was die
 * Person geändert hat.
 */
const derived = { fragment: true, flags: true, hints: true, duplicate: true } as const

export const dictationSampleDraftSchema = z.discriminatedUnion('kind', [
  // Vorlage und Gang rechnet die App; über die Erkennung sagen sie nichts.
  dictationTaskDraftSchema.omit({ ...derived, tagIds: true, template: true, errands: true }),
  dictationEventDraftSchema.omit({ ...derived, tagIds: true, placeId: true }),
  dictationItemDraftSchema.omit({ ...derived, relist: true }),
  dictationShipmentDraftSchema.omit(derived),
  dictationUntypedDraftSchema.omit(derived),
  z.object({
    kind: z.literal('CHANGE'),
    title: z.string().max(500),
    op: z.enum(DICTATION_CHANGE_OPS).nullable(),
    /** Der gewählte bestehende Eintrag; `null` = keiner gefunden oder noch keiner gewählt. */
    target: z
      .object({
        entityKind: z.enum(DICTATION_ENTITY_KINDS),
        entityId: z.string().max(120),
        label: z.string().max(300),
      })
      .nullable(),
    changes: dictationChangeValuesSchema.omit({ placeId: true }),
  }),
])
export type DictationSampleDraft = z.infer<typeof dictationSampleDraftSchema>

export const dictationSampleWireCardSchema = z.object({
  entryId: z.uuid(),
  /** Der Modelleintrag ohne Platzhalter (`compactModelEntry`); der Server ergänzt und prüft ihn. */
  modelEntry: z.record(z.string(), z.unknown()),
  /** Was die Prüfliste nach dem Aufteilen zeigte. */
  proposed: dictationSampleDraftSchema,
  /** Was übernommen wurde; `null` = nicht übernommen. */
  adopted: dictationSampleDraftSchema.nullable(),
  /** Nicht übernommen und als mögliches Duplikat markiert: richtig erkannt, nur schon vorhanden. */
  duplicate: z.boolean().default(false),
  /**
   * «Als eigene Aufgaben»: Unteraufgaben dieser Karte, die die Person als eigene
   * Einträge übernommen hat (die KI hat sie zu Unrecht zusammengefasst).
   */
  separate: z.array(dictationSampleDraftSchema).max(DICTATION_STEPS_WIRE_MAX).default([]),
  /**
   * Felder, deren übernommener Wert aus einer Rückfrage der Karte stammt
   * (`answeredFields`): keine Korrektur an der KI. Ältere Geräte schicken es nicht.
   */
  answered: z.array(z.string()).default([]).catch([]),
})
export type DictationSampleWireCard = z.infer<typeof dictationSampleWireCardSchema>

export const dictationSampleRequestSchema = z.object({
  /** Die Prüfliste (Gerät); kann mehrere Texte umfassen. */
  dictationId: z.uuid(),
  /** Der Lauf; je Lauf gibt es höchstens eine Probe. */
  parseId: z.uuid(),
  text: z.string().trim().min(1).max(DICTATION_MAX_TEXT_CHARS),
  /** Der wirksame Zeitpunkt des Diktats («morgen» rechnet ab hier). */
  dictatedAt: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Erwartet wird ein ISO-8601-Zeitstempel.'),
  /** «Antwort sagen» im Durchgang Vervollständigen: ein fester Eintrag, höchstens eine Karte. */
  answer: z.boolean().default(false),
  /** «Schlecht erkannt – aufbewahren»: gilt auch bei ausgeschaltetem Schalter. */
  flagged: z.boolean().default(false),
  note: z.string().trim().max(DICTATION_SAMPLE_NOTE_MAX_CHARS).nullable().default(null),
  cards: z.array(dictationSampleWireCardSchema).min(1).max(DICTATION_MAX_ENTRIES),
})
export type DictationSampleRequest = z.infer<typeof dictationSampleRequestSchema>

export const dictationSampleStoredSchema = z.object({
  /** `false`: Schalter aus oder Lauf unbekannt; das Gerät schickt nicht nochmals. */
  stored: z.boolean(),
})
export type DictationSampleStored = z.infer<typeof dictationSampleStoredSchema>

// ── Gespeichert ──────────────────────────────────────────────────────────────

/** Ein Wert zum Anzeigen und Vergleichen; Orte stehen mit ihrem Namen da. */
export const dictationSampleValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
])
export type DictationSampleValue = z.infer<typeof dictationSampleValueSchema>

export const dictationSampleSideSchema = z.object({
  kind: z.enum(DICTATION_DRAFT_KINDS),
  values: z.record(z.string(), dictationSampleValueSchema),
})
export type DictationSampleSide = z.infer<typeof dictationSampleSideSchema>

export const dictationSampleCardSchema = z.object({
  entryId: z.string(),
  result: z.enum(DICTATION_SAMPLE_RESULTS),
  duplicate: z.boolean(),
  /**
   * Feld, Vorschlag der KI, übernommener Wert; `kind` = andere Art. Bei KEPT
   * nur Beantwortetes.
   */
  changes: z.array(
    z.object({
      field: z.string(),
      before: dictationSampleValueSchema,
      after: dictationSampleValueSchema,
      /** Antwort auf eine Rückfrage, keine Korrektur. Fehlt bei älteren Proben. */
      answered: z.boolean().optional(),
    }),
  ),
  proposed: dictationSampleSideSchema,
  adopted: dictationSampleSideSchema.nullable(),
  /** Unteraufgaben, die als eigene Einträge übernommen wurden. */
  separate: z.array(dictationSampleSideSchema).default([]),
})
export type DictationSampleCard = z.infer<typeof dictationSampleCardSchema>

// ── Ansicht ──────────────────────────────────────────────────────────────────

export const dictationSampleListItemSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  dictatedAt: z.string(),
  /** Die ersten 60 Zeichen. */
  excerpt: z.string(),
  source: z.enum(DICTATION_SAMPLE_SOURCES),
  note: z.string().nullable(),
  answer: z.boolean(),
  /** «Behalten»: vom automatischen Löschen ausgenommen (wie jeder Messfall). */
  keep: z.boolean(),
  /** Geht beim Export in die Messreihe mit und läuft bis dahin nicht ab, auch ohne `keep`. */
  evalCase: z.boolean(),
  kept: z.number().int(),
  edited: z.number().int(),
  discarded: z.number().int(),
})
export type DictationSampleListItem = z.infer<typeof dictationSampleListItemSchema>

export const dictationSampleListSchema = z.object({
  /** Alle eigenen, nicht nur die gelieferten. */
  total: z.number().int(),
  evalCases: z.number().int(),
  items: z.array(dictationSampleListItemSchema),
})
export type DictationSampleList = z.infer<typeof dictationSampleListSchema>

export const dictationSampleDetailSchema = dictationSampleListItemSchema.extend({
  text: z.string(),
  model: z.string(),
  cards: z.array(dictationSampleCardSchema),
})
export type DictationSampleDetail = z.infer<typeof dictationSampleDetailSchema>

export const dictationSampleUpdateSchema = z.object({
  keep: z.boolean().optional(),
  evalCase: z.boolean().optional(),
})
export type DictationSampleUpdate = z.infer<typeof dictationSampleUpdateSchema>

export const dictationSamplesDeletedSchema = z.object({ deleted: z.number().int() })
export type DictationSamplesDeleted = z.infer<typeof dictationSamplesDeletedSchema>

/**
 * Die markierten Proben im Format der Messreihe
 * (`backend/scripts/dictation-eval/README.md`). Gehört nur in die
 * gitignorierte `dataset.local.json`, nie ins Repo: Es sind echte Diktate.
 */
export const dictationSampleExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  cases: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      text: z.string(),
      focus: z.array(z.string()),
      /** Bezugszeit, Orte und Tags dieses Falls statt des festen Kontexts der Messreihe. */
      context: z.object({
        dictatedAt: z.string(),
        timezone: z.string(),
        today: z.string(),
        todayWeekday: z.string(),
        shops: z.array(z.string()),
        onlineShops: z.array(z.string()),
        tags: z.array(z.string()),
      }),
      /**
       * Felder, die die KI leer liess und die Person ergänzt hat: Ob sie gesagt
       * wurden, weiss nur, wer den Text liest. Der Bewerter beachtet das nicht.
       */
      checkByHand: z.array(z.string()).optional(),
      expected: z.object({
        countExact: z.boolean(),
        maxEntries: z.number().int().optional(),
        entries: z.array(
          z.object({
            kind: z.string(),
            titleAny: z.array(z.string()),
            fields: z.record(z.string(), z.unknown()),
            mustNotHave: z.array(z.string()).optional(),
          }),
        ),
      }),
    }),
  ),
})
export type DictationSampleExport = z.infer<typeof dictationSampleExportSchema>
