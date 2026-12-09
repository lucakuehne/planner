import { describe, expect, it } from 'vitest'
import {
  Downsampler,
  applyResult,
  buildListenUrl,
  captureRate,
  appendVoiceFinal,
  closeDetail,
  closeMessage,
  closeTranscript,
  durationLabel,
  voiceTargetFor,
  emptyTranscript,
  finalText,
  floatTo16BitPcm,
  listenProtocols,
  microphoneErrorMessage,
  parseListenMessage,
  transcriptOf,
  type ListenResult,
  formatClock,
  insertTranscript,
  liveSegments,
  isBlockedVoiceState,
  remainingVoiceSeconds,
  showVoiceUsage,
  splitAt,
  toSwissSpelling,
  voiceButtonState,
  voiceExhaustedMessage,
  voiceLimitMessage,
  voiceMaxSecondsOf,
  voiceShortenedMessage,
  voiceUsageLine,
} from './dictation-voice'

const result = (transcript: string, isFinal: boolean): ListenResult => ({
  transcript,
  isFinal,
  speechFinal: false,
  fromFinalize: false,
})

describe('buildListenUrl', () => {
  it('setzt alle Parameter, ohne Stichwörter kein keyterm', () => {
    const url = new URL(buildListenUrl())
    expect(url.origin + url.pathname).toBe('wss://api.deepgram.com/v1/listen')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      model: 'nova-3',
      language: 'de',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      mip_opt_out: 'true',
    })
  })

  it('lässt nur die Abtastrate ändern; mip_opt_out bleibt immer', () => {
    const url = new URL(buildListenUrl({ sampleRate: 8_000 }))
    expect(url.searchParams.get('sample_rate')).toBe('8000')
    expect(url.searchParams.get('mip_opt_out')).toBe('true')
    expect(url.searchParams.has('keyterm')).toBe(false)
  })

  it('hängt jedes Stichwort als eigenen keyterm an, Leerzeichen kodiert', () => {
    const raw = buildListenUrl({ keyterms: ['Landi', 'Coop City', 'Müller'] })
    const url = new URL(raw)
    expect(url.searchParams.getAll('keyterm')).toEqual(['Landi', 'Coop City', 'Müller'])
    expect(raw).toContain('keyterm=Coop+City')
    expect(raw).not.toContain('Coop City')
    expect(url.searchParams.get('mip_opt_out')).toBe('true')
    expect(buildListenUrl({ keyterms: [] })).toBe(buildListenUrl())
  })

  it('meldet den Token als Unterprotokoll «bearer»', () => {
    expect(listenProtocols('jwt.abc')).toEqual(['bearer', 'jwt.abc'])
  })
})

describe('parseListenMessage', () => {
  it('liest Results mit Text und Flags', () => {
    const raw = JSON.stringify({
      type: 'Results',
      is_final: true,
      speech_final: true,
      from_finalize: false,
      channel: { alternatives: [{ transcript: 'Morgen Zahnarzt.', confidence: 0.9 }] },
    })
    expect(parseListenMessage(raw)).toEqual({
      type: 'Results',
      result: {
        transcript: 'Morgen Zahnarzt.',
        isFinal: true,
        speechFinal: true,
        fromFinalize: false,
      },
    })
  })

  it('verträgt fehlende Felder', () => {
    expect(parseListenMessage('{"type":"Results"}')).toEqual({
      type: 'Results',
      result: { transcript: '', isFinal: false, speechFinal: false, fromFinalize: false },
    })
  })

  it('liest Metadata, Error und Unbekanntes', () => {
    expect(parseListenMessage('{"type":"Metadata","request_id":"r1","duration":3.5}')).toEqual({
      type: 'Metadata',
      requestId: 'r1',
      duration: 3.5,
    })
    expect(parseListenMessage('{"type":"Error","description":"kaputt"}')).toEqual({
      type: 'Error',
      description: 'kaputt',
    })
    expect(parseListenMessage('{"type":"UtteranceEnd"}')).toEqual({
      type: 'Other',
      name: 'UtteranceEnd',
    })
  })

  it('gibt bei kaputtem JSON null', () => {
    expect(parseListenMessage('nicht json')).toBeNull()
    expect(parseListenMessage('42')).toBeNull()
  })
})

