import { Notice, TFile, TFolder } from 'obsidian'
import type { App, EventRef, TAbstractFile } from 'obsidian'
import {
    MARKDOWN_FILE_EXTENSION,
    NOTICE_TIMEOUT,
    OBSIDIAN_INDEXING_POLL_MS,
    OBSIDIAN_INDEXING_WAIT_MAX_MS,
    QUERY_REFERENCE_CACHE_BUILD_SAVE_DELAY_MS,
    QUERY_REFERENCE_CACHE_LOAD_TIMEOUT_MS,
    QUERY_REFERENCE_CACHE_SAVE_DELAY_MS,
    QUERY_REFERENCE_INDEX_CHUNK_SIZE,
    QUERY_REFERENCE_INDEX_PAUSE_MS,
    QUERY_REFERENCE_INDEX_SETTLE_MS,
    QUERY_REFERENCE_INDEX_URGENT_CHUNK_SIZE,
    RENAME_BATCH_DELAY_MS,
    RENAME_SETTLE_RECHECK_MS
} from './constants'
import { log } from '../utils/log'
import type {
    NoteStamp,
    QueryReferenceCache,
    QueryReferenceCacheStore
} from './utils/query-reference-cache'
import { QueryReferenceIndex } from './utils/query-reference-index'
import {
    buildRenameUpdateNotice,
    collapseRenames,
    rewriteQueryCommentsForRenames,
    type LinkResolver,
    type RenameOperation
} from './utils/rewrite-renamed-references.fn'

/** What the updater needs from the plugin */
export interface RenameQueryUpdaterHost {
    app: App
    /** Register an event for cleanup on plugin unload */
    registerEvent(eventRef: EventRef): void
    /** True when the note must not be touched (frontmatter opt-out, ignored folder) */
    isNoteExcluded(file: TFile): boolean
    /** Called just before the updater writes a note (silences the plugin's own modify handler) */
    beforeWrite(file: TFile): void
    /** Called with the notes the updater rewrote (to refresh their serialized output) */
    afterRewrite(files: TFile[]): Promise<void>
    showErrorNotifications(): boolean
    /** Keeps the index between two starts, so a start only reads the changed notes (#106) */
    cacheStore: QueryReferenceCacheStore
}

/** Outcome of one rename batch */
export interface RenameBatchResult {
    queriesUpdated: number
    notesUpdated: TFile[]
}

/**
 * True while Obsidian still has notes to index. `inProgressTaskCount` is not
 * part of the public API: without it, the build only relies on its pauses.
 */
const isObsidianIndexing = (app: App): boolean => {
    const { inProgressTaskCount } = app.metadataCache as { inProgressTaskCount?: unknown }
    return typeof inProgressTaskCount === 'number' && inProgressTaskCount > 0
}

const isMarkdownFile = (file: TAbstractFile): file is TFile =>
    file instanceof TFile && file.extension === MARKDOWN_FILE_EXTENSION

/**
 * Rewrites query references when notes or folders are renamed (#87).
 *
 * - Index: {@link QueryReferenceIndex}, built in the background once started,
 *   then kept current from create/modify/delete/rename events. Modified notes
 *   are re-read after a short debounce.
 * - Start (#106): notes unchanged since the saved cache (same modification
 *   date and size) are not read. The others are read in small chunks, once
 *   Obsidian has finished its own indexing, which uses the same file queue. A
 *   rename batch that waits for the index ends the waits and the pauses.
 * - Batching: rename events are collected and processed once the vault has
 *   been quiet for {@link RENAME_BATCH_DELAY_MS}. A folder rename fires one
 *   event per descendant plus one for the folder; they become one batch, and
 *   each affected note is written at most once per batch.
 * - Writes: `vault.process` (atomic, reads the latest content, so link updates
 *   Obsidian made in the meantime are kept); only query comment text changes.
 *   A recheck after {@link RENAME_SETTLE_RECHECK_MS} reapplies the batch to
 *   the notes it wrote, in case a concurrent writer overwrote the change.
 */
