/* global AudioWorkletProcessor, registerProcessor */

/**
 * Diktat mit Mikrofon (`docs/spec-diktat-stimme.md`): sammelt den Mikrofonton im
 * Audio-Thread und schickt ihn in Blöcken von etwa 40 ms an die Seite.
 * Mehrere Kanäle werden zu Mono gemittelt. Das Herunterrechnen auf 16 kHz
 * und die Umwandlung in linear16 macht die Seite (`lib/dictation-voice.ts`).
 *
 * Reines JavaScript aus `public/`, damit die Datei unter derselben Herkunft
 * geladen wird (keine `blob:`-Adresse, die eine strenge CSP verbieten würde).
 */
class DictationVoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    // 2048 Samples ≈ 43 ms bei 48 kHz.
    this.buffer = new Float32Array(2048)
    this.filled = 0
    // Beim Stopp: den halb vollen Block noch schicken, dann «flushed» melden.
    // Die Nachrichten kommen in Reihenfolge an, also ist danach alles da.
    this.port.onmessage = (event) => {
      if (event.data !== 'flush') return
      if (this.filled > 0) this.port.postMessage(this.buffer.slice(0, this.filled))
      this.filled = 0
      this.port.postMessage('flushed')
    }
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0 || !input[0]) return true
    const frames = input[0].length
    for (let i = 0; i < frames; i++) {
      let sum = 0
      for (let c = 0; c < input.length; c++) sum += input[c][i]
      this.buffer[this.filled++] = sum / input.length
      if (this.filled === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(2048)
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor('dictation-voice-capture', DictationVoiceCapture)
