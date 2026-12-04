import { describe, expect, it } from 'vitest'
import { emptyRecord, indexedDbBackend } from './dictation-drafts'

/**
 * IndexedDB nach einem Verbindungsverlust (Review Lens 2, Nr. 3): iOS
 * schliesst die Verbindung einer Web-App nach längerem Hintergrund. Der
 * nächste Zugriff soll einmal neu öffnen und nicht für den Rest der Sitzung
 * in den Speicher im Tab ausweichen.
 *
 * Node kennt kein IndexedDB; ein kleiner Nachbau beantwortet genau die
 * Aufrufe, die `indexedDbBackend` macht.
 */

interface Stored {
  data: unknown
}

function fakeDatabase(stored: Stored, failures: { left: number }): IDBDatabase {
  const handle = {
    onclose: null,
    onversionchange: null,
    close() {},
    transaction() {
      if (failures.left > 0) {
        failures.left -= 1
        throw new DOMException('Connection to Indexed Database server lost.', 'UnknownError')
      }
      const transaction: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
      }
      const request = (run: () => unknown) => {
        const req: Record<string, unknown> = { onsuccess: null, onerror: null, result: undefined }
        queueMicrotask(() => {
          req.result = run()
          ;(req.onsuccess as (() => void) | null)?.()
          queueMicrotask(() => (transaction.oncomplete as (() => void) | null)?.())
        })
        return req
      }
      transaction.objectStore = () => ({
        get: () => request(() => stored.data),
        put: (value: unknown) =>
          request(() => {
            stored.data = value
          }),
        delete: () =>
          request(() => {
            stored.data = undefined
          }),
      })
      return transaction
    },
  }
  return handle as unknown as IDBDatabase
}

describe('indexedDbBackend nach Verbindungsverlust', () => {
  it('öffnet einmal neu und schreibt weiter in IndexedDB, nicht in den Tab', async () => {
    const stored: Stored = { data: undefined }
    const failures = { left: 1 }
    let opened = 0
    const backend = indexedDbBackend(async () => {
      opened += 1
      return fakeDatabase(stored, failures)
    })
    const record = emptyRecord('w1')
    await backend.put(record)
    expect(opened).toBe(2)
    expect(stored.data).toMatchObject({ key: 'open', workspaceId: 'w1' })

    // Später verliert die Verbindung wieder einmal: wieder neu geöffnet, nicht im Tab.
    failures.left = 1
    await backend.put({ ...record, workspaceId: 'w2' })
    expect(opened).toBe(3)
    expect(stored.data).toMatchObject({ workspaceId: 'w2' })
    expect(await backend.get()).toMatchObject({ workspaceId: 'w2' })
  })

  it('scheitert auch das neue Öffnen, gilt für den Rest der Sitzung der Speicher im Tab', async () => {
    const stored: Stored = { data: undefined }
    const failures = { left: 2 }
    let opened = 0
    const backend = indexedDbBackend(async () => {
      opened += 1
      return fakeDatabase(stored, failures)
    })
    await backend.put(emptyRecord('w1'))
    expect(stored.data).toBeUndefined()
    expect(await backend.get()).toMatchObject({ workspaceId: 'w1' })
    // Kein Hin und Her: auch ein später wieder funktionierendes IndexedDB bleibt unberührt.
    await backend.put(emptyRecord('w3'))
    expect(stored.data).toBeUndefined()
    expect(opened).toBe(2)
  })

  it('ohne IndexedDB (Öffnen liefert nichts): Speicher im Tab', async () => {
    const backend = indexedDbBackend(async () => null)
    await backend.put(emptyRecord('w1'))
    expect(await backend.get()).toMatchObject({ workspaceId: 'w1' })
  })

  it('eine geschlossene Verbindung (onclose) wird beim nächsten Zugriff neu geöffnet', async () => {
    const stored: Stored = { data: undefined }
    const handles: IDBDatabase[] = []
    const backend = indexedDbBackend(async () => {
      const handle = fakeDatabase(stored, { left: 0 })
      handles.push(handle)
      return handle
    })
    await backend.put(emptyRecord('w1'))
    ;(handles[0]!.onclose as unknown as () => void)()
    await backend.put(emptyRecord('w2'))
    expect(handles).toHaveLength(2)
    expect(stored.data).toMatchObject({ workspaceId: 'w2' })
  })
})