export class RenameQueryUpdater {
    private readonly index = new QueryReferenceIndex()
    private eventRefs: EventRef[] = []
    private quitRef: EventRef | null = null
    private running = false
    private indexBuild: Promise<void> = Promise.resolve()
    /** Bumped by start and stop, so work of an earlier run can tell it is outdated */
    private runId = 0
    /** A rename batch waits for the index: no more waits nor pauses in the build */
    private indexIsUrgent = false

    /** State of each note when it was last read; saved with its references */
    private readonly stamps = new Map<string, NoteStamp>()
    private cacheSaveTimer: number | null = null
    /** Something changed since the last save */
    private cacheIsDirty = false
    /** Nothing is saved before: a partial cache would replace a complete one */
    private cacheIsRestored = false
    private indexIsBuilt = false
    private readonly saveCacheWhenHidden = (): void => {
        // Mobile systems can end a hidden app without any other event
        if (window.document.visibilityState === 'hidden') {
            void this.saveCacheNow()
        }
    }

    private pendingRenames: RenameOperation[] = []
    private batchTimer: number | null = null
    private batchChain: Promise<unknown> = Promise.resolve()

    /** Bumped on every rename event, so a recheck can tell it is outdated */
    private renameEventCount = 0

    private pendingReindex = new Set<string>()
    private reindexTimer: number | null = null
    private reindexFlush: Promise<void> = Promise.resolve()

    constructor(private readonly host: RenameQueryUpdaterHost) {}

    get isRunning(): boolean {
        return this.running
    }

    /** Listen to vault events and build the index in the background */
    start(): void {
        if (this.running) {
            return
        }
        this.running = true
        this.runId++
        this.indexIsUrgent = false
        this.cacheIsDirty = false
        this.cacheIsRestored = false
        this.indexIsBuilt = false
        const { vault, workspace } = this.host.app

        this.eventRefs = [
            vault.on('rename', (file, oldPath) => this.onRename(file, oldPath)),
            vault.on('modify', (file) => this.scheduleReindex(file)),
            vault.on('create', (file) => this.scheduleReindex(file)),
            vault.on('delete', (file) => {
                this.index.remove(file.path)
                this.forgetStamp(file.path)
                this.pendingReindex.delete(file.path)
            })
        ]
        // Obsidian does not unload the plugins when it closes
        this.quitRef = workspace.on('quit', (tasks) => tasks.addPromise(this.saveCacheNow()))
        this.host.registerEvent(this.quitRef)
        this.eventRefs.forEach((ref) => this.host.registerEvent(ref))
        window.document.addEventListener('visibilitychange', this.saveCacheWhenHidden)

        this.indexBuild = this.buildIndex(this.runId)
    }

    /** Stop listening and drop the index and any pending batch */
    stop(): void {
        if (!this.running) {
            return
        }
        this.running = false
        this.runId++
        this.eventRefs.forEach((ref) => this.host.app.vault.offref(ref))
        this.eventRefs = []
        if (this.quitRef !== null) {
            this.host.app.workspace.offref(this.quitRef)
            this.quitRef = null
        }
        window.document.removeEventListener('visibilitychange', this.saveCacheWhenHidden)
        if (this.batchTimer !== null) {
            window.clearTimeout(this.batchTimer)
            this.batchTimer = null
        }
        if (this.reindexTimer !== null) {
            window.clearTimeout(this.reindexTimer)
            this.reindexTimer = null
        }
        void this.saveCacheNow()
        this.pendingRenames = []
        this.pendingReindex.clear()
        this.index.clear()
        this.stamps.clear()
    }

