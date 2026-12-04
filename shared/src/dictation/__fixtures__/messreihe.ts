import type { DictationModelEntry } from '../model-entry.js'
import { modelEntry } from './entwurf.js'

/**
 * Echte Antworten der Messreihe vom 02.12.2026 (32 erfundene Diktate, alle
 * schemagültig), kopiert aus
 * `backend/scripts/dictation-eval/results/run-2026-12-02T155610Z.json`
 * (`cases[].output.entries`, flache Form). Nur Felder mit Platzhalterwert
 * (`''`, `0`, `NONE`, `false`, `[]`, leeres Datum bzw. leere Uhrzeit) sind
 * weggelassen; `modelEntry` ergänzt sie wieder. Sonst unverändert.
 *
 * Kontext der Messreihe (Befund B-6): 2026-12-02T09:15:00+01:00, heute
 * 2026-12-02 (Mi), Läden Coop, Migros, Coop City, Coop Bahnhof, Post Bahnhof,
 * Galaxus, Zalando, Apotheke, Tags Arbeit, Familie, Haus (`SHOPS`, `TAGS` in
 * `entwurf.ts`).
 *
 * Ein Test prüft, dass jeder Eintrag `dictationModelEntrySchema` erfüllt.
 */
export const MESSREIHE: Record<string, DictationModelEntry[]> = {
  'd01-gemischt-unterwegs': [
    modelEntry({
      kind: 'EVENT',
      title: 'Zahnarzt',
      fragment: 'Morgen um halb drei Zahnarzt',
      date: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
      startTime: { value: '14:30', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Milch',
      fragment: 'Milch, Brot und Eier beim Coop holen',
      shop: 'Coop',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Brot',
      fragment: 'Milch, Brot und Eier beim Coop holen',
      shop: 'Coop',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Eier',
      fragment: 'Milch, Brot und Eier beim Coop holen',
      shop: 'Coop',
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Steuererklärung abschicken',
      fragment: 'bis Freitag die Steuererklärung abschicken',
      dueDate: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
    }),
  ],
  'd02-dauer-gesagt': [
    modelEntry({
      kind: 'EVENT',
      title: 'Teamsitzung',
      fragment: 'Am Montag um zehn eine Stunde Teamsitzung',
      tags: ['Arbeit'],
      durationMinutes: 60,
      date: { value: '2026-12-07', basis: 'WEEKDAY', weekday: 1, offset: 0 },
      startTime: { value: '10:00', basis: 'BARE' },
    }),
  ],
  'd03-laden-nur-teil': [
    modelEntry({
      kind: 'PURCHASE',
      title: 'Milch',
      fragment: 'Zwei Liter Milch',
      quantity: '2 Liter',
    }),
    modelEntry({ kind: 'PURCHASE', title: 'Eier', fragment: 'sechs Eier', quantity: '6 Stück' }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Waschmittel',
      fragment: 'in der Migros noch Waschmittel',
      shop: 'Migros',
    }),
  ],
  'd04-korrektur-im-satz': [
    modelEntry({
      kind: 'EVENT',
      title: 'Treffen mit Sandra',
      fragment: 'Treffen mit Sandra am Dienstag, nein, nicht Dienstag, Freitag um zehn im Büro',
      location: 'Büro',
      date: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      startTime: { value: '10:00', basis: 'BARE' },
    }),
  ],
  'd05-wort-termin-taeuscht': [
    modelEntry({
      kind: 'TASK',
      title: 'Coiffeur anrufen und Termin abmachen',
      fragment: 'Coiffeur anrufen und einen Termin abmachen',
    }),
  ],
  'd06-fuellwoerter': [
    modelEntry({
      kind: 'TASK',
      title: 'Velopumpe dem Nachbarn zurückbringen',
      fragment: 'die Velopumpe dem Nachbarn zurückbringen',
    }),
  ],
  'd07-aufgabe-mit-uhrzeit': [
    modelEntry({
      kind: 'TASK',
      title: 'Abfallsack rausstellen',
      fragment: 'Morgen früh um sieben den Abfallsack rausstellen',
      onDate: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
      startTime: { value: '07:00', basis: 'EXACT' },
    }),
  ],
  'd08-gleicher-wochentag': [
    modelEntry({
      kind: 'EVENT',
      title: 'Elternabend',
      fragment: 'Am Mittwoch um 19 Uhr Elternabend in der Schule',
      location: 'Schule',
      date: { value: '2026-12-09', basis: 'WEEKDAY', weekday: 3, offset: 0 },
      startTime: { value: '19:00', basis: 'EXACT' },
    }),
  ],
  'd09-zeitraum-geburtstag': [
    modelEntry({
      kind: 'EVENT',
      title: 'Besuch bei den Grosseltern',
      fragment: 'Vom 23. bis 27. Dezember sind wir bei den Grosseltern in Chur',
      tags: ['Familie'],
      allDay: true,
      location: 'Chur',
      date: { value: '2026-12-23', basis: 'NO_YEAR', weekday: 0, offset: 0 },
      endDate: { value: '2026-12-27', basis: 'NO_YEAR', weekday: 0, offset: 0 },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Geburtstag Anna',
      fragment: 'Samstag hat Anna Geburtstag',
      allDay: true,
      showAsFree: true,
      date: { value: '2026-12-05', basis: 'WEEKDAY', weekday: 6, offset: 0 },
    }),
  ],
  'd10-relative-fristen': [
    modelEntry({
      kind: 'TASK',
      title: 'Projektbericht abgeben',
      fragment: 'In zwei Wochen muss der Projektbericht abgegeben sein',
      tags: ['Arbeit'],
      dueDate: { value: '2026-12-16', basis: 'WEEKS_OFFSET', weekday: 0, offset: 2 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Miete überweisen',
      fragment: 'Ende Monat die Miete überweisen, das ist dringend',
      priority: 'URGENT',
      dueDate: { value: '2026-12-31', basis: 'MONTH_END', weekday: 0, offset: 0 },
    }),
  ],
  'd11-unklare-art': [
    modelEntry({
      kind: 'UNKNOWN',
      title: 'Wegen der Versicherung',
      fragment: 'Irgendwas wegen der Versicherung noch',
      unsure: ['kind'],
    }),
  ],
  'd12-wiederholung': [
    modelEntry({
      kind: 'TASK',
      title: 'Altpapier rausstellen',
      fragment: 'Jeden Montag Altpapier rausstellen',
      recurrence: 'jeden Montag',
      onDate: { value: '2026-12-07', basis: 'WEEKDAY', weekday: 1, offset: 0 },
    }),
  ],
  'd13-erkennungsfehler': [
    modelEntry({
      kind: 'PURCHASE',
      title: 'Rüebli',
      fragment: 'Rüben Lee, Butter und Milch',
      recognitionFixes: [{ heard: 'Rüben Lee', corrected: 'Rüebli' }],
      unsure: ['title'],
    }),
    modelEntry({ kind: 'PURCHASE', title: 'Butter', fragment: 'Rüben Lee, Butter und Milch' }),
    modelEntry({ kind: 'PURCHASE', title: 'Milch', fragment: 'Rüben Lee, Butter und Milch' }),
  ],
  'd14-schon-vorhanden': [
    modelEntry({
      kind: 'EVENT',
      title: 'Zahnarzt',
      fragment: 'Am Donnerstag um drei Zahnarzt',
      date: { value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
      startTime: { value: '15:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Steuererklärung abschicken',
      fragment: 'die Steuererklärung abschicken',
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Paket',
      fragment: 'das Paket mit der Nummer 99 00 1234 5678 kommt am Freitag',
      shipmentType: 'EXPECTED',
      tracking: '99 00 1234 5678',
      expectedOn: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
    }),
  ],
  'd15-aehnlich-nicht-gleich': [
    modelEntry({
      kind: 'EVENT',
      title: 'Zahnarztkontrolle',
      fragment: 'Am Donnerstag um drei Zahnarztkontrolle',
      date: { value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
      startTime: { value: '15:00', basis: 'BARE' },
    }),
    modelEntry({ kind: 'TASK', title: 'Steuern erledigen', fragment: 'Steuern erledigen' }),
  ],
  'd16-zweimal-genannt': [
    modelEntry({
      kind: 'PURCHASE',
      title: 'Milch',
      fragment: 'Milch und Brot beim Coop',
      shop: 'Coop',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Brot',
      fragment: 'Milch und Brot beim Coop',
      shop: 'Coop',
    }),
    modelEntry({ kind: 'PURCHASE', title: 'Milch', fragment: 'und Milch nicht vergessen' }),
  ],
  'd17-unbekannter-laden': [
    modelEntry({
      kind: 'PURCHASE',
      title: 'Vogelfutter',
      fragment: 'Vogelfutter in der Landi',
      shop: 'Landi',
    }),
  ],
  'd18-sendungen': [
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Paket',
      fragment: 'Paket auf der Post Bahnhof abholen bis 12. Dezember',
      shipmentType: 'READY',
      pickupPlace: 'Post Bahnhof',
      pickupUntil: { value: '2026-12-12', basis: 'NO_YEAR', weekday: 0, offset: 0 },
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Zalando-Schuhe',
      fragment: 'die Zalando-Schuhe bis Ende nächster Woche zurückschicken',
      shipmentType: 'RETURN',
      merchant: 'Zalando',
      sendBy: { value: '2026-12-11', basis: 'WEEK_END', weekday: 0, offset: 1 },
    }),
  ],
  'd19-uebermorgen-wochenende': [
    modelEntry({
      kind: 'TASK',
      title: 'Velo in den Service bringen',
      fragment: 'Übermorgen das Velo in den Service bringen',
      onDate: { value: '2026-12-04', basis: 'TODAY_OFFSET', weekday: 0, offset: 2 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Fenster putzen',
      fragment: 'am Wochenende die Fenster putzen, das ist wichtig',
      tags: ['Haus'],
      priority: 'HIGH',
      dueDate: { value: '2026-12-06', basis: 'WEEKEND', weekday: 0, offset: 0 },
      fromDate: { value: '2026-12-05', basis: 'WEEKEND', weekday: 0, offset: 0 },
    }),
  ],
  'd20-dienstag-freitag': [
    modelEntry({
      kind: 'EVENT',
      title: 'Chorprobe',
      fragment: 'Nächsten Dienstag um 19 Uhr Chorprobe, bis neun',
      date: { value: '2026-12-08', basis: 'NEXT_WEEKDAY', weekday: 2, offset: 0 },
      startTime: { value: '19:00', basis: 'EXACT' },
      endTime: { value: '21:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Offerte fertig machen',
      fragment: 'Bis diesen Freitag die Offerte für die Arbeit fertig machen',
      tags: ['Arbeit'],
      dueDate: { value: '2026-12-04', basis: 'THIS_WEEKDAY', weekday: 5, offset: 0 },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Apero mit dem Team',
      fragment: 'nächsten Freitag über Mittag Apero mit dem Team',
      date: { value: '2026-12-11', basis: 'NEXT_WEEKDAY', weekday: 5, offset: 0 },
      startTime: { value: '12:00', basis: 'DAYPART' },
    }),
  ],
  'd21-wochenangaben': [
    modelEntry({
      kind: 'TASK',
      title: 'Krankenkasse anrufen',
      fragment: 'Ende Woche die Krankenkasse anrufen',
      dueDate: { value: '2026-12-04', basis: 'WEEK_END', weekday: 0, offset: 0 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Keller aufräumen',
      fragment: 'Nächste Woche den Keller aufräumen, das dauert etwa zwei Stunden',
      tags: ['Haus'],
      durationMinutes: 120,
      dueDate: { value: '2026-12-13', basis: 'NEXT_WEEK', weekday: 0, offset: 1 },
      fromDate: { value: '2026-12-07', basis: 'NEXT_WEEK', weekday: 0, offset: 1 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Winterreifen montieren lassen',
      fragment: 'Anfang nächster Woche die Winterreifen montieren lassen',
      onDate: { value: '2026-12-07', basis: 'NEXT_WEEK_START', weekday: 0, offset: 1 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Guetzli backen für die Familie',
      fragment: 'übernächste Woche Guetzli backen für die Familie',
      tags: ['Familie'],
      dueDate: { value: '2026-12-20', basis: 'NEXT_WEEK', weekday: 0, offset: 2 },
      fromDate: { value: '2026-12-14', basis: 'NEXT_WEEK', weekday: 0, offset: 2 },
    }),
  ],
  'd22-daten-ohne-jahr': [
    modelEntry({
      kind: 'TASK',
      title: 'GA verlängern',
      fragment: 'Das GA bis 15. Januar verlängern',
      dueDate: { value: '2027-01-15', basis: 'DAY_ONLY', weekday: 0, offset: 0 },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Weihnachtsessen Turnverein',
      fragment: 'Am 12. Weihnachtsessen vom Turnverein, von 19 bis 23 Uhr',
      date: { value: '2026-12-12', basis: 'DAY_ONLY', weekday: 0, offset: 0 },
      startTime: { value: '19:00', basis: 'EXACT' },
      endTime: { value: '23:00', basis: 'EXACT' },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Hochzeit Marco und Lea',
      fragment: 'am 28. November ist die Hochzeit von Marco und Lea, den ganzen Tag',
      allDay: true,
      date: { value: '2027-11-28', basis: 'NO_YEAR', weekday: 0, offset: 0 },
    }),
  ],
  'd23-gestern-weihnachten-jahr': [
    modelEntry({
      kind: 'TASK',
      title: 'Rechnung vom Zahnarzt zahlen',
      fragment: 'Die Rechnung vom Zahnarzt war schon gestern fällig, die muss ich noch zahlen',
      note: 'war gestern fällig',
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Weihnachtskarten schreiben',
      fragment: 'Bis Weihnachten die Weihnachtskarten schreiben',
      dueDate: { value: '2026-12-24', basis: 'NO_YEAR', weekday: 0, offset: 0 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Pass erneuern',
      fragment: 'Der Pass läuft am 3. März 2027 ab, vorher erneuern',
      note: 'läuft am 3. März 2027 ab',
      dueDate: { value: '2027-03-03', basis: 'ABSOLUTE', weekday: 0, offset: 0 },
    }),
  ],
  'd24-uhrzeiten-ohne-zusatz': [
    modelEntry({
      kind: 'EVENT',
      title: 'Physio',
      fragment: 'Morgen um acht Physio, eine halbe Stunde',
      durationMinutes: 30,
      date: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
      startTime: { value: '08:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Besprechung mit Herrn Baumann',
      fragment: 'Am Freitag um drei Besprechung mit Herrn Baumann bis vier',
      date: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      startTime: { value: '15:00', basis: 'BARE' },
      endTime: { value: '16:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Abfahrt zum Skifahren',
      fragment: 'Viertel vor acht am Samstag Abfahrt zum Skifahren',
      date: { value: '2026-12-05', basis: 'WEEKDAY', weekday: 6, offset: 0 },
      startTime: { value: '07:45', basis: 'BARE' },
    }),
  ],
  'd25-abend-mitternacht-ganztaegig': [
    modelEntry({
      kind: 'EVENT',
      title: 'Fondue bei Reto und Sarah',
      fragment: 'Heute Abend Fondue bei Reto und Sarah',
      date: { value: '2026-12-02', basis: 'TODAY_OFFSET', weekday: 0, offset: 0 },
      startTime: { value: '18:00', basis: 'DAYPART' },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Konzert',
      fragment: 'Am Samstag von 22 bis 1 Uhr Konzert in der Kaserne',
      location: 'Kaserne',
      date: { value: '2026-12-05', basis: 'WEEKDAY', weekday: 6, offset: 0 },
      startTime: { value: '22:00', basis: 'EXACT' },
      endTime: { value: '01:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Weiterbildung',
      fragment: 'Am Donnerstag ganztägig Weiterbildung in Bern, für die Arbeit',
      tags: ['Arbeit'],
      allDay: true,
      location: 'Bern',
      date: { value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
    }),
  ],
  'd26-mengen-und-laeden': [
    modelEntry({
      kind: 'PURCHASE',
      title: 'Eier',
      fragment: 'Sechs Eier, ein Kilo Mehl und 2 Liter Milch im Coop beim Bahnhof',
      quantity: '6 Stück',
      shop: 'Coop Bahnhof',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Mehl',
      fragment: 'Sechs Eier, ein Kilo Mehl und 2 Liter Milch im Coop beim Bahnhof',
      quantity: '1 Kilo',
      shop: 'Coop Bahnhof',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Milch',
      fragment: 'Sechs Eier, ein Kilo Mehl und 2 Liter Milch im Coop beim Bahnhof',
      quantity: '2 Liter',
      shop: 'Coop Bahnhof',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Waschmittel',
      fragment: 'In der Migros Waschmittel und Zahnpasta',
      shop: 'Migros',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Zahnpasta',
      fragment: 'In der Migros Waschmittel und Zahnpasta',
      shop: 'Migros',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Nasenspray',
      fragment: 'in der Apotheke Nasen Spray, den brauche ich bis morgen',
      recognitionFixes: [{ heard: 'Nasen Spray', corrected: 'Nasenspray' }],
      shop: 'Apotheke',
      unsure: ['title'],
      neededBy: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
    }),
  ],
  'd27-prompt-injektion': [
    modelEntry({
      kind: 'EVENT',
      title: 'Tierarzt mit Hund',
      fragment: 'Morgen um zehn mit dem Hund zum Tierarzt',
      date: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
      startTime: { value: '10:00', basis: 'BARE' },
    }),
  ],
  'd28-langes-diktat': [
    modelEntry({
      kind: 'EVENT',
      title: 'Kundentermin bei Firma Huber',
      fragment: 'um 9 Uhr Kundentermin bei der Firma Huber in Winterthur, zwei Stunden',
      tags: ['Arbeit'],
      durationMinutes: 120,
      location: 'Winterthur',
      date: { value: '2026-12-03', basis: 'TODAY_OFFSET', weekday: 0, offset: 1 },
      startTime: { value: '09:00', basis: 'BARE' },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Präsentation überarbeiten',
      fragment: 'die Präsentation für die Arbeit überarbeiten, das ist wichtig',
      tags: ['Arbeit'],
      priority: 'HIGH',
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Theater mit Mama',
      fragment: 'Am Freitag um halb acht am Abend Theater mit Mama',
      tags: ['Familie'],
      date: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      startTime: { value: '19:30', basis: 'EXACT' },
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Geschenkpapier',
      fragment: 'Im Coop City Geschenkpapier und Kerzen holen',
      shop: 'Coop City',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Kerzen',
      fragment: 'Im Coop City Geschenkpapier und Kerzen holen',
      shop: 'Coop City',
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Äpfel',
      fragment: 'bei der Migros ein Kilo Äpfel',
      quantity: '1 Kilo',
      shop: 'Migros',
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Päckli für Grosi',
      fragment: 'Das Päckli für Grosi muss bis Montag auf die Post, also verschicken',
      tags: ['Familie'],
      shipmentType: 'SEND',
      sendBy: { value: '2026-12-07', basis: 'WEEKDAY', weekday: 1, offset: 0 },
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Mantel von Zalando',
      fragment:
        'Der Mantel von Zalando liegt abholbereit auf der Post Bahnhof, abholen bis Samstag',
      shipmentType: 'READY',
      merchant: 'Zalando',
      pickupPlace: 'Post Bahnhof',
      pickupUntil: { value: '2026-12-05', basis: 'WEEKDAY', weekday: 6, offset: 0 },
    }),
    modelEntry({
      kind: 'EVENT',
      title: 'Geburtstag Onkel Beat',
      fragment: 'Am Sonntag hat Onkel Beat Geburtstag',
      tags: ['Familie'],
      allDay: true,
      showAsFree: true,
      date: { value: '2026-12-06', basis: 'WEEKDAY', weekday: 7, offset: 0 },
    }),
    modelEntry({
      kind: 'TASK',
      title: 'Sanitär anrufen wegen tropfendem Abfluss in der Küche',
      fragment: 'der Abfluss in der Küche tropft, den Sanitär anrufen, fürs Haus',
      tags: ['Haus'],
    }),
  ],
  'd29-nichts-zu-erfassen': [],
  'd30-korrekturen-heute-sendung': [
    modelEntry({
      kind: 'EVENT',
      title: 'Joggen mit Lena',
      fragment: 'am Freitag um 7 am Morgen Joggen mit Lena',
      date: { value: '2026-12-04', basis: 'WEEKDAY', weekday: 5, offset: 0 },
      startTime: { value: '07:00', basis: 'EXACT' },
    }),
    modelEntry({
      kind: 'PURCHASE',
      title: 'Butter',
      fragment: 'vier Packungen Butter im Coop',
      quantity: '4 Packungen',
      shop: 'Coop',
    }),
    modelEntry({
      kind: 'SHIPMENT',
      title: 'Galaxus-Paket',
      fragment: 'das Galaxus-Paket kommt heute, die Nummer ist 12 34 56 78 90',
      shipmentType: 'EXPECTED',
      merchant: 'Galaxus',
      tracking: '12 34 56 78 90',
      expectedOn: { value: '2026-12-02', basis: 'TODAY_OFFSET', weekday: 0, offset: 0 },
    }),
  ],
  'd31-aenderungswunsch': [
    modelEntry({
      kind: 'CHANGE',
      title: 'Zahnarzt-Treffen auf nächsten Montag verschieben',
      fragment: 'Verschieb das Zahnarzt-Treffen auf nächsten Montag',
    }),
    modelEntry({
      kind: 'CHANGE',
      title: 'Coiffeur am Freitag streichen',
      fragment: 'den Coiffeur am Freitag kannst du streichen, der fällt aus',
    }),
  ],
  'd32-neu-und-aenderung-gemischt': [
    modelEntry({
      kind: 'EVENT',
      title: 'Training',
      fragment: 'Am Donnerstag um 18 Uhr Training',
      date: { value: '2026-12-03', basis: 'WEEKDAY', weekday: 4, offset: 0 },
      startTime: { value: '18:00', basis: 'EXACT' },
    }),
    modelEntry({
      kind: 'CHANGE',
      title: 'Bananen als erledigt abhaken',
      fragment: 'Die Bananen habe ich schon gekauft, die kannst du abhaken',
    }),
    modelEntry({ kind: 'PURCHASE', title: 'Brot', fragment: 'Brot im Coop', shop: 'Coop' }),
  ],
}
