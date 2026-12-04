import {
  EVENT_STATUS_LABELS,
  PRIORITY_LABELS,
  STATUS_CATEGORY_LABELS,
} from '@/composables/useFormat'

/**
 * Beschriftungen für Aufzählungswerte im Regel-Builder.
 *
 * Aus den bestehenden Beschriftungen der Oberfläche — der Builder erfindet
 * keine eigenen Texte, sonst hiesse dieselbe Priorität im Formular „Hoch"
 * und in der Regel „HIGH".
 */
export function optionLabel(fieldKey: string, value: string): string {
  if (fieldKey === 'priority') return PRIORITY_LABELS[value] ?? value
  if (fieldKey === 'statusCategory') return STATUS_CATEGORY_LABELS[value] ?? value
  if (fieldKey === 'status') return EVENT_STATUS_LABELS[value] ?? value
  return value
}