    private async buildIndex(runId: number): Promise<void> {
        const startedAt = Date.now()
        const cache = await this.loadCache()
        if (this.runId !== runId) {
            return
        }

        const files = this.host.app.vault.getMarkdownFiles()
        const filesToRead = files.filter((file) => !this.restoreFromCache(file, cache))
        this.cacheIsRestored = true
        if (this.cacheIsDirty || [...cache.keys()].some((path) => !this.stamps.has(path))) {
            // Events during the load, or notes deleted or changed while closed
            this.scheduleCacheSave()
        }

        if (filesToRead.length > 0) {
            await this.readInBackground(filesToRead, runId)
        }
        if (this.runId !== runId) {
            return
        }
        this.indexIsBuilt = true
        void this.saveCacheNow()

        log(
            `Query reference index built in ${Date.now() - startedAt}ms: ${filesToRead.length} of ${files.length} notes read, ${this.index.noteCount} with references (${this.index.referenceCount} distinct)`,
            'debug'
        )
    }

    /** The saved cache; empty when the storage does not answer (renames wait for this) */
    private loadCache(): Promise<QueryReferenceCache> {
        return new Promise((resolve) => {
            const timer = window.setTimeout(() => {
                log('The query reference cache did not load in time', 'warn')
                resolve(new Map())
            }, QUERY_REFERENCE_CACHE_LOAD_TIMEOUT_MS)
            void this.host.cacheStore.load().then((cache) => {
                window.clearTimeout(timer)
                resolve(cache)
            })
        })
    }

    /** Use the saved references of a note that did not change. False: it must be read. */
    private restoreFromCache(file: TFile, cache: QueryReferenceCache): boolean {
        if (this.stamps.has(file.path)) {
            // Read since the start, after an event
            return true
        }
        const cached = cache.get(file.path)
        if (!cached || cached.mtime !== file.stat.mtime || cached.size !== file.stat.size) {
            return false
        }
        this.index.restore(file.path, cached.keys)
        this.stamps.set(file.path, { mtime: cached.mtime, size: cached.size })
        return true
    }

    private async readInBackground(files: TFile[], runId: number): Promise<void> {
        const waitDeadline = Date.now() + OBSIDIAN_INDEXING_WAIT_MAX_MS
        await this.pause(QUERY_REFERENCE_INDEX_SETTLE_MS, runId)

        let next = 0
        while (next < files.length) {
            while (
                this.runId === runId &&
                !this.indexIsUrgent &&
                isObsidianIndexing(this.host.app) &&
                Date.now() < waitDeadline
            ) {
                await sleep(OBSIDIAN_INDEXING_POLL_MS)
            }
            if (this.runId !== runId) {
                return
            }

            const chunkSize = this.indexIsUrgent
                ? QUERY_REFERENCE_INDEX_URGENT_CHUNK_SIZE
                : QUERY_REFERENCE_INDEX_CHUNK_SIZE
            await Promise.all(files.slice(next, next + chunkSize).map((file) => this.reindex(file)))
            next += chunkSize
            // Yield so that a large vault never blocks the UI
            await sleep(this.indexIsUrgent ? 0 : QUERY_REFERENCE_INDEX_PAUSE_MS)
        }
    }

    /** Wait, in steps, until the time is over, a rename needs the index, or the run ends */
    private async pause(duration: number, runId: number): Promise<void> {
        const step = 100
        for (let waited = 0; waited < duration; waited += step) {
            if (this.runId !== runId || this.indexIsUrgent) {
                return
            }
            await sleep(step)
        }
    }

    private async reindex(file: TFile): Promise<void> {
        const runId = this.runId
        // Before the read: a change during the read gives another stamp, so the
        // note is read again (by its modify event, or at the next start)
        const stamp: NoteStamp = { mtime: file.stat.mtime, size: file.stat.size }
        try {
            const content = await this.host.app.vault.cachedRead(file)
            // Read the path after the await: the note may have been renamed meanwhile
            if (this.runId === runId && this.host.app.vault.getFileByPath(file.path) === file) {
                this.index.update(file.path, content)
                this.stamps.set(file.path, stamp)
                this.scheduleCacheSave()
            }
        } catch (error) {
            log(`Could not index the queries of [${file.path}]`, 'warn', error)
        }
    }