describe('Ergebnisse zum Text', () => {
  it('ersetzt Zwischentext und hängt Endergebnisse an', () => {
    let s = emptyTranscript()
    s = applyResult(s, result('morgen', false))
    expect(transcriptOf(s)).toBe('morgen')
    s = applyResult(s, result('morgen um drei', false))
    expect(s).toEqual({ finals: [], interim: 'morgen um drei' })
    s = applyResult(s, result('Morgen um drei', true))
    expect(s).toEqual({ finals: ['Morgen um drei'], interim: '' })
    s = applyResult(s, result('Zahnarzt', false))
    expect(transcriptOf(s)).toBe('Morgen um drei Zahnarzt')
    expect(finalText(s)).toBe('Morgen um drei')
    s = applyResult(s, result(' Zahnarzt. ', true))
    expect(transcriptOf(s)).toBe('Morgen um drei Zahnarzt.')
  })

  it('übergeht leere Endergebnisse, löscht aber den Zwischentext', () => {
    let s = applyResult(emptyTranscript(), result('äh', false))
    s = applyResult(s, result('', true))
    expect(s).toEqual({ finals: [], interim: '' })
  })

  it('übernimmt beim Schliessen einen übrigen Zwischentext', () => {
    const s = applyResult(
      applyResult(emptyTranscript(), result('Eins.', true)),
      result('zwei', false),
    )
    expect(closeTranscript(s)).toEqual({ finals: ['Eins.', 'zwei'], interim: '' })
    expect(closeTranscript(emptyTranscript())).toEqual({ finals: [], interim: '' })
  })
})

describe('floatTo16BitPcm', () => {
  it('rechnet um und begrenzt', () => {
    expect(Array.from(floatTo16BitPcm(new Float32Array([0, 1, -1, 0.5, 2, -2])))).toEqual([
      0, 32767, -32768, 16384, 32767, -32768,
    ])
  })
})

describe('Downsampler', () => {
  it('rechnet 48 kHz auf 16 kHz (Faktor 3, Mittelwert)', () => {
    const d = new Downsampler(48_000)
    const out = d.process(new Float32Array([0, 0.3, 0.6, 1, 1, 1]))
    expect(Array.from(out).map((v) => Number(v.toFixed(4)))).toEqual([0.3, 1])
  })

  it('verliert über Blockgrenzen keine Samples (48 kHz)', () => {
    const d = new Downsampler(48_000)
    let total = 0
    for (let i = 0; i < 100; i++) total += d.process(new Float32Array(128)).length
    // 12 800 Eingangssamples → 4266 volle Ausgangssamples, 2 Rest.
    expect(total).toBe(Math.floor((100 * 128) / 3))
  })

  it('hält bei 44,1 kHz die Länge über eine Sekunde genau', () => {
    const d = new Downsampler(44_100)
    let total = 0
    // Eine Sekunde in Blöcken von 128 (letzter Block kürzer).
    for (let done = 0; done < 44_100; done += 128) {
      total += d.process(new Float32Array(Math.min(128, 44_100 - done)).fill(0.25)).length
    }
    expect(total).toBe(16_000)
  })

  it('bewahrt ein Gleichsignal', () => {
    const d = new Downsampler(44_100)
    const out = d.process(new Float32Array(4410).fill(0.5))
    expect(out.length).toBe(1600)
    expect(out.every((v) => Math.abs(v - 0.5) < 1e-6)).toBe(true)
  })

  it('liefert direkt linear16', () => {
    const pcm = new Downsampler(16_000).processToPcm(new Float32Array([1, -1]))
    expect(Array.from(pcm)).toEqual([32767, -32768])
  })

  it('lehnt Hochrechnen und unsinnige Raten ab', () => {
    expect(() => new Downsampler(8_000)).toThrow()
    expect(() => new Downsampler(0)).toThrow()
  })

  it('rechnet unter 16 kHz nicht um, sondern sendet mit der Rate des Geräts', () => {
    expect(captureRate(48_000)).toBe(16_000)
    expect(captureRate(44_100)).toBe(16_000)
    expect(captureRate(8_000)).toBe(8_000)
    const d = new Downsampler(8_000, captureRate(8_000))
    expect(Array.from(d.process(new Float32Array([0.5, -0.25, 0])))).toEqual([0.5, -0.25, 0])
    const url = new URL(buildListenUrl({ sampleRate: captureRate(8_000) }))
    expect(url.searchParams.get('sample_rate')).toBe('8000')
  })
})

