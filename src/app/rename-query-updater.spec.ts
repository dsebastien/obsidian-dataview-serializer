import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { App, TFile, TFolder } from 'obsidian'
import type { EventRef } from 'obsidian'
import {
    OBSIDIAN_INDEXING_WAIT_MAX_MS,
    QUERY_REFERENCE_CACHE_LOAD_TIMEOUT_MS,
    QUERY_REFERENCE_CACHE_SAVE_DELAY_MS,
    QUERY_REFERENCE_INDEX_CHUNK_SIZE,
    RENAME_BATCH_DELAY_MS
} from './constants'
import { RenameQueryUpdater } from './rename-query-updater'
import type { QueryReferenceCache } from './utils/query-reference-cache'

/** A clock that only moves when a test says so; drives `sleep`, timers and `Date.now` */
class FakeClock {
    now = 1_000_000
    private timers: Array<{ id: number; at: number; run: () => void }> = []
    private nextId = 1

    set(run: () => void, delay: number): number {
        const id = this.nextId++
        this.timers.push({ id, at: this.now + delay, run })
        return id
    }

    clear(id: number): void {
        this.timers = this.timers.filter((timer) => timer.id !== id)
    }

    async advance(duration: number): Promise<void> {
        const end = this.now + duration
        for (;;) {
            await settle()
            const due = this.timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)
            const timer = due[0]
            if (!timer) {
                break
            }
            this.clear(timer.id)
            this.now = Math.max(this.now, timer.at)
            timer.run()
        }
        this.now = end
        await settle()
    }
}

const realSetImmediate = setImmediate
const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
        await new Promise<void>((resolve) => realSetImmediate(resolve))
    }
}

const query = (reference: string): string => `<!-- QueryToSerialize: LIST FROM ${reference} -->\n`

const createFile = (path: string, mtime: number, size: number): TFile => {
    const name = path.split('/').pop() ?? path
    return Object.assign(new TFile(), {
        path,
        name,
        basename: name.replace(/\.md$/, ''),
        extension: 'md',
        stat: { mtime, size, ctime: 0 }
    })
}

const createVault = (notes: Record<string, string>) => {
    const contents = new Map<TFile, string>()
    const files = new Map<string, TFile>()
    const handlers = new Map<string, Set<(...args: unknown[]) => void>>()
    const reads: string[] = []
    /** Replaced by a test to slow the reads down */
    const gate = { read: (): Promise<void> => Promise.resolve() }
    const metadataCache = {
        inProgressTaskCount: 0 as number | undefined,
        getFirstLinkpathDest: (linkpath: string) =>
            [...files.values()].find((file) => file.basename === linkpath) ?? null
    }
    const emit = (name: string, ...args: unknown[]): void =>
        handlers.get(name)?.forEach((handler) => handler(...args))

    const write = (path: string, content: string, mtime: number): TFile => {
        let file = files.get(path)
        const isNew = !file
        file ??= createFile(path, mtime, content.length)
        file.stat = { ctime: 0, mtime, size: content.length }
        files.set(path, file)
        contents.set(file, content)
        emit(isNew ? 'create' : 'modify', file)
        return file
    }
    Object.entries(notes).forEach(([path, content]) => write(path, content, 1))

    const on = (name: string, handler: (...args: unknown[]) => void) => {
        const set = handlers.get(name) ?? new Set()
        handlers.set(name, set.add(handler))
        return { name, handler }
    }
    const offref = (ref: { name: string; handler: (...args: unknown[]) => void }) =>
        handlers.get(ref.name)?.delete(ref.handler)

    const app = Object.assign(new App(), {
        metadataCache,
        workspace: { on, offref },
        vault: {
            on,
            offref,
            getMarkdownFiles: () => [...files.values()],
            getFileByPath: (path: string) => files.get(path) ?? null,
            cachedRead: async (file: TFile) => {
                reads.push(file.path)
                const content = contents.get(file) ?? ''
                await gate.read()
                return content
            },
            process: (file: TFile, change: (data: string) => string) => {
                const before = contents.get(file) ?? ''
                const after = change(before)
                if (after !== before) {
                    write(file.path, after, file.stat.mtime + 1)
                }
                return Promise.resolve(after)
            }
        }
    })

    const fileAt = (path: string): TFile => {
        const file = files.get(path)
        if (!file) {
            throw new Error(`No note at ${path}`)
        }
        return file
    }

    const move = (file: TFile, newPath: string): void => {
        const oldPath = file.path
        files.delete(oldPath)
        file.path = newPath
        file.basename = (newPath.split('/').pop() ?? '').replace(/\.md$/, '')
        files.set(newPath, file)
        emit('rename', file, oldPath)
    }

    return {
        app,
        metadataCache,
        reads,
        gate,
        emit,
        listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
        write,
        content: (path: string) => contents.get(fileAt(path)),
        rename: (oldPath: string, newPath: string) => move(fileAt(oldPath), newPath),
        renameFolder: (oldPath: string, newPath: string): void => {
            const folder = Object.assign(new TFolder(), { path: newPath })
            // Like Obsidian: the folder event, then one per note
            emit('rename', folder, oldPath)
            for (const file of [...files.values()]) {
                if (file.path.startsWith(`${oldPath}/`)) {
                    move(file, newPath + file.path.slice(oldPath.length))
                }
            }
        },
        remove: (path: string): void => {
            const file = files.get(path)
            files.delete(path)
            emit('delete', file)
        }
    }
}