    /*
     * Stamps follow the events of the notes only. Obsidian fires one event per
     * note when a folder is renamed or deleted, so the folder events are left
     * alone: going through every stamp for each subfolder froze large vaults.
     */
    private forgetStamp(path: string): void {
        if (this.stamps.delete(path)) {
            this.scheduleCacheSave()
        }
    }

    /** A rename changes neither the date nor the size of a note */
    private moveStamp(oldPath: string, newPath: string): void {
        const stamp = this.stamps.get(oldPath)
        if (stamp) {
            this.stamps.delete(oldPath)
            this.stamps.set(newPath, stamp)
            this.scheduleCacheSave()
        }
    }

    /** Save the cache later; changes until then are part of the same save */
    private scheduleCacheSave(): void {
        this.cacheIsDirty = true
        if (this.cacheSaveTimer !== null || !this.running || !this.cacheIsRestored) {
            return
        }
        this.cacheSaveTimer = window.setTimeout(
            () => void this.saveCacheNow(),
            this.indexIsBuilt
                ? QUERY_REFERENCE_CACHE_SAVE_DELAY_MS
                : QUERY_REFERENCE_CACHE_BUILD_SAVE_DELAY_MS
        )
    }

    private async saveCacheNow(): Promise<void> {
        if (this.cacheSaveTimer !== null) {
            window.clearTimeout(this.cacheSaveTimer)
            this.cacheSaveTimer = null
        }
        if (!this.cacheIsDirty || !this.cacheIsRestored) {
            return
        }
        this.cacheIsDirty = false
        await this.host.cacheStore.save(this.snapshot())
    }

    /** Every note read so far, with what the index knows about it */
    private snapshot(): QueryReferenceCache {
        const cache: QueryReferenceCache = new Map()
        for (const [path, stamp] of this.stamps) {
            cache.set(path, { ...stamp, keys: this.index.keysOf(path) })
        }
        return cache
    }

    private scheduleReindex(file: TAbstractFile): void {
        if (!isMarkdownFile(file)) {
            return
        }
        this.pendingReindex.add(file.path)
        if (this.reindexTimer !== null) {
            window.clearTimeout(this.reindexTimer)
        }
        this.reindexTimer = window.setTimeout(() => {
            this.reindexTimer = null
            void this.flushReindex()
        }, RENAME_BATCH_DELAY_MS)
    }

    /** Read the modified notes, and wait for the reads already started */
    private flushReindex(): Promise<void> {
        const previous = this.reindexFlush
        this.reindexFlush = Promise.all([previous, this.readPendingNotes()]).then(() => {})
        return this.reindexFlush
    }

    private async readPendingNotes(): Promise<void> {
        const paths = [...this.pendingReindex]
        this.pendingReindex.clear()
        const { vault } = this.host.app
        await Promise.all(
            paths.map((path) => {
                const file = vault.getFileByPath(path)
                return file ? this.reindex(file) : Promise.resolve()
            })
        )
    }

    private onRename(file: TAbstractFile, oldPath: string): void {
        this.renameEventCount++
        this.index.rename(oldPath, file.path)
        this.moveStamp(oldPath, file.path)
        if (this.pendingReindex.delete(oldPath)) {
            this.pendingReindex.add(file.path)
        }

        this.pendingRenames.push({
            kind: file instanceof TFolder ? 'folder' : 'file',
            oldPath,
            newPath: file.path
        })

        if (this.batchTimer !== null) {
            window.clearTimeout(this.batchTimer)
        }
        this.batchTimer = window.setTimeout(() => {
            this.batchTimer = null
            const renames = collapseRenames(this.pendingRenames)
            this.pendingRenames = []
            // One batch at a time: a later batch sees what an earlier one wrote
            this.batchChain = this.batchChain
                .then(() => this.processBatch(renames))
                .catch((error: unknown) =>
                    log('Could not update renamed references', 'error', error)
                )
        }, RENAME_BATCH_DELAY_MS)
    }