describe('Meldungen', () => {
  it('erklärt Mikrofonfehler', () => {
    expect(microphoneErrorMessage({ name: 'NotAllowedError' })).toMatch(/nicht erlaubt/)
    expect(microphoneErrorMessage({ name: 'NotFoundError' })).toMatch(/Kein Mikrofon/)
    expect(microphoneErrorMessage({ name: 'NotReadableError' })).toMatch(/belegt/)
    expect(microphoneErrorMessage(new Error('x'))).toMatch(/nicht starten/)
  })

  it('erklärt das Schliessen der Verbindung', () => {
    expect(closeMessage({ code: 1000, reason: '', opened: true, stopping: true })).toBeNull()
    expect(closeMessage({ code: 1000, reason: '', opened: true, stopping: false })).toMatch(
      /Spracherkennung hat die Verbindung von sich aus/,
    )
    expect(closeMessage({ code: 1006, reason: '', opened: false, stopping: false })).toMatch(
      /kam nicht zustande/,
    )
    expect(closeMessage({ code: 1011, reason: 'NET-0001', opened: true, stopping: false })).toMatch(
      /fehlender Tondaten/,
    )
    expect(
      closeMessage({ code: 1008, reason: 'DATA-0000', opened: true, stopping: false }),
    ).toMatch(/nicht lesen/)
    expect(closeMessage({ code: 1006, reason: '', opened: true, stopping: false })).toMatch(
      /abgebrochen/,
    )
  })

  it('zeigt Code und Grund nicht, nur in der Konsole', () => {
    const text = closeMessage({ code: 1011, reason: 'NET-0001', opened: true, stopping: false })
    expect(text).not.toMatch(/1011|NET-0001/)
    expect(closeDetail({ code: 1011, reason: 'NET-0001' })).toBe('1011: NET-0001')
    expect(closeDetail({ code: 1006, reason: '' })).toBe('1006')
  })
})

// Das scharfe s nur über den Zeichencode, damit die Prüfung «scharfes s = 0» die Quelle nicht anschlägt.
const SZ = String.fromCharCode(0xdf)
const CAPITAL_SZ = String.fromCharCode(0x1e9e)

describe('toSwissSpelling', () => {
  it('schreibt das scharfe s als «ss» bzw. «SS»', () => {
    expect(toSwissSpelling(`Gro${SZ}e Stra${SZ}e`)).toBe('Grosse Strasse')
    expect(toSwissSpelling(`${CAPITAL_SZ}`)).toBe('SS')
    expect(toSwissSpelling('Müller')).toBe('Müller')
  })

  it('gilt auch für Ergebnisse von Deepgram', () => {
    const s = applyResult(emptyTranscript(), result(`Fu${SZ}ball`, true))
    expect(s.finals).toEqual(['Fussball'])
  })
})

describe('splitAt und insertTranscript', () => {
  it('hängt ohne Fokus ans Ende', () => {
    const { before, after } = splitAt('Alt.', null)
    expect(insertTranscript(before, 'Neu', after)).toEqual({ text: 'Alt. Neu', caret: 8 })
  })

  it('setzt in ein leeres Feld ohne Leerzeichen', () => {
    expect(insertTranscript('', ' Neu ', '')).toEqual({ text: 'Neu', caret: 3 })
  })

  it('setzt in die Mitte mit je einem Leerzeichen', () => {
    const { before, after } = splitAt('Eins drei', { start: 4, end: 4 })
    expect(before).toBe('Eins')
    expect(insertTranscript(before, 'zwei', after)).toEqual({ text: 'Eins zwei drei', caret: 9 })
  })

  it('ersetzt eine Markierung', () => {
    const { before, after } = splitAt('Eins XXX drei', { start: 5, end: 8 })
    expect(insertTranscript(before, 'zwei', after).text).toBe('Eins zwei drei')
  })

  it('nach einem Zeilenumbruch kein Leerzeichen', () => {
    expect(insertTranscript('Erste Zeile\n', 'Zweite', '').text).toBe('Erste Zeile\nZweite')
  })

  it('vor Satzzeichen kein Leerzeichen', () => {
    expect(insertTranscript('Morgen', 'um drei', '. Danach').text).toBe('Morgen um drei. Danach')
    expect(insertTranscript('Morgen', 'um drei', ', dann').text).toBe('Morgen um drei, dann')
  })

  it('leerer Zusatz lässt den Text unverändert', () => {
    expect(insertTranscript('Vor', '  ', 'nach')).toEqual({ text: 'Vornach', caret: 3 })
  })

  it('verträgt eine Stelle ausserhalb des Texts', () => {
    expect(splitAt('abc', { start: 10, end: 2 })).toEqual({ before: 'ab', after: '' })
  })
})