describe('RenameQueryUpdater index build', () => {
    let clock: FakeClock
    let saved: QueryReferenceCache
    let saves: number
    let load: () => Promise<QueryReferenceCache>
    let page: { visibilityState: string; listeners: Set<() => void> }
    const originals: Record<string, unknown> = {}
    const realNow = Date.now

    beforeEach(() => {
        clock = new FakeClock()
        saved = new Map()
        saves = 0
        load = () => Promise.resolve(structuredClone(saved))
        page = { visibilityState: 'visible', listeners: new Set() }
        originals['window'] = Reflect.get(self, 'window')
        originals['sleep'] = Reflect.get(self, 'sleep')
        Reflect.set(self, 'window', {
            setTimeout: (run: () => void, delay: number) => clock.set(run, delay),
            clearTimeout: (id: number) => clock.clear(id),
            document: {
                get visibilityState() {
                    return page.visibilityState
                },
                addEventListener: (_name: string, run: () => void) => page.listeners.add(run),
                removeEventListener: (_name: string, run: () => void) => page.listeners.delete(run)
            }
        })
        Reflect.set(
            self,
            'sleep',
            (delay: number) => new Promise<void>((resolve) => clock.set(resolve, delay))
        )
        Date.now = () => clock.now
    })

    afterEach(() => {
        Reflect.set(self, 'window', originals['window'])
        Reflect.set(self, 'sleep', originals['sleep'])
        Date.now = realNow
    })

    const createUpdater = (vault: ReturnType<typeof createVault>): RenameQueryUpdater =>
        new RenameQueryUpdater({
            app: vault.app,
            registerEvent: (_ref: EventRef) => {},
            isNoteExcluded: () => false,
            beforeWrite: () => {},
            afterRewrite: () => Promise.resolve(),
            showErrorNotifications: () => false,
            cacheStore: {
                load: () => load(),
                save: (cache) => {
                    saves++
                    saved = structuredClone(cache)
                    return Promise.resolve()
                }
            }
        })

    /** Start on a vault, finish the build, and stop (which saves the cache) */
    const runOnce = async (vault: ReturnType<typeof createVault>): Promise<void> => {
        const updater = createUpdater(vault)
        updater.start()
        await clock.advance(60_000)
        updater.stop()
        await settle()
        vault.reads.length = 0
    }

    const notes = {
        'Index.md': query('[[Target]]'),
        'Target.md': 'text',
        'Folder/Other.md': query('"Folder"')
    }

    it('reads every note without a cache', async () => {
        const vault = createVault(notes)
        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads.sort()).toEqual(Object.keys(notes).sort())
    })

    it('reads nothing when no note changed, and still rewrites on rename', async () => {
        const vault = createVault(notes)
        await runOnce(vault)

        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads).toEqual([])

        vault.rename('Target.md', 'Renamed.md')
        await clock.advance(RENAME_BATCH_DELAY_MS + 100)
        expect(vault.content('Index.md')).toBe(query('[[Renamed]]'))
    })

    it('reads only the notes whose date or size changed, and the new ones', async () => {
        const vault = createVault(notes)
        await runOnce(vault)
        vault.write('Target.md', 'text', 2)
        vault.write('Index.md', query('[[Target|longer]]'), 1)
        vault.write('New.md', 'new', 1)

        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads.sort()).toEqual(['Index.md', 'New.md', 'Target.md'])
    })

    it('follows renames and deletions in the cache', async () => {
        const vault = createVault({ ...notes, 'Gone.md': 'x' })
        const updater = createUpdater(vault)
        updater.start()
        await clock.advance(60_000)
        vault.rename('Target.md', 'Renamed.md')
        vault.renameFolder('Folder', 'Moved')
        vault.remove('Gone.md')
        await clock.advance(60_000)
        updater.stop()
        await settle()
        vault.reads.length = 0

        expect([...saved.keys()].sort()).toEqual(['Index.md', 'Moved/Other.md', 'Renamed.md'])
        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads).toEqual([])
    })

    it('drops from the saved cache the notes deleted while Obsidian was closed', async () => {
        const vault = createVault(notes)
        await runOnce(vault)
        vault.remove('Target.md')
        createUpdater(vault).start()
        await clock.advance(QUERY_REFERENCE_CACHE_SAVE_DELAY_MS + 60_000)
        expect([...saved.keys()].sort()).toEqual(['Folder/Other.md', 'Index.md'])
    })

    it('waits until Obsidian has indexed the vault, but not forever', async () => {
        const vault = createVault(notes)
        vault.metadataCache.inProgressTaskCount = 5
        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads).toEqual([])

        vault.metadataCache.inProgressTaskCount = 0
        await clock.advance(5000)
        expect(vault.reads).toHaveLength(3)

        saved = new Map()
        const busy = createVault(notes)
        busy.metadataCache.inProgressTaskCount = 5
        createUpdater(busy).start()
        await clock.advance(OBSIDIAN_INDEXING_WAIT_MAX_MS + 10_000)
        expect(busy.reads).toHaveLength(3)
    })

    it('reads at once when a rename needs the index, even while Obsidian indexes', async () => {
        const vault = createVault(notes)
        vault.metadataCache.inProgressTaskCount = 5
        createUpdater(vault).start()
        await clock.advance(10_000)
        expect(vault.reads).toEqual([])

        vault.rename('Target.md', 'Renamed.md')
        await clock.advance(RENAME_BATCH_DELAY_MS + 2000)
        expect(vault.content('Index.md')).toBe(query('[[Renamed]]'))
    })

    it('goes on where an interrupted build stopped', async () => {
        const many = Object.fromEntries(
            Array.from({ length: QUERY_REFERENCE_INDEX_CHUNK_SIZE * 3 }, (_, i) => [
                `Note ${i}.md`,
                'text'
            ])
        )
        const vault = createVault(many)
        const updater = createUpdater(vault)
        updater.start()
        while (vault.reads.length === 0) {
            await clock.advance(10)
        }
        updater.stop()
        await settle()
        const firstReads = vault.reads.length
        expect(firstReads).toBeLessThan(Object.keys(many).length)
        vault.reads.length = 0

        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads).toHaveLength(Object.keys(many).length - firstReads)
    })

    it('does not run two builds when it is stopped and started again', async () => {
        const vault = createVault(notes)
        const updater = createUpdater(vault)
        updater.start()
        updater.stop()
        updater.start()
        await clock.advance(60_000)
        expect(vault.reads).toHaveLength(3)
    })

    it('saves once for many changes', async () => {
        const vault = createVault(notes)
        createUpdater(vault).start()
        await clock.advance(60_000)
        for (let i = 2; i < 12; i++) {
            vault.write('Target.md', `text ${i}`, i)
            await clock.advance(2000)
        }
        // The end of the build saved once
        expect(saves).toBe(1)
        await clock.advance(QUERY_REFERENCE_CACHE_SAVE_DELAY_MS)
        expect(saves).toBe(2)
        expect(saved.get('Target.md')?.mtime).toBe(11)
    })

    it('saves when the build ends, without waiting for a stop', async () => {
        createUpdater(createVault(notes)).start()
        await clock.advance(10_000)
        expect([...saved.keys()].sort()).toEqual(Object.keys(notes).sort())
    })

    it('saves pending changes when Obsidian quits or is hidden', async () => {
        const vault = createVault(notes)
        createUpdater(vault).start()
        await clock.advance(10_000)

        vault.write('Target.md', 'changed', 2)
        await clock.advance(RENAME_BATCH_DELAY_MS + 100)
        const tasks: Array<Promise<unknown>> = []
        vault.emit('quit', { addPromise: (task: Promise<unknown>) => tasks.push(task) })
        await Promise.all(tasks)
        expect(saved.get('Target.md')?.mtime).toBe(2)

        vault.write('Target.md', 'changed again', 3)
        await clock.advance(RENAME_BATCH_DELAY_MS + 100)
        page.listeners.forEach((run) => run())
        expect(saved.get('Target.md')?.mtime).toBe(2)
        page.visibilityState = 'hidden'
        page.listeners.forEach((run) => run())
        expect(saved.get('Target.md')?.mtime).toBe(3)
    })

    it('removes every listener and timer when it stops', async () => {
        const vault = createVault(notes)
        const updater = createUpdater(vault)
        updater.start()
        await clock.advance(10_000)
        updater.stop()
        expect(vault.listeners()).toBe(0)
        expect(page.listeners.size).toBe(0)
    })

    it('reads every note when the storage never answers, and renames still work', async () => {
        const vault = createVault(notes)
        load = () => new Promise(() => {})
        createUpdater(vault).start()
        vault.rename('Target.md', 'Renamed.md')
        await clock.advance(QUERY_REFERENCE_CACHE_LOAD_TIMEOUT_MS + 5000)
        expect(vault.content('Index.md')).toBe(query('[[Renamed]]'))
    })

    it('keeps a complete cache when it stops during the load', async () => {
        const vault = createVault(notes)
        await runOnce(vault)
        const complete = structuredClone(saved)
        load = () =>
            new Promise((resolve) => clock.set(() => resolve(structuredClone(complete)), 5000))
        const updater = createUpdater(vault)
        updater.start()
        vault.write('Target.md', 'changed', 2)
        await clock.advance(3000)
        updater.stop()
        await settle()
        expect(saved).toEqual(complete)
    })

    it('reads a note again at the next start when it changed during its read', async () => {
        const vault = createVault(notes)
        vault.gate.read = () => new Promise((resolve) => clock.set(resolve, 500))
        const updater = createUpdater(vault)
        updater.start()
        while (vault.reads.length === 0) {
            await clock.advance(100)
        }
        // Written after the read got the old text, before the updater used it
        vault.write('Index.md', query('[[Other target]]'), 2)
        await clock.advance(600)
        updater.stop()
        await settle()
        expect(saved.get('Index.md')?.mtime).toBe(1)
        vault.gate.read = () => Promise.resolve()
        vault.reads.length = 0

        createUpdater(vault).start()
        await clock.advance(60_000)
        expect(vault.reads).toEqual(['Index.md'])
    })

    it('ignores a read that ends after the note was replaced', async () => {
        const vault = createVault(notes)
        vault.gate.read = () => new Promise((resolve) => clock.set(resolve, 500))
        const updater = createUpdater(vault)
        updater.start()
        while (vault.reads.length === 0) {
            await clock.advance(100)
        }
        vault.remove('Index.md')
        vault.write('Index.md', 'another note', 5)
        await clock.advance(600)
        updater.stop()
        await settle()
        expect(saved.has('Index.md')).toBe(false)
    })

    it('ends a rename batch only after the reads in progress', async () => {
        const vault = createVault({ 'Index.md': 'no query yet', 'Target.md': 'text' })
        createUpdater(vault).start()
        await clock.advance(10_000)
        vault.gate.read = () => new Promise((resolve) => clock.set(resolve, 3000))
        vault.write('Index.md', query('[[Target]]'), 2)
        await clock.advance(RENAME_BATCH_DELAY_MS + 200)
        vault.rename('Target.md', 'Renamed.md')
        await clock.advance(10_000)
        expect(vault.content('Index.md')).toBe(query('[[Renamed]]'))
    })

    it('stops reading while Obsidian indexes again, and paces its reads', async () => {
        const count = QUERY_REFERENCE_INDEX_CHUNK_SIZE * 5
        const vault = createVault(
            Object.fromEntries(Array.from({ length: count }, (_, i) => [`Note ${i}.md`, 'text']))
        )
        createUpdater(vault).start()
        await clock.advance(1000)
        expect(vault.reads).toHaveLength(0)
        while (vault.reads.length === 0) {
            await clock.advance(5)
        }
        expect(vault.reads).toHaveLength(QUERY_REFERENCE_INDEX_CHUNK_SIZE)

        vault.metadataCache.inProgressTaskCount = 3
        await clock.advance(30_000)
        expect(vault.reads).toHaveLength(QUERY_REFERENCE_INDEX_CHUNK_SIZE)

        vault.rename('Note 0.md', 'Renamed.md')
        await clock.advance(RENAME_BATCH_DELAY_MS + 1000)
        expect(new Set(vault.reads).size).toBe(count)
    })
})