    /**
     * Rewrite the queries referencing the renamed entries.
     * Public for programmatic use and debugging; normally driven by events.
     */
    async processBatch(renames: RenameOperation[]): Promise<RenameBatchResult> {
        const result: RenameBatchResult = { queriesUpdated: 0, notesUpdated: [] }
        if (!this.running || renames.length === 0) {
            return result
        }

        this.indexIsUrgent = true
        await this.indexBuild
        await this.flushReindex()

        const candidates = this.index.notesAffectedBy(renames)
        log(
            `Rename batch of ${renames.length} entr(ies): ${candidates.size} note(s) may reference them`,
            'debug'
        )

        for (const path of candidates) {
            const outcome = await this.rewriteNote(
                path,
                this.index.renamesConcerning(path, renames)
            )
            if (outcome) {
                result.queriesUpdated += outcome.queriesUpdated
                result.notesUpdated.push(outcome.file)
            }
        }

        if (result.notesUpdated.length === 0) {
            return result
        }

        new Notice(
            buildRenameUpdateNotice(result.queriesUpdated, result.notesUpdated.length, renames),
            NOTICE_TIMEOUT
        )

        const written = result.notesUpdated.map((file) => file.path)
        const eventCountAtWrite = this.renameEventCount
        window.setTimeout(() => {
            // A newer rename supersedes this batch (renaming back must not be undone)
            if (this.renameEventCount === eventCountAtWrite) {
                this.batchChain = this.batchChain
                    .then(() => this.recheck(written, renames))
                    .catch((error: unknown) =>
                        log('Could not recheck renamed references', 'error', error)
                    )
            }
        }, RENAME_SETTLE_RECHECK_MS)

        await this.host.afterRewrite(result.notesUpdated)
        return result
    }

    /**
     * Reapply a batch to the notes it wrote. Rewriting is idempotent, so this
     * only changes a note whose rewrite was lost to a concurrent write.
     */
    private async recheck(paths: string[], renames: RenameOperation[]): Promise<void> {
        if (!this.running) {
            return
        }
        const repaired: TFile[] = []
        for (const path of paths) {
            const outcome = await this.rewriteNote(path, renames)
            if (outcome) {
                repaired.push(outcome.file)
            }
        }
        if (repaired.length > 0) {
            log(
                `Reapplied renamed references in ${repaired.length} note(s) after a concurrent write`,
                'info'
            )
            await this.host.afterRewrite(repaired)
        }
    }

    private async rewriteNote(
        path: string,
        renames: RenameOperation[]
    ): Promise<{ file: TFile; queriesUpdated: number } | null> {
        const { vault, metadataCache } = this.host.app
        const file = vault.getFileByPath(path)
        if (
            !file ||
            !isMarkdownFile(file) ||
            renames.length === 0 ||
            this.host.isNoteExcluded(file)
        ) {
            return null
        }

        const resolve: LinkResolver = (linkpath) =>
            metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path ?? null

        let queriesUpdated = 0
        let newContent: string | null = null
        try {
            await vault.process(file, (data) => {
                const rewrite = rewriteQueryCommentsForRenames(data, renames, resolve)
                if (rewrite.changedComments.length === 0) {
                    return data
                }
                queriesUpdated = rewrite.queriesUpdated
                newContent = rewrite.content
                this.host.beforeWrite(file)
                return rewrite.content
            })
        } catch (error) {
            log(`Could not update renamed references in [${path}]`, 'error', error)
            if (this.host.showErrorNotifications()) {
                new Notice(
                    `Dataview Serializer: could not update the queries of "${file.basename}" after a rename. See the console for details.`,
                    NOTICE_TIMEOUT
                )
            }
            return null
        }

        if (newContent === null) {
            return null
        }
        // The stamp is now outdated: the modify event reads the note again
        this.index.update(file.path, newContent)
        log(`Updated ${queriesUpdated} query(ies) in [${path}] after a rename`, 'info')
        return { file, queriesUpdated }
    }
}
