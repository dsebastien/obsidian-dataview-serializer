import { describe, expect, it } from 'bun:test'
import {
    decodeCache,
    encodeCache,
    getCacheDatabaseName,
    QUERY_REFERENCE_CACHE_VERSION,
    type QueryReferenceCache
} from './query-reference-cache'

describe('query reference cache', () => {
    const cache: QueryReferenceCache = new Map([
        ['A.md', { mtime: 1, size: 10, keys: ['l:b', 'p:Folder'] }],
        ['No query.md', { mtime: 2, size: 20, keys: [] }]
    ])

    it('gives back what was saved, notes without references included', () => {
        expect(decodeCache(structuredClone(encodeCache(cache)))).toEqual(cache)
    })

    it('is empty when nothing, something else or another version was saved', () => {
        expect(decodeCache(undefined).size).toBe(0)
        expect(decodeCache('text').size).toBe(0)
        expect(decodeCache({ version: QUERY_REFERENCE_CACHE_VERSION }).size).toBe(0)
        expect(
            decodeCache({ ...encodeCache(cache), version: QUERY_REFERENCE_CACHE_VERSION + 1 }).size
        ).toBe(0)
    })

    it('leaves out damaged entries only', () => {
        const notes: unknown[] = [
            ...encodeCache(cache).notes,
            null,
            ['B.md', 1, 2],
            ['C.md', '1', 2, []],
            ['D.md', 1, 2, [3]]
        ]
        expect(decodeCache({ version: QUERY_REFERENCE_CACHE_VERSION, notes })).toEqual(cache)
    })

    it('names the database of a vault once', () => {
        const storage = new Map<string, unknown>()
        const store = {
            loadLocalStorage: (key: string): unknown => storage.get(key) ?? null,
            saveLocalStorage: (key: string, data: unknown): void => void storage.set(key, data)
        }
        const name = getCacheDatabaseName(store)
        expect(name).toStartWith('dataview-serializer-')
        expect(getCacheDatabaseName(store)).toBe(name)
    })
})
