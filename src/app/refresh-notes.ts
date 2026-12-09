import type { TFile } from 'obsidian'
import type { RefreshedNote, RefreshOptions, RefreshReport, RefreshSkippedQuery } from './api'
import { MARKDOWN_FILE_EXTENSION } from './constants'
import { log } from '../utils/log'

/** Notes processed at the same time, as in a full scan */
const REFRESH_CONCURRENCY = 5

/** Work time after which a refresh gives control back to the event loop (typing, redraws) */
export const YIELD_AFTER_WORK_MS = 50

/** How long a refresh waits for Dataview to index recent edits */
export const INDEX_WAIT_TIMEOUT_MS = 5000

/** How often it checks the Dataview index while waiting */
export const INDEX_POLL_INTERVAL_MS = 250

/** Extra wait per note written by the previous pass (Dataview re-indexes each one) */
export const INDEX_WAIT_PER_WRITE_MS = 50

/** The longest a single index wait can last, however many notes were written */
export const INDEX_WAIT_MAX_MS = 30_000

/**
 * Time into a wait after which a note still stale is asked to re-index.
 * Dataview normally catches up on its own before that.
 */
export const INDEX_RELOAD_DELAY_MS = 2000

/** Re-index requests per wait, at most (a large sync must not flood Dataview) */
export const MAX_RELOADS_PER_WAIT = 50

/**
 * How long to wait for the index, after a pass that wrote `written` notes
 * (0 before the first pass): `INDEX_WAIT_TIMEOUT_MS`, plus
 * `INDEX_WAIT_PER_WRITE_MS` per note written, at most `INDEX_WAIT_MAX_MS`.
 */
export const indexWaitTimeout = (written: number): number =>
    Math.min(INDEX_WAIT_TIMEOUT_MS + INDEX_WAIT_PER_WRITE_MS * written, INDEX_WAIT_MAX_MS)

/** Stale notes named in a 'dataview-index-busy' report */
export const STALE_PATHS_REPORTED = 5

/**
 * Passes over the notes of one call. A pass that writes is followed by
 * another, once Dataview indexed the writes, so that a note listing another
 * note of the same call sees its new version.
 */
export const MAX_REFRESH_PASSES = 3

/**
 * Error added to the notes that did not settle: when the last pass wrote a
 * note and no later pass could run (pass limit reached, or Dataview still
 * behind), every note with queries that ran in that pass, since any of them
 * can list a note written then. A self-changing note (one showing the current
 * time, say) writes in every pass, so it marks every note of its call.
 */
export const UNSETTLED_MESSAGE =
    'Not settled: the last pass of this call still wrote a note, so this note may list an older version of it. A note that changes on every run (such as one showing the current time) never settles: refresh it alone, or the other notes without it.'

/** Reason given for a later copy of a query: only the first copy of a query text is serialized */
export const DUPLICATE_QUERY_SKIP_REASON =
    'The same query appears earlier in the note; only its first copy is serialized, so this copy kept its previous output'

/** Reason given for a query that reads `this` while Dataview has not indexed its note yet */
export const NOT_INDEXED_SKIP_REASON =
    'The query reads this note through `this`, and Dataview has not indexed the note yet; the previous output was kept'

/** Reason given for a DataviewJS query left alone while DataviewJS support is off */
export const DATAVIEWJS_OFF_SKIP_REASON = 'DataviewJS support is off; the previous output was kept'

/** Reason given for a query whose FROM clause references missing notes or folders */
export const unresolvedSkipReason = (unresolved: readonly string[]): string =>
    `Unresolved FROM references: ${unresolved.join(', ')}. The previous output was kept.`

/**
 * How the processing of one note ended. Produced by the plugin's file
 * processing (`processFile` and the refresh API share it).
 *
 * - 'not-processable': no path, or not a Markdown file
 * - 'excluded-file-type': the Canvas file or an Excalidraw drawing, never processed
 * - 'empty': the note holds no text
 * - 'throttled': cooldown or ignored folder (only when not forced)
 * - 'updated': the note holds the new output (written, or already there)
 * - 'query-errors': at least one query failed, or its output could not be placed
 * - 'exception': processing threw
 */
export type FileRunStatus =
    | 'disabled-on-device'
    | 'not-processable'
    | 'excluded-file-type'
    | 'empty'
    | 'ignored-by-flag'
    | 'throttled'
    | 'dataview-not-loaded'
    | 'no-queries'
    | 'unchanged'
    | 'updated'
    | 'conflict'
    | 'query-errors'
    | 'exception'