describe('voiceButtonState', () => {
  const ready = {
    enabled: true,
    editable: true,
    secure: true,
    online: true,
    remainingSeconds: 3600,
    phase: 'idle' as const,
    recordingHere: false,
  }

  it.each([
    [{ enabled: undefined }, 'HIDDEN'],
    [{ enabled: false }, 'HIDDEN'],
    [{ editable: false }, 'HIDDEN'],
    [{ secure: false }, 'INSECURE'],
    [{ online: false }, 'OFFLINE'],
    [{ remainingSeconds: 9 }, 'EXHAUSTED'],
    [{ remainingSeconds: 10 }, 'IDLE'],
    [{ remainingSeconds: undefined }, 'IDLE'],
    [{ phase: 'listening', recordingHere: false }, 'BUSY'],
    [{ phase: 'microphone', recordingHere: true }, 'STARTING'],
    [{ phase: 'connecting', recordingHere: true }, 'STARTING'],
    [{ phase: 'listening', recordingHere: true }, 'LISTENING'],
    [{ phase: 'finishing', recordingHere: true }, 'FINISHING'],
    [{}, 'IDLE'],
  ] as const)('%o → %s', (patch, state) => {
    expect(voiceButtonState({ ...ready, ...patch })).toBe(state)
  })

  it('die laufende Aufnahme hat Vorrang vor Netzverlust und Kontingent', () => {
    expect(
      voiceButtonState({
        ...ready,
        online: false,
        remainingSeconds: 0,
        phase: 'listening',
        recordingHere: true,
      }),
    ).toBe('LISTENING')
  })

  it('kennt die gesperrten Zustände', () => {
    expect(isBlockedVoiceState('OFFLINE')).toBe(true)
    expect(isBlockedVoiceState('BUSY')).toBe(true)
    expect(isBlockedVoiceState('IDLE')).toBe(false)
    expect(isBlockedVoiceState('LISTENING')).toBe(false)
  })
})

describe('Kontingent', () => {
  const status = { enabled: true, maxSeconds: 300, dailySeconds: 3600, usedSecondsToday: 0 }

  it('zeigt den Stand erst ab mehr als der Hälfte', () => {
    expect(showVoiceUsage(undefined)).toBe(false)
    expect(showVoiceUsage(status)).toBe(false)
    expect(showVoiceUsage({ ...status, usedSecondsToday: 1800 })).toBe(false)
    expect(showVoiceUsage({ ...status, usedSecondsToday: 1801 })).toBe(true)
    expect(showVoiceUsage({ ...status, enabled: false, usedSecondsToday: 3000 })).toBe(false)
    expect(showVoiceUsage({ ...status, dailySeconds: 0 })).toBe(false)
  })

  it('schreibt den Stand in Minuten', () => {
    expect(voiceUsageLine({ ...status, usedSecondsToday: 34 * 60 - 20 })).toBe(
      'Mikrofon heute: 34 von 60 Minuten',
    )
    expect(voiceUsageLine({ ...status, usedSecondsToday: 3700 })).toBe(
      'Mikrofon heute: 60 von 60 Minuten',
    )
  })

  it('rechnet Rest und erlaubte Dauer', () => {
    expect(remainingVoiceSeconds({ ...status, usedSecondsToday: 3700 })).toBe(0)
    expect(voiceMaxSecondsOf(status)).toBe(300)
    expect(voiceMaxSecondsOf({ ...status, usedSecondsToday: 3600 - 120 })).toBe(120)
  })

  it('formatiert die Laufzeit', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(42.7)).toBe('0:42')
    expect(formatClock(299)).toBe('4:59')
    expect(formatClock(720)).toBe('12:00')
    expect(formatClock(Number.NaN)).toBe('0:00')
  })

  it('nennt Grenzen in den Meldungen', () => {
    expect(voiceLimitMessage(300)).toMatch(/^Nach 5 Minuten beendet/)
    expect(voiceLimitMessage(60)).toMatch(/^Nach 1 Minute beendet/)
    expect(voiceLimitMessage(90)).toMatch(/^Nach 1:30 Minuten beendet/)
    expect(voiceExhaustedMessage(3600)).toMatch(/\(60 Minuten\)/)
    expect(voiceLimitMessage(30)).toMatch(/^Nach 30 Sekunden beendet/)
    expect(voiceShortenedMessage(120)).toBe('Heute noch höchstens 2 Minuten.')
    expect(voiceShortenedMessage(45)).toBe('Heute noch höchstens 45 Sekunden.')
    expect(voiceShortenedMessage(150)).toBe('Heute noch höchstens 2:30 Minuten.')
  })

  it('nennt Dauern in Sekunden, Minuten oder M:SS', () => {
    expect(durationLabel(1)).toBe('1 Sekunde')
    expect(durationLabel(59.9)).toBe('59 Sekunden')
    expect(durationLabel(60)).toBe('1 Minute')
    expect(durationLabel(300)).toBe('5 Minuten')
    expect(durationLabel(61)).toBe('1:01 Minuten')
  })
})

