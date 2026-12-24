import { createHash } from 'node:crypto'
import { dictationJsonSchema } from '../dictation-model-schema'
import { DICTATION_SYSTEM_PROMPT } from '../dictation-prompt'

const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/**
 * Kurze Prüfsummen von Anleitung und Schema: Sie sagen, mit welcher Fassung
 * ein aufbewahrtes Diktat aufgeteilt wurde.
 */
export const DICTATION_PROMPT_HASH = fingerprint(DICTATION_SYSTEM_PROMPT)
export const DICTATION_SCHEMA_HASH = fingerprint(JSON.stringify(dictationJsonSchema()))