/** What processing one note reports to the refresh API */
export interface FileRun {
    status: FileRunStatus
    /** The run wrote the note's file */
    written: boolean
    errors: Array<{ message: string; query: string }>
    /** Queries left untouched on purpose, with the reason */
    skipped: RefreshSkippedQuery[]
    /** The message of the exception, when the status is 'exception' */
    exception?: string
}

/** What `runNoteRefresh` needs from the plugin */
export interface RefreshNotesHost {
    isDisabledOnDevice(): boolean
    isDataviewLoaded(): boolean
    /** False while Dataview is still building its index (see `isDataviewIndexReady`) */
    isDataviewIndexReady(): boolean
    /** Notes Dataview has not indexed at their saved version (see `findStaleIndexedPaths`) */
    findStaleIndexedPaths(): string[]
    /** Ask Dataview to index that note again (see `requestIndexReload`) */
    reindex(path: string): void
    sleep(ms: number): Promise<void>
    /** The current time in milliseconds (monotonic; default `performance.now`), paces the work */
    now?(): number
    /** Let the event loop run (input, redraws) before the refresh goes on (default: `setTimeout(0)`) */
    yieldToEventLoop?(): Promise<void>
    /** The Markdown note at exactly that vault path, or null (see `createMarkdownFileResolver`) */
    resolveFile(path: string): TFile | null
    /**
     * Process one note: forced, automatic query modes, nothing written when a
     * query fails, no notice
     */
    refreshFile(file: TFile): Promise<FileRun>
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** The `index` of the Dataview API (its `FullIndex`), when it is an object */
const dataviewIndexOf = (dataviewApi: object): object | null => {
    const index: unknown = 'index' in dataviewApi ? dataviewApi.index : undefined
    return isObject(index) ? index : null
}

/** The pages of the Dataview index (`index.pages`, a map keyed by path), when readable */
const pagesOf = (dataviewApi: object): { get(path: string): unknown } | null => {
    const index = dataviewIndexOf(dataviewApi)
    if (!index || !('pages' in index)) {
        return null
    }
    const pages: unknown = index.pages
    if (!isObject(pages) || !('get' in pages) || typeof pages.get !== 'function') {
        return null
    }
    return pages as { get(path: string): unknown }
}

/**
 * Whether Dataview has a page for the note (any version). Until it has one,
 * `this` in the note's queries is an empty page.
 * Read defensively: a Dataview without `index.pages` counts as indexed.
 *
 * @param dataviewApi the Dataview API
 * @param path the vault path of the note
 */
export const isNoteIndexed = (dataviewApi: object, path: string): boolean => {
    const lookup = pagesOf(dataviewApi)
    return lookup === null || lookup.get(path) !== undefined
}

/**
 * Whether Dataview has finished indexing the vault. Just after startup its
 * index is partial, and queries run then return lists with missing rows.
 * Read defensively: a Dataview without `index.initialized` counts as ready.
 *
 * @param dataviewApi the Dataview API (`api.index` is its `FullIndex`)
 */
export const isDataviewIndexReady = (dataviewApi: object): boolean => {
    const index = dataviewIndexOf(dataviewApi)
    if (!index || !('initialized' in index)) {
        return true
    }
    return index.initialized !== false
}

/** Milliseconds of a Luxon DateTime (Dataview's page mtime) or a number; null otherwise */
const toMillis = (value: unknown): number | null => {
    if (typeof value === 'number') {
        return value
    }
    if (isObject(value) && 'toMillis' in value && typeof value.toMillis === 'function') {
        const millis: unknown = (value as { toMillis(): unknown }).toMillis()
        return typeof millis === 'number' ? millis : null
    }
    return null
}

/**
 * The notes Dataview has not indexed at their saved version:
 * `index.pages.get(path).mtime` differs from the file's `stat.mtime` (older
 * after an edit; newer when the file's time went back), or the note is not in
 * the index yet (just created). Dataview re-indexes a saved note in the
 * background, so a query run before that still sees the old version.
 *
 * Read defensively: whatever cannot be read (no `index.pages`, a page or a
 * file without a time) counts as current.
 *
 * @param dataviewApi the Dataview API
 * @param files the Markdown files of the vault
 */
export const findStaleIndexedPaths = (dataviewApi: object, files: readonly TFile[]): string[] => {
    const lookup = pagesOf(dataviewApi)
    if (!lookup) {
        return []
    }

    const stale: string[] = []
    for (const file of files) {
        const stat: unknown = file.stat
        const fileMtime = isObject(stat) && 'mtime' in stat ? toMillis(stat.mtime) : null
        if (fileMtime === null) {
            continue
        }
        const page = lookup.get(file.path)
        if (page === undefined) {
            stale.push(file.path)
            continue
        }
        const pageMtime = isObject(page) && 'mtime' in page ? toMillis(page.mtime) : null
        if (pageMtime !== null && pageMtime !== fileMtime) {
            stale.push(file.path)
        }
    }
    return stale
}

/**
 * Ask Dataview to index a note again, through its public `index.reload(file)`.
 * Defensive: does nothing with a Dataview without it, and never throws.
 */
export const requestIndexReload = (dataviewApi: object, file: TFile): void => {
    const index = dataviewIndexOf(dataviewApi)
    if (!index || !('reload' in index) || typeof index.reload !== 'function') {
        return
    }
    try {
        const reloading: unknown = (index as { reload(file: TFile): unknown }).reload(file)
        if (reloading instanceof Promise) {
            reloading.catch(() => undefined)
        }
    } catch {
        // An older or broken index: the wait reports the note as stale
    }
}

/** The vault lookups `createMarkdownFileResolver` needs */
export interface MarkdownFileLookup {
    getFileByPath(path: string): TFile | null
    getMarkdownFiles(): TFile[]
}

const isMarkdownFile = (file: TFile | null | undefined): file is TFile =>
    !!file && file.extension === MARKDOWN_FILE_EXTENSION

/**
 * A lookup of the Markdown note at exactly a vault path. No normalization: a
 * name on disk may hold a non-breaking space or decomposed Unicode, and
 * `normalizePath` would turn it into another note's name, so a path that only
 * normalizes to a note finds nothing. When the vault lookup does not return
 * the exact path, the vault's Markdown files are listed once, on first need.
 */
export const createMarkdownFileResolver = (
    vault: MarkdownFileLookup
): ((path: string) => TFile | null) => {
    let byPath: Map<string, TFile> | undefined
    return (path) => {
        const direct = vault.getFileByPath(path)
        if (isMarkdownFile(direct) && direct.path === path) {
            return direct
        }
        byPath ??= new Map(vault.getMarkdownFiles().map((file) => [file.path, file]))
        const listed = byPath.get(path)
        return isMarkdownFile(listed) ? listed : null
    }
}

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** Run statuses after which a note is not run again in a later pass */
const FINAL_STATUSES: ReadonlySet<FileRunStatus> = new Set<FileRunStatus>([
    'not-processable',
    'excluded-file-type',
    'empty',
    'ignored-by-flag',
    'no-queries'
])

/**
 * The API entry for one note, from how its last pass ended. A 'failed'
 * outcome always carries at least one error.
 *
 * @param writes how many times the call wrote the note
 * @param unsettled the note did not settle (see `UNSETTLED_MESSAGE`)
 */
export const toRefreshedNote = (
    path: string,
    file: TFile,
    run: FileRun,
    writes = 0,
    unsettled = false
): RefreshedNote => {
    const wrote = writes > 0
    const errors = run.errors.map(({ query, message }) => ({ query, message }))
    const skipped = run.skipped.map(({ query, reason }) => ({ query, reason }))
    const note = (outcome: RefreshedNote['outcome']): RefreshedNote => {
        if (unsettled && (outcome === 'updated' || outcome === 'unchanged')) {
            errors.push({ query: '', message: UNSETTLED_MESSAGE })
        }
        return { path, resolvedPath: file.path, outcome, writes, errors, skipped }
    }
    const failed = (message?: string): RefreshedNote => {
        if (message !== undefined || errors.length === 0) {
            errors.push({ query: '', message: message ?? 'The note could not be refreshed' })
        }
        return note('failed')
    }

    switch (run.status) {
        case 'updated':
        case 'conflict':
            return note(run.status)
        // A note written by an earlier pass is 'updated' (a once query that
        // ran then is not run again: its note has no query left to run)
        case 'unchanged':
            return note(wrote ? 'updated' : 'unchanged')
        case 'no-queries':
            return note(wrote ? 'updated' : 'no-queries')
        // Empty after a pass wrote it (an ejected query that left nothing)
        case 'empty':
            return note(wrote ? 'updated' : 'no-queries')
        case 'excluded-file-type':
        case 'ignored-by-flag':
            return note('ignored')
        case 'not-processable':
            return { path, resolvedPath: null, outcome: 'not-found', writes, errors, skipped }
        case 'query-errors':
            return failed()
        case 'exception':
            return failed(run.exception ?? 'Unknown error')
        case 'dataview-not-loaded':
            return failed('Dataview was unloaded during the refresh')
        case 'disabled-on-device':
            return failed('The plugin was disabled on this device during the refresh')
        case 'throttled':
            return failed('The note was not processed (cooldown or ignored folder)')
    }
}

/**
 * Wait until Dataview has indexed every saved note, for at most `timeoutMs`.
 * A note still stale `INDEX_RELOAD_DELAY_MS` into the wait is asked once to
 * re-index (Dataview usually catches up on its own; one that it never
 * re-indexes would otherwise block every call), at most `MAX_RELOADS_PER_WAIT`.
 *
 * @returns the notes still stale (empty when the index is current)
 */
const waitForIndex = async (
    host: RefreshNotesHost,
    timeoutMs: number,
    signal?: AbortSignal
): Promise<string[]> => {
    const reindexed = new Set<string>()
    let waited = 0
    let stale = host.findStaleIndexedPaths()
    while (stale.length > 0 && waited < timeoutMs && !signal?.aborted) {
        if (waited >= INDEX_RELOAD_DELAY_MS) {
            for (const path of stale) {
                if (reindexed.size >= MAX_RELOADS_PER_WAIT) {
                    break
                }
                if (!reindexed.has(path)) {
                    reindexed.add(path)
                    host.reindex(path)
                }
            }
        }
        await host.sleep(INDEX_POLL_INTERVAL_MS)
        waited += INDEX_POLL_INTERVAL_MS
        stale = host.findStaleIndexedPaths()
    }
    return stale
}

/** What one pass over the notes produced */
interface PassResult {
    /** The run of each note that was processed, by path */
    runs: Map<string, FileRun>
    /** The signal aborted before every note was processed */
    stopped: boolean
}

const reportProgress = (
    onProgress: RefreshOptions['onProgress'],
    done: number,
    total: number,
    pass: number,
    notes: number
): void => {
    if (!onProgress) {
        return
    }
    try {
        onProgress({ done, total, pass, notes })
    } catch (error) {
        log('refreshNotes: the onProgress callback threw', 'error', error)
    }
}

/**
 * One pass: up to `REFRESH_CONCURRENCY` notes at a time. A note is started
 * only while the signal has not aborted, so a stop ends the pass after the
 * notes that run (a write is never cut). After more than `YIELD_AFTER_WORK_MS`
 * of work, the next note waits for the event loop.
 */
const runPass = async (
    host: RefreshNotesHost,
    files: TFile[],
    pass: number,
    notes: number,
    { onProgress, signal }: RefreshOptions
): Promise<PassResult> => {
    const runs = new Map<string, FileRun>()
    const now = host.now ? host.now.bind(host) : (): number => performance.now()
    const pause = host.yieldToEventLoop
        ? host.yieldToEventLoop.bind(host)
        : (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0))
    let lastPause = now()
    let next = 0
    const worker = async (): Promise<void> => {
        while (next < files.length && !signal?.aborted) {
            if (now() - lastPause > YIELD_AFTER_WORK_MS) {
                // Claimed before the wait, so the other workers do not pause too
                lastPause = now()
                await pause()
                continue
            }
            const file = files[next++]!
            const run = await host.refreshFile(file).catch((error: unknown): FileRun => ({
                status: 'exception',
                written: false,
                errors: [],
                skipped: [],
                exception: errorMessage(error)
            }))
            runs.set(file.path, run)
            reportProgress(onProgress, runs.size, files.length, pass, notes)
        }
    }
    await Promise.all(Array.from({ length: REFRESH_CONCURRENCY }, worker))
    return { runs, stopped: runs.size < files.length }
}

