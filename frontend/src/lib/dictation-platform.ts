/**
 * Diktat auf allen Geräten (`docs/spec-diktat-geraete-stufe2.md`, A.2 und
 * A.3): welche Plattform, welcher Hinweis zum Diktieren, welche Taste teilt
 * auf.
 *
 * Gesprochen wird mit der Diktierfunktion des Geräts (Mikrofon der Tastatur,
 * macOS-Diktat, Windows-Spracheingabe) oder, wenn eingerichtet, mit dem
 * Mikrofon-Knopf im Feld (Deepgram, `docs/spec-diktat-stimme.md`). Diese
 * Datei sagt, wie man das auf dem jeweiligen Gerät findet. Ohne DOM, damit
 * die Tests in Node laufen.
 */

/** Wie «Aufteilen» per Tastatur ausgelöst wird. */
export type SubmitKeyMode = 'ENTER' | 'MOD_ENTER'

/**
 * Nur Touch (Telefon, Tablet ohne Trackpad): Die Eingabetaste («Senden»)
 * teilt auf. Mit Maus oder Trackpad (Computer, iPad mit Tastatur und
 * Trackpad): Die Eingabetaste macht eine neue Zeile, erst Strg/⌘+Eingabe
 * teilt auf. Windows-Spracheingabe und macOS-Diktat können Zeilenumbrüche
 * einfügen, und am Computer erwartet niemand, dass die Eingabetaste ein
 * Formular mit Kosten abschickt.
 */
export function submitKeyModeOf(media: { coarse: boolean; anyFine: boolean }): SubmitKeyMode {
  return media.coarse && !media.anyFine ? 'ENTER' : 'MOD_ENTER'
}

export type DictationPlatform = 'IOS' | 'ANDROID' | 'MAC' | 'WINDOWS' | 'OTHER'

/** Was von `navigator` gebraucht wird (in Tests nachgebaut). */
export interface NavigatorLike {
  userAgent: string
  maxTouchPoints?: number
  userAgentData?: { platform?: string; mobile?: boolean } | null
}

/** `userAgentData.platform` (Chromium) zur Plattform; alles Übrige ist `OTHER`. */
const UA_DATA_PLATFORMS: Record<string, DictationPlatform> = {
  Android: 'ANDROID',
  Windows: 'WINDOWS',
  macOS: 'MAC',
  iOS: 'IOS',
}

/**
 * Die Plattform, in dieser Reihenfolge:
 *
 * 1. ohne `nav` → `OTHER`;
 * 2. `userAgentData.platform` gewinnt, wenn gesetzt (Linux, Chrome OS → `OTHER`);
 * 3. iPhone, iPad, iPod im User-Agent → `IOS`;
 * 4. Mac-Kennung mit Touch → `IOS` (iPadOS meldet sich als Mac);
 * 5. Android, Windows, Mac;
 * 6. sonst `OTHER` (Linux, ChromeOS, unbekannt).
 */
export function dictationPlatformOf(nav: NavigatorLike | null | undefined): DictationPlatform {
  if (!nav) return 'OTHER'
  const dataPlatform = nav.userAgentData?.platform
  if (dataPlatform) return UA_DATA_PLATFORMS[dataPlatform] ?? 'OTHER'
  const agent = nav.userAgent ?? ''
  if (/iPhone|iPad|iPod/.test(agent)) return 'IOS'
  if (agent.includes('Macintosh') && (nav.maxTouchPoints ?? 0) > 1) return 'IOS'
  if (agent.includes('Android')) return 'ANDROID'
  if (agent.includes('Windows')) return 'WINDOWS'
  if (agent.includes('Macintosh') || agent.includes('Mac OS X')) return 'MAC'
  return 'OTHER'
}

/** Kurz: wie man auf diesem Gerät diktiert. */
export const DICTATION_PLATFORM_HINTS: Record<DictationPlatform, string> = {
  IOS: 'Tippe auf das Mikrofon der Tastatur und sprich alles in einem Zug. Am besten mit Tastatur und Diktat auf ‹Deutsch (Schweiz)›.',
  ANDROID:
    'Tippe auf das Mikrofon der Tastatur (etwa Gboard) und sprich alles in einem Zug. Am besten mit der Sprache ‹Deutsch (Schweiz)›.',
  MAC: 'Drücke zweimal die Taste fn (Globus) oder wähle Bearbeiten > Diktat starten und sprich alles in einem Zug.',
  WINDOWS: 'Drücke Windows-Taste + H für die Spracheingabe und sprich alles in einem Zug.',
  OTHER: 'Sprich mit der Diktierfunktion deines Geräts oder tippe den Text.',
}

/**
 * Mit bereitem Mikrofon-Knopf steht dieser Hinweis vor dem Weg des Geräts;
 * am Computer wird geklickt, sonst getippt.
 */
export function dictationVoiceHint(platform: DictationPlatform): string {
  const verb = platform === 'WINDOWS' || platform === 'MAC' ? 'Klicke' : 'Tippe'
  return `${verb} auf das Mikrofon und sprich alles in einem Zug.`
}

/** Der Weg des Geräts, kurz, als Zusatz nach dem Mikrofon-Hinweis. */
export const DICTATION_PLATFORM_SHORT_HINTS: Record<DictationPlatform, string> = {
  IOS: 'Oder: die Diktierfunktion der Tastatur.',
  ANDROID: 'Oder: die Diktierfunktion der Tastatur.',
  MAC: 'Oder: zweimal die Taste fn (Globus).',
  WINDOWS: 'Oder: Windows-Taste + H.',
  OTHER: 'Oder: die Diktierfunktion des Geräts.',
}

/**
 * Der Hinweis im leeren grossen Feld: Ist der Mikrofon-Knopf bereit
 * (`voiceReady`), zuerst er, dann kurz der Weg des Geräts; sonst (nicht
 * eingerichtet oder gesperrt, der Grund steht dann unter dem Feld) nur der
 * ausführliche Weg des Geräts.
 */
export function dictationHintFor(platform: DictationPlatform, voiceReady: boolean): string {
  return voiceReady
    ? `${dictationVoiceHint(platform)} ${DICTATION_PLATFORM_SHORT_HINTS[platform]}`
    : DICTATION_PLATFORM_HINTS[platform]
}

/** Apple-Tastatur (Mac, iPad mit Magic Keyboard): ⌘ statt Strg. */
function appleKeyboard(platform: DictationPlatform): boolean {
  return platform === 'MAC' || platform === 'IOS'
}

/** Die Tastenkombination für «Aufteilen» mit Hardware-Tastatur. */
export function shortcutLabel(platform: DictationPlatform): string {
  return appleKeyboard(platform) ? '⌘ + Enter' : 'Strg + Enter'
}

/** Dieselbe Kombination für `aria-keyshortcuts`. */
export function ariaShortcut(platform: DictationPlatform): string {
  return appleKeyboard(platform) ? 'Meta+Enter' : 'Control+Enter'
}

/**
 * Die Plattform dieses Geräts, einmal beim Laden des Moduls bestimmt (nicht
 * reaktiv).
 */
export const DEVICE_PLATFORM: DictationPlatform = dictationPlatformOf(
  typeof navigator === 'undefined' ? null : navigator,
)
