/**
 * The query reference index, kept between two starts of Obsidian.
 *
 * Building the index means reading every note. The cache keeps, per note, its
 * modification date and size with its reference keys, so that a start only
 * reads the notes that changed since. Notes without references are kept too:
 * that is how the plugin knows it does not have to read them.
 *
 * Stored in IndexedDB: per device and outside the vault, so it is never synced
 * and never conflicts. Losing it only costs one full pass.
 */
import { log } from '../../utils/log'
import { QUERY_REFERENCE_CACHE_NAME_STORAGE_KEY } from '../constants'
import type { DeviceLocalStore } from './device-disabled'

/**
 * Version of the stored data. Increase it when the stored shape changes, or
 * when `collectReferenceKeys` finds other references in the same content:
 * older caches are then ignored and every note is read again.
 */
export const QUERY_REFERENCE_CACHE_VERSION = 1

/** What tells whether a note changed since it was read */
export interface NoteStamp {
    mtime: number
    size: number
}

export interface CachedNote extends NoteStamp {
    /** Reference keys of the note (see `QueryReferenceIndex`) */
    keys: string[]
}

/** Path of the note → what the index knew about it */
export type QueryReferenceCache = Map<string, CachedNote>

/** Where the cache is kept. Both calls never reject: a failure means "no cache". */
export interface QueryReferenceCacheStore {
    load(): Promise<QueryReferenceCache>
    save(cache: QueryReferenceCache): Promise<void>
}

/** Stored as arrays: smaller and faster to clone than one object per note */
type StoredNote = [path: string, mtime: number, size: number, keys: string[]]

interface StoredCache {
    version: number
    notes: StoredNote[]
}

export function encodeCache(cache: QueryReferenceCache): StoredCache {
    return {
        version: QUERY_REFERENCE_CACHE_VERSION,
        notes: [...cache].map(([path, note]) => [path, note.mtime, note.size, note.keys])
    }
}

function isStoredNote(value: unknown): value is StoredNote {
    if (!Array.isArray(value) || value.length !== 4) {
        return false
    }
    const [path, mtime, size, keys] = value as unknown[]
    return (
        typeof path === 'string' &&
        typeof mtime === 'number' &&
        typeof size === 'number' &&
        Array.isArray(keys) &&
        keys.every((key) => typeof key === 'string')
    )
}

/** Anything unexpected is left out: those notes are simply read again */
export function decodeCache(stored: unknown): QueryReferenceCache {
    const cache: QueryReferenceCache = new Map()
    if (typeof stored !== 'object' || stored === null) {
        return cache
    }
    const { version, notes } = stored as Partial<StoredCache>
    if (version !== QUERY_REFERENCE_CACHE_VERSION || !Array.isArray(notes)) {
        return cache
    }
    for (const note of notes as unknown[]) {
        if (isStoredNote(note)) {
            const [path, mtime, size, keys] = note
            cache.set(path, { mtime, size, keys })
        }
    }
    return cache
}

const STORE_NAME = 'cache'
const RECORD_KEY = 'query-references'

/** The database of this vault on this device, named once at random */
export function getCacheDatabaseName(store: DeviceLocalStore): string {
    const existing = store.loadLocalStorage(QUERY_REFERENCE_CACHE_NAME_STORAGE_KEY)
    if (typeof existing === 'string' && existing !== '') {
        return existing
    }
    // Not `crypto.randomUUID`: absent outside secure contexts (mobile app schemes)
    const name = `dataview-serializer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    store.saveLocalStorage(QUERY_REFERENCE_CACHE_NAME_STORAGE_KEY, name)
    return name
}

/** The cache of one vault on this device */
export class IndexedDbQueryReferenceCacheStore implements QueryReferenceCacheStore {
    constructor(private readonly getDatabaseName: () => string) {}

    async load(): Promise<QueryReferenceCache> {
        try {
            return decodeCache(await this.withStore('readonly', (store) => store.get(RECORD_KEY)))
        } catch (error) {
            log('Could not load the query reference cache', 'warn', error)
            return new Map()
        }
    }

    async save(cache: QueryReferenceCache): Promise<void> {
        // Encoded now: the caller may clear its data right after the call
        const stored = encodeCache(cache)
        try {
            await this.withStore('readwrite', (store) => store.put(stored, RECORD_KEY))
        } catch (error) {
            log('Could not save the query reference cache', 'warn', error)
        }
    }

    private async withStore(
        mode: IDBTransactionMode,
        action: (store: IDBObjectStore) => IDBRequest
    ): Promise<unknown> {
        const database = await this.open()
        try {
            return await new Promise<unknown>((resolve, reject) => {
                const transaction = database.transaction(STORE_NAME, mode)
                const request = action(transaction.objectStore(STORE_NAME))
                transaction.oncomplete = (): void => resolve(request.result)
                transaction.onerror = (): void => reject(asError(transaction.error))
                transaction.onabort = (): void => reject(asError(transaction.error))
            })
        } finally {
            database.close()
        }
    }

    private open(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const request = window.indexedDB.open(this.getDatabaseName(), 1)
            request.onupgradeneeded = (): void => {
                request.result.createObjectStore(STORE_NAME)
            }
            request.onsuccess = (): void => resolve(request.result)
            request.onerror = (): void => reject(asError(request.error))
        })
    }
}

const asError = (error: DOMException | null): Error =>
    error ?? new Error('The IndexedDB operation was aborted')