/** An entry for a note that was not processed */
const missingNote = (
    path: string,
    outcome: 'not-found' | 'stopped',
    resolvedPath: string | null
): RefreshedNote => ({ path, resolvedPath, outcome, writes: 0, errors: [], skipped: [] })

/**
 * Refresh the serialized queries of the given notes and report what happened
 * to each one (`DataviewSerializerApi.refreshNotes`).
 *
 * Nothing runs when the plugin is disabled on this device, Dataview is not
 * loaded, its index is still loading, or it has not indexed recent edits
 * within `INDEX_WAIT_TIMEOUT_MS`. Each note is processed once per pass, even
 * when given several times. A pass that wrote a note is followed by another
 * (up to `MAX_REFRESH_PASSES`) once Dataview indexed the writes; when the
 * last pass still wrote, every note that ran in it gets the `UNSETTLED_MESSAGE`
 * error and is listed in `unsettledPaths`.
 * The report has one entry per input path, in input order.
 *
 * @throws TypeError when `paths` is not an array
 */
export async function runNoteRefresh(
    paths: string[],
    host: RefreshNotesHost,
    options: RefreshOptions = {}
): Promise<RefreshReport> {
    const { signal } = options
    // A script can pass anything, despite the types
    const input: unknown = paths
    if (!Array.isArray(input)) {
        throw new TypeError('refreshNotes(paths): paths must be an array of vault paths')
    }

    const notRun = (state: RefreshReport['state'], stalePaths?: string[]): RefreshReport => ({
        state,
        ...(stalePaths ? { stalePaths } : {}),
        notes: paths.map((path) => ({
            path,
            resolvedPath: null,
            outcome: 'not-run',
            writes: 0,
            errors: [],
            skipped: []
        }))
    })

    if (host.isDisabledOnDevice()) {
        return notRun('disabled-on-device')
    }
    if (!host.isDataviewLoaded()) {
        return notRun('dataview-not-loaded')
    }
    if (!host.isDataviewIndexReady()) {
        return notRun('dataview-index-not-ready')
    }
    const stale = signal?.aborted ? [] : await waitForIndex(host, indexWaitTimeout(0), signal)
    // A stop during the wait goes on to the report: no note is refreshed
    if (stale.length > 0 && !signal?.aborted) {
        return notRun('dataview-index-busy', stale.slice(0, STALE_PATHS_REPORTED))
    }

    const filesByInput = paths.map((path) =>
        typeof path === 'string' ? host.resolveFile(path) : null
    )
    const uniqueFiles = new Map<string, TFile>()
    for (const file of filesByInput) {
        if (file && !uniqueFiles.has(file.path)) {
            uniqueFiles.set(file.path, file)
        }
    }

    const runsByPath = new Map<string, FileRun>()
    const writes = new Map<string, number>()
    const unsettled = new Set<string>()
    let toRun = signal?.aborted ? [] : [...uniqueFiles.values()]
    let stopped = signal?.aborted === true
    /* Marks the notes with queries that ran in any pass: a note listing another
       one may hold an older version of it if no later pass checked the writes */
    const markUnsettled = (): void => {
        for (const path of uniqueFiles.keys()) {
            const run = runsByPath.get(path)
            if (run && !FINAL_STATUSES.has(run.status)) {
                unsettled.add(path)
            }
        }
    }
    for (let pass = 1; toRun.length > 0; pass++) {
        const { runs, stopped: stoppedInPass } = await runPass(
            host,
            toRun,
            pass,
            uniqueFiles.size,
            options
        )
        const writtenNow: string[] = []
        for (const [path, run] of runs) {
            runsByPath.set(path, run)
            if (run.written) {
                writes.set(path, (writes.get(path) ?? 0) + 1)
                writtenNow.push(path)
            }
        }

        // Stopped: no later pass. Once the call wrote, the writes are unseen by
        // the notes that did not run again, so every note that ran is not settled.
        if (stoppedInPass || signal?.aborted) {
            stopped = true
            if (writes.size > 0) {
                markUnsettled()
            }
            break
        }
        if (writtenNow.length === 0) {
            break
        }
        // The last pass wrote, and no later pass will run (pass limit reached,
        // or Dataview still behind): no note that ran in it may have seen those
        // writes, whether it changed or not (it can list a note written then)
        if (
            pass >= MAX_REFRESH_PASSES ||
            (await waitForIndex(host, indexWaitTimeout(writtenNow.length), signal)).length > 0 ||
            signal?.aborted
        ) {
            stopped = signal?.aborted === true
            markUnsettled()
            break
        }
        toRun = [...uniqueFiles.values()].filter(
            (file) => !FINAL_STATUSES.has(runsByPath.get(file.path)?.status ?? 'no-queries')
        )
    }

    const unsettledPaths = [...uniqueFiles.keys()].filter((path) => unsettled.has(path))
    return {
        state: 'ready',
        ...(unsettledPaths.length > 0 ? { unsettledPaths } : {}),
        notes: paths.map((path, index): RefreshedNote => {
            const file = filesByInput[index]
            if (!file) {
                return missingNote(path, 'not-found', null)
            }
            const run = runsByPath.get(file.path)
            if (run) {
                return toRefreshedNote(
                    path,
                    file,
                    run,
                    writes.get(file.path) ?? 0,
                    unsettled.has(file.path)
                )
            }
            return stopped
                ? missingNote(path, 'stopped', file.path)
                : missingNote(path, 'not-found', null)
        })
    }
}