describe('liveSegments', () => {
  it('setzt den Zwischentext mit Leerzeichen zwischen Endgültiges und Rest', () => {
    expect(liveSegments({ text: 'Eins zwei drei', caret: 9 }, 'und so')).toEqual({
      head: 'Eins zwei',
      interim: ' und so',
      tail: ' drei',
    })
    expect(liveSegments({ text: 'Morgen.', caret: 6 }, 'um drei')).toEqual({
      head: 'Morgen',
      interim: ' um drei',
      tail: '.',
    })
    expect(liveSegments({ text: 'Eins drei', caret: 4 }, 'zwei')).toEqual({
      head: 'Eins',
      interim: ' zwei',
      tail: ' drei',
    })
    expect(liveSegments({ text: 'Einsdrei', caret: 4 }, 'zwei')).toEqual({
      head: 'Eins',
      interim: ' zwei ',
      tail: 'drei',
    })
    expect(liveSegments({ text: '', caret: 0 }, ' Hallo ')).toEqual({
      head: '',
      interim: 'Hallo',
      tail: '',
    })
    expect(liveSegments({ text: 'Alt', caret: 3 }, '')).toEqual({
      head: 'Alt',
      interim: '',
      tail: '',
    })
  })
})

describe('voiceTargetFor', () => {
  const section = { sectionId: 'a', text: 'Milch kaufen' }

  it('nimmt den Text im Feld, nicht den gespeicherten (Diktierfunktion ohne input)', () => {
    const { target, seed } = voiceTargetFor({
      section,
      fieldText: 'Milch kaufen und Brot',
      at: null,
      newSectionId: 'neu',
    })
    expect(seed).toBeNull()
    expect(target).toEqual({
      sectionId: 'a',
      before: 'Milch kaufen und Brot',
      after: '',
      finals: '',
      created: true,
    })
    expect(appendVoiceFinal(target, 'Butter').text).toBe('Milch kaufen und Brot Butter')
  })

  it('setzt an die Stelle im Feldtext, auch hinter dem Ende des gespeicherten Texts', () => {
    const { target } = voiceTargetFor({
      section,
      fieldText: 'Milch kaufen und Brot',
      at: { start: 21, end: 21 },
      newSectionId: 'neu',
    })
    expect(target.before).toBe('Milch kaufen und Brot')
    const mid = voiceTargetFor({
      section,
      fieldText: 'Milch kaufen und Brot',
      at: { start: 5, end: 5 },
      newSectionId: 'neu',
    }).target
    expect(appendVoiceFinal(mid, 'und Käse').text).toBe('Milch und Käse kaufen und Brot')
  })

  it('ohne Abschnitt, aber mit Text im Feld: der Abschnitt entsteht sofort damit', () => {
    const { target, seed } = voiceTargetFor({
      section: null,
      fieldText: 'Zahnarzt',
      at: null,
      newSectionId: 'neu',
    })
    expect(seed).toBe('Zahnarzt')
    expect(target.sectionId).toBe('neu')
    expect(target.created).toBe(true)
    expect(appendVoiceFinal(target, 'am Montag').text).toBe('Zahnarzt am Montag')
  })

  it('ohne Abschnitt und leeres Feld: nichts vorab, der Abschnitt entsteht mit dem ersten Stück', () => {
    const { target, seed } = voiceTargetFor({
      section: null,
      fieldText: '',
      at: null,
      newSectionId: 'neu',
    })
    expect(seed).toBeNull()
    expect(target.created).toBe(false)
    const next = appendVoiceFinal(target, 'Hallo')
    expect(next.target.created).toBe(true)
    expect(next.text).toBe('Hallo')
    expect(appendVoiceFinal(next.target, 'Welt').text).toBe('Hallo Welt')
  })

  it('ohne Feldtext gilt der gespeicherte Text', () => {
    expect(
      voiceTargetFor({ section, fieldText: undefined, at: null, newSectionId: 'neu' }).target
        .before,
    ).toBe('Milch kaufen')
  })
})
