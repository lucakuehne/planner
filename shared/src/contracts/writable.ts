import { eventWritableFields } from './events.js'
import { taskWritableFields } from './tasks.js'

/**
 * Die Namen der schreibbaren Felder, aus den Verträgen abgeleitet.
 *
 * Eigene Datei, und abgeleitet statt danebengestellt: eine zweite Handliste
 * in der Automatisierung wäre genau die Drift, gegen die `/shared` gebaut ist
 * — ein Feld, das ein Formular kennt und eine Regel nicht, oder umgekehrt.
 */
export const taskWritableFieldKeys: readonly string[] = Object.keys(taskWritableFields)

export const eventWritableFieldKeys: readonly string[] = Object.keys(eventWritableFields)
