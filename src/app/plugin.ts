import { migrateCommandReferences, type AppLike } from './utils/migrate-command-references.fn'
import { registerWhatsNewView } from './whats-new'
import { App, debounce, normalizePath, Notice, Plugin, TAbstractFile, TFile } from 'obsidian'
import type { EventRef } from 'obsidian'
import { createDefaultSettings, type PluginSettings } from './types/plugin-settings.intf'
import { SettingsTab } from './settings/settings-tab'
import { isDebugModeEnabled, log, setDebugMode } from '../utils/log'
import { produce } from 'immer'
import type { Draft } from 'immer'
import { isExcalidrawFile } from './utils/is-excalidraw-file.fn'
import { isIgnoredByFrontmatter } from './utils/is-ignored-by-frontmatter.fn'
import { resolvePathPlaceholders } from './utils/resolve-path-placeholders.fn'
import {
    DEFAULT_CANVAS_FILE_NAME,
    IGNORE_FRONTMATTER_KEY,
    MARKDOWN_FILE_EXTENSION,
    MINIMUM_MS_BETWEEN_EVENTS,
    MINIMUM_SECONDS_BETWEEN_UPDATES,
    NOTICE_TIMEOUT,
    UNRESOLVED_REFERENCE_NOTICE_COOLDOWN_MS,
    QUERY_FLAG_CLOSE,
    QUERY_FLAG_OPEN,
    SERIALIZED_QUERY_END,
    SERIALIZED_QUERY_START,
    SERIALIZED_QUERY_START_ALT,
    SERIALIZED_QUERY_END_ALT,
    SERIALIZED_DATAVIEWJS_START,
    SERIALIZED_DATAVIEWJS_END,
    SERIALIZED_DATAVIEWJS_START_ALT,
    SERIALIZED_DATAVIEWJS_END_ALT
} from './constants'
import type { DataviewApi } from 'obsidian-dataview/lib/api/plugin-api'
import type { QuerySerializationResult } from './types/query-result.intf'

/**
 * Structural view of Obsidian's undocumented `app.plugins` registry. Only the
 * path needed to reach the Dataview API is declared; the registry is not part of
 * Obsidian's public typings.
 */
interface AppWithPluginsRegistry {
    plugins?: {
        plugins?: {
            dataview?: {
                api?: DataviewApi
            }
        }
    }
}

/**
 * Get the Dataview API from the app object.
 * This avoids requiring obsidian-dataview at runtime.
 */
function getDataviewApi(app: App): DataviewApi | undefined {
    return (app as App & AppWithPluginsRegistry).plugins?.plugins?.dataview?.api
}
import { add, isAfter } from 'date-fns'
import { serializeQuery } from './utils/serialize-query.fn'
import { buildVaultNameIndex } from './utils/vault-name-index.fn'
import type { VaultNameIndex } from './utils/vault-name-index.fn'
import { findQueriesWithDuplicates } from './utils/find-queries.fn'
import { getBlockquotePrefix, stripBlockquoteMarkers, stripLinePrefix } from './utils/blockquote.fn'
import { buildSerializedBlock } from './utils/build-serialized-block.fn'
import {
    buildAlreadySerializedRegex,
    buildBlockQueryReplacementRegex,
    buildDataviewJSReplacementRegex,
    findResultBlockRanges,
    matchExistingDataviewJSBlock,
    matchExistingSerializedBlock
} from './utils/serialized-block-regexes.fn'
import { isTableQuery } from './utils/is-table-query.fn'
import { shouldSkipQuery } from './utils/should-skip-query.fn'
import { refreshButtonExtension } from './refresh-button-extension'
import {
    convertQueryAtCursor,
    convertAllQueries,
    convertSelectedQuery
} from './utils/convert-dataview-query.fn'
import {
    findInlineQueries,
    hasInlineQueryMarker,
    buildSerializedInlineQuery,
    type InlineQueryWithContext
} from './utils/find-inline-queries.fn'
import { serializeInlineQuery, isInsideTable } from './utils/serialize-inline-query.fn'
import { processInBatches } from './utils/batch-processor'
import { isInScanScope } from './utils/is-in-scan-scope.fn'
import {
    loadPeriodicSerializationConfig,
    savePeriodicSerializationConfig,
    type PeriodicSerializationConfig
} from './utils/periodic-serialization-config'
import { PeriodicSerializer } from './utils/periodic-serializer'
import { removeAllQueries } from './utils/remove-all-queries.fn'
import {
    findCodeRanges,
    indexOfOutsideCode,
    type CodeRange,
    matchOutsideCode,
    replaceOutsideCode
} from './utils/code-ranges.fn'
import {
    findDataviewJSQueriesWithDuplicates,
    type DataviewJSQueryWithContext
} from './utils/find-dataviewjs-queries.fn'
import { serializeDataviewJSQuery } from './utils/serialize-dataviewjs-query.fn'
import { isDisabledOnDevice, setDisabledOnDevice } from './utils/device-disabled'
import { applyQueryTextVisibility } from './utils/query-text-visibility'
import { findUnresolvedFromSources } from './utils/extract-from-sources.fn'
import {
    getCacheDatabaseName,
    IndexedDbQueryReferenceCacheStore
} from './utils/query-reference-cache'
import { referencesThis } from './utils/references-this.fn'
import { IndexWaitList } from './index-wait-list'
import { RenameQueryUpdater } from './rename-query-updater'
import { QueryValidator } from './query-validator'
import { QueryValidationModal } from './ui/query-validation-modal'
import type {
    DataviewSerializerApi,
    RefreshOptions,
    RefreshReport,
    RefreshSkippedQuery
} from './api'
import {
    DATAVIEWJS_OFF_SKIP_REASON,
    DUPLICATE_QUERY_SKIP_REASON,
    createMarkdownFileResolver,
    findStaleIndexedPaths,
    isNoteIndexed,
    NOT_INDEXED_SKIP_REASON,
    isDataviewIndexReady,
    requestIndexReload,
    runNoteRefresh,
    unresolvedSkipReason,
    type FileRun,
    type FileRunStatus
} from './refresh-notes'
import {
    buildUnresolvedReferencesNotice,
    UnresolvedReferenceNoticeThrottle,
    type SkippedQuery
} from './utils/unresolved-reference-notices'

/** The insert query block command; it used to repeat the plugin id. */
const INSERT_QUERY_BLOCK_COMMAND_ID = 'insert-query-block'
const LEGACY_INSERT_QUERY_BLOCK_COMMAND_ID = 'insert-dataview-serializer-block'

/**
 * Maximum number of error notifications to show during batch operations
 */
const MAX_ERROR_NOTIFICATIONS = 3

/**
 * Result of processing a file
 */
interface FileProcessingResult {
    filePath: string
    errors: Array<{
        message: string
        query: string
    }>
    /**
     * Whether the file content was actually modified and saved.
     */
    updated?: boolean
    /**
     * Queries left untouched because their FROM clause references a missing
     * note or folder (see `skipQueriesWithUnresolvedReferences`).
     */
    skipped: SkippedQuery[]
    /**
     * A query reading `this` was left untouched because Dataview had not
     * indexed the note yet (see `skipIfNotIndexed`). Automatic updates retry
     * the note later.
     */
    awaitingIndex?: boolean
}

/**
 * How one run of the file processing behaves. `processFile` maps its
 * positional arguments onto it; the refresh API sets `refreshMode`.
 */
interface FileProcessingOptions {
    /** Bypass the cooldown and the ignored folders (never the per-note ignore flag) */
    force: boolean
    /** Only process this query */
    targetQuery?: string | undefined
    /** Manual queries run and once queries re-run */
    isManualTrigger: boolean
    /**
     * The refresh API (`refreshNotes`): read the note from disk, write nothing
     * when a query fails, write empty results, report the DataviewJS queries
     * left alone while DataviewJS support is off, start the cooldown only after
     * a write, show no notice
     */
    refreshMode?: boolean
}

/**
 * Outcome of one run of the file processing: what `processFile` returns,
 * plus how the run ended (used by the refresh API).
 */
interface FileRunDetails {
    result: FileProcessingResult
    status: FileRunStatus
    /** The run wrote the note's file */
    written: boolean
    /** Queries skipped for another reason than unresolved references (refresh mode) */
    otherSkipped: RefreshSkippedQuery[]
    /** The message of the exception, when the status is 'exception' */
    exception?: string
}

/**
 * State shared by the query loops of one run
 */
interface RunContext {
    /** Queries not filtered out by the target query, nor skipped by their update mode */
    queriesToRun: number
    /** See `FileProcessingOptions.refreshMode` */
    refreshMode: boolean
    /** See `FileRunDetails.otherSkipped` */
    otherSkipped: RefreshSkippedQuery[]
    /** Line end of the note (`\r\n` when it holds one), used in what is written */
    lineEnding: string
    /** What the run placed in the text, checked before writing (refresh mode) */
    placements: Placement[]
}

/**
 * A query that ran in refresh mode, and what it left in the text: exactly one
 * result block after its definition (the placed one, the current one, or none
 * for an empty result), and no stale result block behind it; or, once ejected,
 * no definition at all.
 */
interface Placement {
    query: string
    /** Matches the query definition and the result block attached to it */
    locate: RegExp
    /** The text the run put in place of that match, when it replaced it */
    placed?: string
    /** The run ejected the query (once-and-eject): its definition must be gone */
    ejected?: boolean
    resultStarts: readonly string[]
}

const createRunContext = (refreshMode = false, lineEnding = '\n'): RunContext => ({
    queriesToRun: 0,
    refreshMode,
    otherSkipped: [],
    lineEnding,
    placements: []
})

/** The line end a note uses: CRLF when it holds any, LF otherwise */
const lineEndingOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n')

/** `text` with LF line ends */
const toLf = (text: string): string => text.replace(/\r\n/g, '\n')

/** `text` with the given line ends (unchanged for LF, so LF notes stay byte for byte) */
const withLineEnding = (text: string, lineEnding: string): string =>
    lineEnding === '\n' ? text : toLf(text).replace(/\n/g, lineEnding)

/**
 * `replacement` without its final line end when the text it replaces had none
 * (it ran to the end of the note), so a rewrite keeps the end of the note
 */
const keepFinalLineEnd = (replacement: string, replaced: string): string =>
    /\r?\n$/.test(replaced) ? replacement : replacement.replace(/\r?\n$/, '')

/** Result start markers, trimmed, to spot a second result block */
const QUERY_RESULT_STARTS = [SERIALIZED_QUERY_START.trim(), SERIALIZED_QUERY_START_ALT.trim()]
const DATAVIEWJS_RESULT_STARTS = [
    SERIALIZED_DATAVIEWJS_START.trim(),
    SERIALIZED_DATAVIEWJS_START_ALT.trim()
]

/**
 * Why a placement did not land in `text`, or null when it did. Guards the
 * refresh API against an output that the replacement could not put in place
 * (a marker the regexes do not recognize) or that left a second result block.
 */
const checkPlacement = (
    text: string,
    placement: Placement,
    codeRanges: readonly CodeRange[]
): string | null => {
    if (placement.ejected) {
        return matchOutsideCode(text, placement.locate, codeRanges)
            ? 'The query could not be removed from the note (once-and-eject); nothing was written'
            : null
    }

    let after: number
    if (placement.placed !== undefined) {
        const needle = placement.placed.replace(/\r?\n$/, '')
        const index = indexOfOutsideCode(text, needle, codeRanges)
        if (index === -1) {
            return 'The new result block could not be placed in the note; nothing was written'
        }
        after = index + needle.length
    } else {
        const match = matchOutsideCode(text, placement.locate, codeRanges)
        if (!match) {
            return 'The query could not be found in the updated note; nothing was written'
        }
        after = match.index + match[0].length
    }
    const next = text
        .slice(after)
        .split('\n')
        .map((line) => stripBlockquoteMarkers(line).trim())
        .find((line) => line !== '')
    if (next !== undefined && placement.resultStarts.some((start) => next.startsWith(start))) {
        return 'A stale result block follows this query (a second block, or one not attached to it); nothing was written'
    }
    return null
}

/**
 * How a DataviewJS query is named in errors and skip reports
 */
const dataviewJSQueryLabel = (jsCode: string): string =>
    jsCode.substring(0, 50) + (jsCode.length > 50 ? '...' : '')

/**
 * Why a note is not processed (see `getIgnoreReason`)
 */
type IgnoreReason =
    'not-processable' | 'excluded-file-type' | 'empty' | 'ignored-by-flag' | 'throttled'

/**
 * A query error, with the file it occurred in
 */
interface BatchError {
    filePath: string
    error: { message: string; query: string }
}

/**
 * Outcome of a vault-wide serialization run
 */
interface FullScanSummary {
    scannedCount: number
    updatedCount: number
    errors: BatchError[]
    skipped: SkippedQuery[]
}

export class DataviewSerializerPlugin extends Plugin {
    /**
     * The plugin settings are immutable
     */
    // `override` required: `Plugin.settings?: unknown` exists in the 1.13+
    // typings, so redeclaring it without the modifier is a TS4114 error.
    override settings: PluginSettings = produce(createDefaultSettings(), () => {})
    /**
     * The API of the Dataview plugin, read from the plugin registry on every
     * use. Disabling and re-enabling Dataview registers a new API object; a
     * reference kept from startup keeps answering from the old index, which no
     * longer sees edits, so serialized output silently stops changing.
     */
    get dataviewApi(): DataviewApi | undefined {
        return getDataviewApi(this.app)
    }
    /**
     * When a recently updated file can be updated again
     */
    nextPossibleUpdates: Map<string, Date> = new Map<string, Date>()
    /**
     * List of recently updated files in the vault
     * Those will be processed by the next scheduled update
     */
    recentlyUpdatedFiles: Set<TAbstractFile> = new Set<TAbstractFile>()
    /**
     * Notes an automatic update left for later because Dataview had not
     * indexed them yet (see `index-wait-list.ts`)
     */
    indexWaitList: IndexWaitList<TFile> = new IndexWaitList<TFile>()
    /** Timer that processes the notes Dataview never reported (fallback) */
    private indexWaitTimer: number | null = null
    /**
     * Event handler references for create, modify, rename events
     * Stored to allow unregistering when automatic updates are disabled
     */
    private createEventRef: EventRef | null = null
    private modifyEventRef: EventRef | null = null
    private renameEventRef: EventRef | null = null
    private dataviewMetadataChangeEventRef: EventRef | null = null
    private dataviewIndexReadyEventRef: EventRef | null = null

    /**
     * Set of files to ignore during the next file event.
     * Used to prevent infinite loops or unwanted side effects when the plugin modifies a file.
     */
    private filesToIgnoreFileEvents: Set<string> = new Set()

    /**
     * Keeps automatic runs from repeating the same "unresolved references"
     * notice on every edit or timer tick.
     */
    private unresolvedReferenceNoticeThrottle = new UnresolvedReferenceNoticeThrottle(
        UNRESOLVED_REFERENCE_NOTICE_COOLDOWN_MS
    )

    /**
     * Rewrites query references when notes or folders are renamed (#87).
     * Runs while "Update queries when notes or folders are renamed" is on and
     * the plugin is not disabled on this device.
     */
    private renameQueryUpdater = new RenameQueryUpdater({
        app: this.app,
        registerEvent: (eventRef) => this.registerEvent(eventRef),
        isNoteExcluded: (file) => this.isNoteExcludedFromProcessing(file),
        beforeWrite: (file) => this.markAsPluginWrite(file.path),
        afterRewrite: (files) => this.refreshAfterQueryRewrite(files),
        showErrorNotifications: () => this.settings.showErrorNotifications,
        cacheStore: new IndexedDbQueryReferenceCacheStore(() => getCacheDatabaseName(this.app))
    })

    /**
     * Vault-wide query validation and the self-reference fix (#89).
     */
    private queryValidator = new QueryValidator({
        app: this.app,
        getDataviewApi: () => this.dataviewApi,
        getFoldersToScan: () => this.settings.foldersToScan,
        isNoteExcluded: (file) => this.isNoteExcludedFromProcessing(file),
        isWritingBlocked: () => this.isDisabledOnDevice(),
        beforeWrite: (file) => this.markAsPluginWrite(file.path),
        afterFix: (files) => this.refreshAfterQueryRewrite(files)
    })

    /**
     * Public API, for scripts and AI agents:
     * `app.plugins.plugins['dataview-serializer'].api`. See `docs/api.md`.
     */
    readonly api: DataviewSerializerApi = {
        validateQueries: (options) =>
            this.queryValidator.validate({
                ...(options?.runQueries !== undefined ? { runQueries: options.runQueries } : {}),
                ...(options?.paths !== undefined ? { paths: options.paths } : {})
            }),
        fixSelfReferences: (path, query) => this.queryValidator.fixSelfReferences(path, query),
        refreshNotes: (paths, options) => this.refreshNotes(paths, options)
    }

    /**
     * Optional timer re-serializing every file in scope every N minutes.
     * Configured from device-local storage; silent apart from error notices.
     */
    private periodicSerializer = new PeriodicSerializer({
        registerInterval: (id) => this.registerInterval(id),
        isDisabledOnDevice: () => this.isDisabledOnDevice(),
        run: async () => {
            const summary = await this.serializeAllFiles(false)
            this.showBatchErrorNotices(summary.errors)
            this.reportSkippedQueries(summary.skipped, false)
        }
    })

    /**
     * Debounce file updates
     */
    scheduleUpdate = debounce(
        this.processRecentlyUpdatedFiles.bind(this),
        MINIMUM_MS_BETWEEN_EVENTS,
        true
    )

    /**
     * Debounce forced updates for configured folders.
     * Uses a longer delay to avoid overwhelming the system with updates.
     */
    scheduleForcedUpdate = debounce(
        this.processForceUpdateFiles.bind(this),
        MINIMUM_MS_BETWEEN_EVENTS * 20,
        true
    )

    /**
     * Create a Notice for a query error
     */
    private createQueryErrorNotice(
        error: { message: string; query: string },
        filePath: string
    ): void {
        const fileName = filePath.split('/').pop() || filePath
        const truncatedQuery =
            error.query.length > 50 ? error.query.substring(0, 50) + '...' : error.query
        const message = `Dataview Serializer: Query error in ${fileName}:\n"${truncatedQuery}"\n${error.message}`
        new Notice(message, NOTICE_TIMEOUT * 2)
    }

    /**
     * Show error notices for a batch run, if enabled: up to
     * MAX_ERROR_NOTIFICATIONS individual errors, then a summary of the rest.
     */
    private showBatchErrorNotices(errors: BatchError[]): void {
        if (!this.settings.showErrorNotifications || errors.length === 0) {
            return
        }

        for (const { filePath, error } of errors.slice(0, MAX_ERROR_NOTIFICATIONS)) {
            this.createQueryErrorNotice(error, filePath)
        }

        if (errors.length > MAX_ERROR_NOTIFICATIONS) {
            new Notice(
                `${errors.length - MAX_ERROR_NOTIFICATIONS} more query error(s) occurred. Check console for details.`,
                NOTICE_TIMEOUT
            )
        }
    }

    /**
     * Queue a note that waited for Dataview again. Its cooldown is cleared: a
     * run that skipped a query reading `this` may have started one, and this
     * retry must not be throttled away. No loop: a note waits only while
     * Dataview has no current page for it.
     */
    private requeueAfterIndex(file: TFile): void {
        if (this.app.vault.getAbstractFileByPath(file.path) !== file) {
            // Deleted or moved: nothing to queue, and no timer kept for it
            this.indexWaitList.forget(file.path)
            return
        }
        this.nextPossibleUpdates.delete(file.path)
        this.recentlyUpdatedFiles.add(file)
        this.scheduleUpdate()
    }

    /**
     * Dataview indexed a note (`dataview:metadata-change`): when the note
     * waits for it, queue it again. A deleted note is forgotten.
     */
    onDataviewMetadataChange(type: unknown, file: unknown): void {
        if (!(file instanceof TFile) || !this.indexWaitList.has(file.path)) {
            return
        }
        if (type === 'delete') {
            this.indexWaitList.forget(file.path)
            return
        }
        const dataviewApi = this.dataviewApi
        // Only once Dataview really has a page: otherwise the run would skip
        // the same queries and wait again
        if (dataviewApi && !isNoteIndexed(dataviewApi, file.path)) {
            return
        }
        const waiting = this.indexWaitList.take(file.path)
        if (waiting) {
            this.requeueAfterIndex(waiting)
        }
    }

    /** Dataview finished its first index (`dataview:index-ready`): queue every waiting note */
    onDataviewIndexReady(): void {
        for (const file of this.indexWaitList.takeAll()) {
            this.requeueAfterIndex(file)
        }
    }

    /** Queue the notes Dataview never reported within `INDEX_WAIT_FALLBACK_MS` */
    retryExpiredIndexWaits(): void {
        this.indexWaitTimer = null
        for (const file of this.indexWaitList.expired()) {
            this.requeueAfterIndex(file)
        }
        this.scheduleIndexWaitFallback()
    }

    /** Arm the fallback timer for the next note whose wait ends, if none is armed */
    private scheduleIndexWaitFallback(): void {
        // Automatic updates are off (setting, device disable, unload)
        if (this.indexWaitTimer !== null || this.modifyEventRef === null) {
            return
        }
        const deadline = this.indexWaitList.nextDeadline()
        if (deadline === null) {
            return
        }
        this.indexWaitTimer = window.setTimeout(
            () => this.retryExpiredIndexWaits(),
            Math.max(deadline - Date.now(), 0) + MINIMUM_MS_BETWEEN_EVENTS
        )
    }

    /** Stop the fallback timer (automatic updates turned off, plugin unloaded) */
    private clearIndexWaitFallback(): void {
        if (this.indexWaitTimer !== null) {
            window.clearTimeout(this.indexWaitTimer)
            this.indexWaitTimer = null
        }
    }

    /**
     * Report the queries a run skipped because of unresolved FROM references,
     * in a single notice. Automatic runs respect "Show error notifications" and
     * report a given skip once per cooldown; manual runs always report.
     */
    private reportSkippedQueries(skipped: SkippedQuery[], isManualTrigger: boolean): void {
        if (skipped.length === 0) {
            return
        }
        if (!isManualTrigger && !this.settings.showErrorNotifications) {
            return
        }

        const toReport = this.unresolvedReferenceNoticeThrottle.select(skipped, isManualTrigger)
        if (toReport.length === 0) {
            return
        }

        new Notice(buildUnresolvedReferencesNotice(toReport), NOTICE_TIMEOUT * 2)
    }

    /**
     * The positive FROM sources of a DQL query that do not exist in the vault,
     * as written in the query. Empty when the check is disabled.
     */
    private findUnresolvedReferences(query: string, originFilePath: string): string[] {
        if (!this.settings.skipQueriesWithUnresolvedReferences) {
            return []
        }

        const { metadataCache, vault } = this.app
        return findUnresolvedFromSources(query, {
            linkExists: (linkpath) =>
                metadataCache.getFirstLinkpathDest(linkpath, originFilePath) !== null,
            pathExists: (path) => {
                const normalized = normalizePath(path)
                return (
                    vault.getAbstractFileByPath(normalized) !== null ||
                    vault.getAbstractFileByPath(`${normalized}.md`) !== null
                )
            }
        })
    }

    /**
     * When the query references missing notes or folders, record it as
     * skipped and log why. The caller must then leave the query untouched.
     *
     * @returns true when the query must be skipped
     */
    private skipIfUnresolved(query: string, result: FileProcessingResult): boolean {
        const unresolved = this.findUnresolvedReferences(query, result.filePath)
        if (unresolved.length === 0) {
            return false
        }

        result.skipped.push({ filePath: result.filePath, query, unresolved })
        log(
            `Skipped a query in [${result.filePath}]: unresolved references ${unresolved.join(', ')}. The previous result was kept. Query: "${query}"`,
            'warn'
        )
        return true
    }

    /**
     * When the query reads its note through `this` and Dataview has no page
     * for the note yet, leave the query untouched: `this` would be an empty
     * page, and a filter such as `contains(cast, this.file.name)` would match
     * every note. The note is flagged so automatic updates retry it later.
     * Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/103
     *
     * @returns true when the query must be skipped
     */
    private skipIfNotIndexed(
        query: string,
        result: FileProcessingResult,
        run: RunContext
    ): boolean {
        const dataviewApi = this.dataviewApi
        if (!dataviewApi || !referencesThis(query) || isNoteIndexed(dataviewApi, result.filePath)) {
            return false
        }

        result.awaitingIndex = true
        if (run.refreshMode) {
            run.otherSkipped.push({ query, reason: NOT_INDEXED_SKIP_REASON })
        }
        log(
            `Skipped a query in [${result.filePath}]: it reads \`this\` and Dataview has not indexed the note yet. The previous result was kept. Query: "${query}"`,
            'debug'
        )
        return true
    }

    /**
     * Serialize the queries of every Markdown file in the "Folders to scan"
     * scope (the whole vault when that list is empty).
     *
     * Each file still goes through processFile, so ignored folders, the
     * per-note ignore flag, the per-device disable and the per-file cooldown
     * all apply, and a file is written only when its serialized output changed.
     *
     * @param isManualTrigger true for the command (Manual queries run, Once
     *                        queries re-run), false for automatic callers
     * @param onProgress optional progress callback, invoked synchronously with
     *                   0/total before any work, then after each batch
     */
    async serializeAllFiles(
        isManualTrigger: boolean,
        onProgress?: (processed: number, total: number) => void
    ): Promise<FullScanSummary> {
        const filesToScan = this.app.vault
            .getMarkdownFiles()
            .filter((file) => isInScanScope(file.path, this.settings.foldersToScan))
        onProgress?.(0, filesToScan.length)

        const results = await processInBatches(
            filesToScan,
            (file) => this.processFile(file, false, undefined, isManualTrigger),
            5, // Process 5 files concurrently
            onProgress
        )

        const summary: FullScanSummary = {
            scannedCount: filesToScan.length,
            updatedCount: 0,
            errors: [],
            skipped: []
        }
        for (const result of results) {
            if (result.updated) {
                summary.updatedCount++
            }
            summary.skipped.push(...result.skipped)
            for (const error of result.errors) {
                summary.errors.push({ filePath: result.filePath, error })
            }
        }

        log(
            `Finished scanning ${summary.scannedCount} file(s): ${summary.updatedCount} updated, ${summary.errors.length} error(s), ${summary.skipped.length} query(ies) skipped for unresolved references`,
            'info'
        )

        return summary
    }

    /**
     * Process all the identified recently updated files
     */
    async processRecentlyUpdatedFiles(): Promise<void> {
        const allErrors: Array<{ filePath: string; error: { message: string; query: string } }> = []
        const updatedFiles = [...this.recentlyUpdatedFiles]
        this.recentlyUpdatedFiles.clear()

        // Notes Dataview has not indexed at their saved version wait until it
        // reports them: their queries would read an outdated or empty `this` (#103)
        const dataviewApi = this.dataviewApi
        const checkable = updatedFiles.filter(
            (file): file is TFile =>
                file instanceof TFile &&
                file.extension === MARKDOWN_FILE_EXTENSION &&
                this.app.vault.getAbstractFileByPath(file.path) === file &&
                !this.isNoteExcludedFromProcessing(file)
        )
        const stalePaths = new Set(dataviewApi ? findStaleIndexedPaths(dataviewApi, checkable) : [])
        const filesToProcess = updatedFiles.filter(
            (file) =>
                !(
                    file instanceof TFile &&
                    stalePaths.has(file.path) &&
                    this.indexWaitList.shouldWait(file)
                )
        )

        const results = await processInBatches(
            filesToProcess,
            (file) => this.processFile(file),
            5 // Process 5 files concurrently
        )

        // A run that skipped a query reading `this` waits for Dataview's events;
        // any other run takes the note off the wait list
        filesToProcess.forEach((file, i) => {
            if (file instanceof TFile) {
                const awaitingIndex = results[i]?.awaitingIndex === true
                // Dataview still has no page for the note: it may have missed
                // it, ask it to index the note (its event then queues it again)
                if (awaitingIndex && dataviewApi) {
                    requestIndexReload(dataviewApi, file)
                }
                this.indexWaitList.afterRun(file, awaitingIndex)
            }
        })
        this.scheduleIndexWaitFallback()

        const skipped: SkippedQuery[] = []
        for (const result of results) {
            skipped.push(...result.skipped)
            for (const error of result.errors) {
                allErrors.push({ filePath: result.filePath, error })
            }
        }
        this.reportSkippedQueries(skipped, false)

        // Show error notifications if enabled for automatic updates
        if (this.settings.showErrorNotifications && allErrors.length > 0) {
            const errorsToShow = allErrors.slice(0, MAX_ERROR_NOTIFICATIONS)
            for (const { filePath, error } of errorsToShow) {
                this.createQueryErrorNotice(error, filePath)
            }

            if (allErrors.length > MAX_ERROR_NOTIFICATIONS) {
                new Notice(
                    `${allErrors.length - MAX_ERROR_NOTIFICATIONS} more query error(s) occurred. Check console for details.`,
                    NOTICE_TIMEOUT
                )
            }
        }
    }

    /**
     * Whether a change to this path runs the forced update: always when no
     * trigger is configured, otherwise when the path is a trigger note or sits
     * under a trigger folder. Triggers take the same date placeholders as
     * `foldersToForceUpdate`.
     */
    isForceUpdateTrigger(path: string): boolean {
        const triggers = this.settings.forceUpdateTriggers
            .map((trigger) => resolvePathPlaceholders(trigger))
            .filter((trigger) => trigger.length > 0)

        if (triggers.length === 0) {
            return true
        }

        return triggers.some(
            (trigger) =>
                path === trigger || path.startsWith(trigger.endsWith('/') ? trigger : `${trigger}/`)
        )
    }

    /**
     * Process updates for folders which are marked as forced updates.
     * These files are updated after a change to any file, or only to a force
     * update trigger when triggers are set (see `isForceUpdateTrigger`),
     * useful for scenarios where there's an index file that holds queries
     * that could be impacted by file updates elsewhere.
     *
     * Configured folders may contain date placeholders (e.g. `Daily/{{year}}/{{month}}`).
     * These are resolved on every run, against the current date, so that the set of
     * force-updated folders follows the calendar without any manual maintenance.
     */
    async processForceUpdateFiles(): Promise<void> {
        // Skip if no folders are configured for forced updates
        if (
            !this.settings.foldersToForceUpdate ||
            this.settings.foldersToForceUpdate.length === 0
        ) {
            return
        }

        const resolvedFolders = this.settings.foldersToForceUpdate
            .map((folder) => resolvePathPlaceholders(folder))
            .filter((folder) => folder.length > 0)

        if (resolvedFolders.length === 0) {
            return
        }

        const filesToUpdate = this.app.vault.getMarkdownFiles().filter((file) => {
            return resolvedFolders.some((folder) => file.path.startsWith(folder))
        })

        const allErrors: Array<{ filePath: string; error: { message: string; query: string } }> = []

        const results = await processInBatches(
            filesToUpdate,
            (file) => this.processFile(file),
            5 // Process 5 files concurrently
        )

        const skipped: SkippedQuery[] = []
        for (const result of results) {
            skipped.push(...result.skipped)
            for (const error of result.errors) {
                allErrors.push({ filePath: result.filePath, error })
            }
        }
        this.reportSkippedQueries(skipped, false)

        // Show error notifications if enabled for automatic updates
        if (this.settings.showErrorNotifications && allErrors.length > 0) {
            const errorsToShow = allErrors.slice(0, MAX_ERROR_NOTIFICATIONS)
            for (const { filePath, error } of errorsToShow) {
                this.createQueryErrorNotice(error, filePath)
            }

            if (allErrors.length > MAX_ERROR_NOTIFICATIONS) {
                new Notice(
                    `${allErrors.length - MAX_ERROR_NOTIFICATIONS} more query error(s) occurred. Check console for details.`,
                    NOTICE_TIMEOUT
                )
            }
        }
    }

    /**
     * Executed as soon as the plugin loads
     */
    override onload(): void {
        // Must run before anything can call saveData (fresh-install detection)
        registerWhatsNewView(this)
        log('Initializing', 'debug')
        this.app.workspace.onLayoutReady(() => {
            void this.moveRenamedCommandReferences()
        })

        // Wait for layout to be ready before checking for Dataview
        // This ensures Dataview has had a chance to initialize first
        this.app.workspace.onLayoutReady(() => this.initializePlugin())
    }

    /**
     * Initialize the plugin after the workspace layout is ready.
     * This ensures that dependent plugins like Dataview have finished loading.
     */
    private async initializePlugin() {
        if (!this.dataviewApi) {
            const errMessage =
                'The Dataview plugin is not installed or enabled. Please make sure it is installed and enabled, then restart Obsidian'
            log(errMessage, 'error')
            new Notice(errMessage, NOTICE_TIMEOUT)

            // DO NOTHING unless Dataview is installed and enabled
            return
        }

        await this.loadSettings()

        // Only set up automatic event handlers if the user hasn't disabled them,
        // and the plugin isn't disabled on this device.
        if (!this.settings.disableAutomaticUpdates && !this.isDisabledOnDevice()) {
            this.setupEventHandlers()
        }

        // Independent of "Disable automatic updates": keeping query text in
        // sync with renames is its own setting.
        this.applyRenameQueryUpdater()

        // Independent of "Disable automatic updates": the timer is its own opt-in.
        // Armed here, once the Dataview API is known to be available.
        this.periodicSerializer.configure(this.getPeriodicSerializationConfig())

        // Add a settings screen for the plugin
        this.addSettingTab(new SettingsTab(this.app, this))

        // Add commands
        this.addCommand({
            id: 'serialize-all-dataview-queries',
            name: 'Scan and serialize all Dataview queries',
            callback: async () => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                log('Scanning and serializing all Dataview queries', 'debug')

                // Persistent notice (timeout 0) reporting progress across the whole vault.
                // Large vaults can take a while; without this the command looks like it
                // does nothing until it is done.
                // Empty until serializeAllFiles reports 0/total, synchronously, before any work
                const progressNotice = new Notice('', 0)

                let summary: FullScanSummary
                try {
                    summary = await this.serializeAllFiles(true, (processed, total) => {
                        progressNotice.setMessage(
                            `Dataview Serializer: scanning ${processed}/${total} files...`
                        )
                    })
                } finally {
                    progressNotice.hide()
                }

                new Notice(
                    `Dataview Serializer: scanned ${summary.scannedCount} file(s), updated ${summary.updatedCount}${
                        summary.errors.length > 0 ? `, ${summary.errors.length} error(s)` : ''
                    }${
                        summary.skipped.length > 0
                            ? `, ${summary.skipped.length} skipped (unresolved references)`
                            : ''
                    }`,
                    NOTICE_TIMEOUT
                )

                this.showBatchErrorNotices(summary.errors)
                this.reportSkippedQueries(summary.skipped, true)
            }
        })

        this.addCommand({
            id: 'serialize-current-file-dataview-queries',
            name: 'Scan and serialize Dataview queries in current file',
            callback: async () => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                const activeFile = this.app.workspace.getActiveFile()

                if (!activeFile) {
                    new Notice('No active file')
                    return
                }

                if (activeFile.extension !== MARKDOWN_FILE_EXTENSION) {
                    new Notice('The active file is not a Markdown file')
                    return
                }

                if (this.isFileIgnoredByFrontmatter(activeFile)) {
                    new Notice(
                        `Skipped: "${activeFile.name}" is opted out of serialization via the "${IGNORE_FRONTMATTER_KEY}" frontmatter property.`,
                        NOTICE_TIMEOUT
                    )
                    return
                }

                log(`Scanning and serializing Dataview queries in: ${activeFile.path}`, 'debug')
                const result = await this.processFile(activeFile, true, undefined, true)
                this.reportSkippedQueries(result.skipped, true)
                if (result.awaitingIndex) {
                    new Notice(
                        `Dataview has not indexed "${activeFile.name}" yet: the queries that use \`this\` kept their previous output. Try again in a moment.`,
                        NOTICE_TIMEOUT
                    )
                }

                // Show error notifications if enabled
                if (this.settings.showErrorNotifications && result.errors.length > 0) {
                    for (const error of result.errors) {
                        this.createQueryErrorNotice(error, result.filePath)
                    }
                } else if (result.skipped.length === 0) {
                    new Notice(`Dataview queries serialized in: ${activeFile.name}`)
                }
            }
        })

        this.addCommand({
            id: 'validate-all-queries',
            name: 'Validate all queries',
            callback: () => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                new QueryValidationModal(
                    this.app,
                    this.queryValidator,
                    () => !this.isDisabledOnDevice()
                ).open()
            }
        })

        // Add command to insert dataview serializer block
        this.addCommand({
            // Renamed from 'insert-dataview-serializer-block' (it repeated the
            // plugin id); onload moves hotkeys, toolbar and pinned entries from the old id.
            id: INSERT_QUERY_BLOCK_COMMAND_ID,
            name: 'Insert query block',
            editorCallback: (editor) => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                const cursor = editor.getCursor()
                const line = editor.getLine(cursor.line)
                const indentation = line.match(/^(\s*)/)?.[1] || ''

                // Insert the dataview serializer block template
                const template = `${indentation}${QUERY_FLAG_OPEN}LIST FROM #foo ${QUERY_FLAG_CLOSE}`

                editor.replaceRange(template, cursor)

                // Position cursor after "LIST" so user can replace it with their query
                const listStartPos = template.indexOf('LIST FROM #foo')
                const newCursor = {
                    line: cursor.line,
                    ch: cursor.ch + listStartPos
                }
                const newCursorEnd = {
                    line: cursor.line,
                    ch: cursor.ch + listStartPos + 14 // Length of "LIST FROM #foo"
                }

                editor.setSelection(newCursor, newCursorEnd)

                new Notice(
                    'Dataview serializer block inserted. Replace "LIST FROM #foo" with your query.'
                )
            }
        })

        // Add command to convert Dataview query at cursor to serialized format
        this.addCommand({
            id: 'convert-dataview-query-at-cursor',
            name: 'Convert Dataview query at cursor to serialized format',
            editorCallback: (editor) => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                const activeFile = this.app.workspace.getActiveFile()

                if (!activeFile) {
                    new Notice('No active file')
                    return
                }

                if (activeFile.extension !== MARKDOWN_FILE_EXTENSION) {
                    new Notice('The active file is not a Markdown file')
                    return
                }

                const text = editor.getValue()

                // Check if there's a selection
                const selection = editor.getSelection()
                if (selection && selection.length > 0) {
                    // Convert queries in the selection
                    const result = convertSelectedQuery(selection)

                    if (!result.converted) {
                        if (result.skipped.length > 0) {
                            new Notice(
                                `No supported Dataview queries found in selection. Skipped unsupported queries: ${result.skipped.join(', ')}`
                            )
                        } else {
                            new Notice('No Dataview queries found in selection')
                        }
                        return
                    }

                    editor.replaceSelection(result.newText)

                    if (result.skipped.length > 0) {
                        new Notice(
                            `Converted ${result.count} query(ies). Skipped unsupported: ${result.skipped.join(', ')}`
                        )
                    } else {
                        new Notice(
                            `Converted ${result.count} Dataview query(ies) to serialized format`
                        )
                    }
                } else {
                    // Convert query at cursor position
                    const cursor = editor.getCursor()

                    // Calculate cursor offset
                    let cursorOffset = 0
                    for (let i = 0; i < cursor.line; i++) {
                        cursorOffset += editor.getLine(i).length + 1 // +1 for newline
                    }
                    cursorOffset += cursor.ch

                    const result = convertQueryAtCursor(text, cursorOffset)

                    if (!result.converted) {
                        if (result.skipped.length > 0) {
                            new Notice(
                                `No supported Dataview query at cursor. Skipped unsupported query: ${result.skipped[0]}`
                            )
                        } else {
                            new Notice(
                                'No Dataview query found at cursor. Place cursor inside a ```dataview block or inline query.'
                            )
                        }
                        return
                    }

                    editor.setValue(result.newText)
                    new Notice('Converted Dataview query to serialized format')
                }
            }
        })

        // Add command to convert all Dataview queries in current file to serialized format
        this.addCommand({
            id: 'convert-all-dataview-queries-in-file',
            name: 'Convert all Dataview queries in current file to serialized format',
            editorCallback: (editor) => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                const activeFile = this.app.workspace.getActiveFile()

                if (!activeFile) {
                    new Notice('No active file')
                    return
                }

                if (activeFile.extension !== MARKDOWN_FILE_EXTENSION) {
                    new Notice('The active file is not a Markdown file')
                    return
                }

                const text = editor.getValue()
                const result = convertAllQueries(text)

                if (!result.converted) {
                    if (result.skipped.length > 0) {
                        new Notice(
                            `No supported Dataview queries found. Skipped unsupported queries: ${result.skipped.join(', ')}`
                        )
                    } else {
                        new Notice('No Dataview queries found in the current file')
                    }
                    return
                }

                editor.setValue(result.newText)

                if (result.skipped.length > 0) {
                    new Notice(
                        `Converted ${result.count} query(ies). Skipped unsupported: ${result.skipped.join(', ')}`
                    )
                } else {
                    new Notice(`Converted ${result.count} Dataview query(ies) to serialized format`)
                }
            }
        })

        // Add command to remove all Dataview serializer queries from the current file
        this.addCommand({
            id: 'remove-all-queries-in-current-file',
            name: 'Remove all queries from current file',
            editorCallback: (editor) => {
                if (this.blockedByDeviceDisable()) {
                    return
                }
                const activeFile = this.app.workspace.getActiveFile()

                if (!activeFile) {
                    new Notice('No active file')
                    return
                }

                if (activeFile.extension !== MARKDOWN_FILE_EXTENSION) {
                    new Notice('The active file is not a Markdown file')
                    return
                }

                const text = editor.getValue()
                const result = removeAllQueries(text)

                if (result.removedCount === 0) {
                    new Notice('No Dataview serializer queries found in the current file')
                    return
                }

                editor.setValue(result.newText)
                new Notice(
                    `Removed ${result.removedCount} Dataview serializer query(ies) from: ${activeFile.name}`
                )
            }
        })

        this.registerEditorExtension(
            refreshButtonExtension(
                this.app,
                () => this.settings,
                this.processFile.bind(this),
                this.isFileIgnoredByFrontmatter.bind(this),
                () => this.isDisabledOnDevice()
            )
        )

        this.applyQueryTextVisibility()
        // Popout windows get their own body, so they need the class too
        this.registerEvent(
            this.app.workspace.on('window-open', (win) => {
                applyQueryTextVisibility([win.doc.body], this.settings.hideQueryText)
            })
        )
    }

    override onunload() {
        applyQueryTextVisibility(this.getWindowBodies(), false)
        this.renameQueryUpdater.stop()
        // A pending fallback must not run on an unloaded instance (#103)
        this.clearIndexWaitFallback()
        this.indexWaitList.takeAll()
    }

    /**
     * Start or stop rewriting query references on rename, following the
     * setting and the device-local disable. Idempotent.
     */
    applyRenameQueryUpdater(): void {
        if (this.settings.updateQueriesOnRename && !this.isDisabledOnDevice()) {
            this.renameQueryUpdater.start()
        } else {
            this.renameQueryUpdater.stop()
        }
    }

    /**
     * Keep the plugin's own modify handler from reacting to a write the
     * plugin is about to make (avoids update loops). Cleared by that modify
     * event, or after a short delay if it never comes.
     */
    private markAsPluginWrite(path: string): void {
        this.filesToIgnoreFileEvents.add(path)
        window.setTimeout(() => {
            this.filesToIgnoreFileEvents.delete(path)
        }, 2000)
    }

    /**
     * Whether the plugin never touches this note: Excalidraw, per-note ignore
     * flag, or an ignored folder. Metadata only, no content read.
     */
    private isNoteExcludedFromProcessing(file: TFile): boolean {
        return (
            isExcalidrawFile(file) ||
            this.isFileIgnoredByFrontmatter(file) ||
            this.settings.ignoredFolders.some((folder) => file.path.startsWith(folder))
        )
    }

    /**
     * Re-serialize the notes whose query text the plugin just rewrote (rename
     * follow-up, self-reference fix), like an automatic update would (skipped
     * when automatic updates are disabled). Forced, so the cooldown of a note
     * serialized moments ago does not leave its rewritten queries stale.
     */
    private async refreshAfterQueryRewrite(files: TFile[]): Promise<void> {
        if (this.settings.disableAutomaticUpdates || this.isDisabledOnDevice()) {
            return
        }

        const results = await processInBatches(files, (file) => this.processFile(file, true), 5)
        const errors: BatchError[] = []
        const skipped: SkippedQuery[] = []
        for (const result of results) {
            skipped.push(...result.skipped)
            for (const error of result.errors) {
                errors.push({ filePath: result.filePath, error })
            }
        }
        this.showBatchErrorNotices(errors)
        this.reportSkippedQueries(skipped, false)
    }

    /**
     * Applies the "Hide query text" setting to every open window.
     */
    applyQueryTextVisibility(): void {
        applyQueryTextVisibility(this.getWindowBodies(), this.settings.hideQueryText)
    }

    /**
     * The body of every open window: the main one and each popout.
     */
    private getWindowBodies(): Set<HTMLElement> {
        const bodies = new Set<HTMLElement>([activeDocument.body])
        this.app.workspace.iterateAllLeaves((leaf) => {
            bodies.add(leaf.view.containerEl.doc.body)
        })
        return bodies
    }

    /**
     * Load the plugin settings
     */
    async loadSettings() {
        log('Loading settings', 'debug')
        let loadedSettings = (await this.loadData()) as PluginSettings

        if (!loadedSettings) {
            log('Using default settings', 'debug')
            loadedSettings = produce(createDefaultSettings(), () => {})
        }

        let needToSaveSettings = false

        this.settings = produce(this.settings, (draft: Draft<PluginSettings>) => {
            if (
                loadedSettings.foldersToScan !== undefined &&
                loadedSettings.foldersToScan !== null &&
                Array.isArray(loadedSettings.foldersToScan)
            ) {
                draft.foldersToScan = loadedSettings.foldersToScan
            } else {
                log('The loaded settings miss the [foldersToScan] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.ignoredFolders !== undefined &&
                loadedSettings.ignoredFolders !== null &&
                Array.isArray(loadedSettings.ignoredFolders)
            ) {
                draft.ignoredFolders = loadedSettings.ignoredFolders
            } else {
                log('The loaded settings miss the [ignoredFolders] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.disableAutomaticUpdates !== undefined &&
                loadedSettings.disableAutomaticUpdates !== null &&
                typeof loadedSettings.disableAutomaticUpdates === 'boolean'
            ) {
                draft.disableAutomaticUpdates = loadedSettings.disableAutomaticUpdates
            } else {
                log('The loaded settings miss the [disableAutomaticUpdates] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.showRefreshButton !== undefined &&
                loadedSettings.showRefreshButton !== null &&
                typeof loadedSettings.showRefreshButton === 'boolean'
            ) {
                draft.showRefreshButton = loadedSettings.showRefreshButton
            } else {
                log('The loaded settings miss the [showRefreshButton] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.hideQueryText !== undefined &&
                loadedSettings.hideQueryText !== null &&
                typeof loadedSettings.hideQueryText === 'boolean'
            ) {
                draft.hideQueryText = loadedSettings.hideQueryText
            } else {
                log('The loaded settings miss the [hideQueryText] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.foldersToForceUpdate !== undefined &&
                loadedSettings.foldersToForceUpdate !== null &&
                Array.isArray(loadedSettings.foldersToForceUpdate)
            ) {
                draft.foldersToForceUpdate = loadedSettings.foldersToForceUpdate
            } else {
                log('The loaded settings miss the [foldersToForceUpdate] property', 'debug')
                needToSaveSettings = true
            }

            if (Array.isArray(loadedSettings.forceUpdateTriggers)) {
                draft.forceUpdateTriggers = loadedSettings.forceUpdateTriggers
            } else {
                log('The loaded settings miss the [forceUpdateTriggers] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.showErrorNotifications !== undefined &&
                loadedSettings.showErrorNotifications !== null &&
                typeof loadedSettings.showErrorNotifications === 'boolean'
            ) {
                draft.showErrorNotifications = loadedSettings.showErrorNotifications
            } else {
                log('The loaded settings miss the [showErrorNotifications] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.debugLogging !== undefined &&
                loadedSettings.debugLogging !== null &&
                typeof loadedSettings.debugLogging === 'boolean'
            ) {
                draft.debugLogging = loadedSettings.debugLogging
            } else {
                log('The loaded settings miss the [debugLogging] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.addTrailingNewline !== undefined &&
                loadedSettings.addTrailingNewline !== null &&
                typeof loadedSettings.addTrailingNewline === 'boolean'
            ) {
                draft.addTrailingNewline = loadedSettings.addTrailingNewline
            } else {
                log('The loaded settings miss the [addTrailingNewline] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.linkFormat !== undefined &&
                loadedSettings.linkFormat !== null &&
                (loadedSettings.linkFormat === 'obsidian' ||
                    loadedSettings.linkFormat === 'shortest' ||
                    loadedSettings.linkFormat === 'absolute')
            ) {
                draft.linkFormat = loadedSettings.linkFormat
            } else {
                log('The loaded settings miss the [linkFormat] property', 'debug')
                needToSaveSettings = true
            }

            if (
                loadedSettings.enableDataviewJS !== undefined &&
                loadedSettings.enableDataviewJS !== null &&
                typeof loadedSettings.enableDataviewJS === 'boolean'
            ) {
                draft.enableDataviewJS = loadedSettings.enableDataviewJS
            } else {
                log('The loaded settings miss the [enableDataviewJS] property', 'debug')
                needToSaveSettings = true
            }

            if (typeof loadedSettings.updateQueriesOnRename === 'boolean') {
                draft.updateQueriesOnRename = loadedSettings.updateQueriesOnRename
            } else {
                log('The loaded settings miss the [updateQueriesOnRename] property', 'debug')
                needToSaveSettings = true
            }

            if (typeof loadedSettings.skipQueriesWithUnresolvedReferences === 'boolean') {
                draft.skipQueriesWithUnresolvedReferences =
                    loadedSettings.skipQueriesWithUnresolvedReferences
            } else {
                log(
                    'The loaded settings miss the [skipQueriesWithUnresolvedReferences] property',
                    'debug'
                )
                needToSaveSettings = true
            }
        })

        // Initialize debug mode from settings
        setDebugMode(this.settings.debugLogging)

        log(`Settings loaded`, 'debug', loadedSettings)

        if (needToSaveSettings) {
            await this.saveSettings()
        }
    }

    /** Serializes settings writes; see {@link updateSettings}. */
    private settingsWriteChain: Promise<void> = Promise.resolve()

    /**
     * Apply a mutation to the settings and persist the result. The single write
     * path for anything that edits a setting at runtime — the settings pane
     * routes every control edit through here.
     *
     * Persist-then-commit: memory is swapped only after `saveData()` succeeds,
     * so a rejected write leaves `this.settings` matching what is on disk and
     * the control rolls back to the stored truth rather than to a value that
     * was never saved.
     *
     * Serialized: writes queue, and each mutation derives from the previous
     * COMMITTED state. Without the chain, two overlapping calls both `produce`
     * from the same base across the save await and the second commit silently
     * drops the first edit — easy to hit here, where adding a folder and
     * toggling a switch are one click apart.
     */
    updateSettings(mutator: (draft: Draft<PluginSettings>) => void): Promise<void> {
        const run = async (): Promise<void> => {
            const next = produce(this.settings, mutator)
            await this.saveData(next)
            this.settings = next
        }
        const p = this.settingsWriteChain.then(run, run)
        this.settingsWriteChain = p.catch(() => {})
        return p
    }

    /**
     * Bulk write of the current in-memory settings.
     *
     * Load-time migrations only. Runtime edits go through
     * {@link updateSettings}, which is the serialized, persist-then-commit
     * path; this one bypasses both.
     */
    async saveSettings() {
        log('Saving settings', 'debug')
        await this.saveData(this.settings)
        log('Settings saved', 'debug', this.settings)
    }

    /**
     * Whether the plugin has been disabled on the current device.
     *
     * This flag is stored in device-local storage (never synced), so it reflects
     * only the choice made on this device. When true the plugin is fully inert
     * here: no automatic processing, no file mutations, commands no-op, and the
     * per-query refresh buttons are hidden.
     */
    isDisabledOnDevice(): boolean {
        return isDisabledOnDevice(this.app)
    }

    /**
     * Guard used at the start of every command callback.
     *
     * When the plugin is disabled on this device, shows a notice and returns
     * true so the caller can bail out without doing any work.
     */
    private blockedByDeviceDisable(): boolean {
        if (this.isDisabledOnDevice()) {
            new Notice('Dataview serializer is disabled on this device', NOTICE_TIMEOUT)
            return true
        }
        return false
    }

    /**
     * Persist the per-device disable flag and apply it immediately.
     *
     * Disabling unregisters the file-event handlers; enabling re-registers them
     * unless the synced "Disable automatic updates" setting is on. No reload is
     * required: commands, `processFile`, and the refresh button all read the
     * flag live.
     */
    setDisabledOnDevice(disabled: boolean): void {
        setDisabledOnDevice(this.app, disabled)
        this.applyRenameQueryUpdater()

        if (disabled) {
            this.unregisterEventHandlers()
        } else if (!this.settings.disableAutomaticUpdates) {
            this.setupEventHandlers()
        }
    }

    /**
     * The periodic serialization config of this device (device-local, never synced).
     */
    getPeriodicSerializationConfig(): PeriodicSerializationConfig {
        return loadPeriodicSerializationConfig(this.app)
    }

    /**
     * Persist the periodic serialization config of this device and re-arm the
     * timer with it. No reload required. Throws on an invalid interval.
     */
    setPeriodicSerializationConfig(config: PeriodicSerializationConfig): void {
        savePeriodicSerializationConfig(this.app, config)
        this.periodicSerializer.configure(config)
    }

    /**
     * Moves what users attached to a renamed command (custom hotkeys, the
     * mobile toolbar, pinned palette commands) from its old full id to its new
     * one, once. Obsidian keys all three by the full command id, so without
     * this a rename silently drops them.
     */
    private async moveRenamedCommandReferences(): Promise<void> {
        const pluginId = this.manifest.id
        try {
            const moved = await migrateCommandReferences(
                this.app as unknown as AppLike,
                `${pluginId}:${LEGACY_INSERT_QUERY_BLOCK_COMMAND_ID}`,
                `${pluginId}:${INSERT_QUERY_BLOCK_COMMAND_ID}`
            )
            if (moved.hotkeys || moved.mobileToolbar || moved.pinned) {
                log('Moved references to the renamed insert query block command', 'info', moved)
            }
        } catch (error) {
            // Internal APIs; never let them break loading
            log('Could not move references to the insert query block command', 'warn', error)
        }
    }

    /**
     * Add the event handlers
     */
    setupEventHandlers() {
        // Only register if not already registered
        if (this.createEventRef || this.modifyEventRef || this.renameEventRef) {
            log('Event handlers already registered, skipping setup', 'debug')
            return
        }

        // Register events after layout is built to avoid initial wave of 'create' events
        this.app.workspace.onLayoutReady(() => {
            this.createEventRef = this.app.vault.on('create', (file) => {
                this.recentlyUpdatedFiles.add(file)
                this.scheduleUpdate()
                if (this.isForceUpdateTrigger(file.path)) {
                    log(`Forced update triggered by create: ${file.path}`, 'debug')
                    this.scheduleForcedUpdate()
                }
            })
            this.registerEvent(this.createEventRef)

            this.renameEventRef = this.app.vault.on('rename', (file, oldPath) => {
                // The note is queued under its new path below
                this.indexWaitList.forget(oldPath)
                this.recentlyUpdatedFiles.add(file)
                this.scheduleUpdate()
                // Moving a trigger away changes what the indexes read, too
                if (this.isForceUpdateTrigger(file.path) || this.isForceUpdateTrigger(oldPath)) {
                    log(`Forced update triggered by rename: ${file.path}`, 'debug')
                    this.scheduleForcedUpdate()
                }
            })
            this.registerEvent(this.renameEventRef)

            this.modifyEventRef = this.app.vault.on('modify', (file) => {
                if (file instanceof TFile && this.filesToIgnoreFileEvents.has(file.path)) {
                    log(
                        `Ignoring modify event for ${file.path} as it was triggered by the plugin itself`,
                        'debug'
                    )
                    this.filesToIgnoreFileEvents.delete(file.path)
                    return
                }

                this.recentlyUpdatedFiles.add(file)
                this.scheduleUpdate()
                if (this.isForceUpdateTrigger(file.path)) {
                    log(`Forced update triggered by modify: ${file.path}`, 'debug')
                    this.scheduleForcedUpdate()
                }
            })
            this.registerEvent(this.modifyEventRef)

            // Notes waiting for Dataview are queued again once it indexed them (#103)
            this.dataviewMetadataChangeEventRef = this.app.metadataCache.on(
                'dataview:metadata-change',
                (type, file) => this.onDataviewMetadataChange(type, file)
            )
            this.registerEvent(this.dataviewMetadataChangeEventRef)
            this.dataviewIndexReadyEventRef = this.app.metadataCache.on(
                'dataview:index-ready',
                () => this.onDataviewIndexReady()
            )
            this.registerEvent(this.dataviewIndexReadyEventRef)

            log('Event handlers registered for automatic updates', 'debug')
        })
    }

    /**
     * Remove the event handlers for automatic updates
     */
    unregisterEventHandlers() {
        if (this.createEventRef) {
            this.app.vault.offref(this.createEventRef)
            this.createEventRef = null
        }
        if (this.modifyEventRef) {
            this.app.vault.offref(this.modifyEventRef)
            this.modifyEventRef = null
        }
        if (this.renameEventRef) {
            this.app.vault.offref(this.renameEventRef)
            this.renameEventRef = null
        }
        if (this.dataviewMetadataChangeEventRef) {
            this.app.metadataCache.offref(this.dataviewMetadataChangeEventRef)
            this.dataviewMetadataChangeEventRef = null
        }
        if (this.dataviewIndexReadyEventRef) {
            this.app.metadataCache.offref(this.dataviewIndexReadyEventRef)
            this.dataviewIndexReadyEventRef = null
        }
        this.clearIndexWaitFallback()
        this.indexWaitList.takeAll()

        log('Event handlers unregistered for automatic updates', 'debug')
    }

    async processFile(
        _file: TAbstractFile,
        force = false,
        targetQuery?: string,
        isManualTrigger = false
    ): Promise<FileProcessingResult> {
        const run = await this.runFile(_file, { force, targetQuery, isManualTrigger })
        return run.result
    }

    /**
     * Refresh the serialized queries of the given notes now and report what
     * happened to each one. Backs `api.refreshNotes`; see `DataviewSerializerApi`.
     */
    refreshNotes(paths: string[], options?: RefreshOptions): Promise<RefreshReport> {
        // One resolver per call: it lists the vault at most once
        const resolveFile = createMarkdownFileResolver(this.app.vault)
        return runNoteRefresh(
            paths,
            {
                isDisabledOnDevice: () => this.isDisabledOnDevice(),
                isDataviewLoaded: () => this.dataviewApi !== undefined,
                isDataviewIndexReady: () => {
                    const dataviewApi = this.dataviewApi
                    return dataviewApi === undefined || isDataviewIndexReady(dataviewApi)
                },
                findStaleIndexedPaths: () => {
                    const dataviewApi = this.dataviewApi
                    return dataviewApi === undefined
                        ? []
                        : findStaleIndexedPaths(dataviewApi, this.app.vault.getMarkdownFiles())
                },
                reindex: (path) => {
                    const dataviewApi = this.dataviewApi
                    const file = this.app.vault.getFileByPath(path)
                    if (dataviewApi !== undefined && file !== null) {
                        requestIndexReload(dataviewApi, file)
                    }
                },
                sleep: (ms) => this.sleep(ms),
                now: () => this.now(),
                yieldToEventLoop: () => this.yieldToEventLoop(),
                resolveFile,
                refreshFile: async (file): Promise<FileRun> => {
                    const run = await this.runFile(file, {
                        force: true,
                        isManualTrigger: false,
                        refreshMode: true
                    })
                    return {
                        status: run.status,
                        written: run.written,
                        errors: run.result.errors,
                        skipped: [
                            ...run.result.skipped.map((skip) => ({
                                query: skip.query,
                                reason: unresolvedSkipReason(skip.unresolved)
                            })),
                            ...run.otherSkipped
                        ],
                        ...(run.exception !== undefined ? { exception: run.exception } : {})
                    }
                }
            },
            options
        )
    }

    /** The current time in ms (the refresh API paces its work with it) */
    private now(): number {
        return performance.now()
    }

    /** Let the event loop run: input and redraws go on (the refresh API pauses with it) */
    private yieldToEventLoop(): Promise<void> {
        return new Promise((resolve) => window.setTimeout(resolve, 0))
    }

    /** Wait (the refresh API polls the Dataview index with it) */
    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => window.setTimeout(resolve, ms))
    }

    /**
     * Runs in progress, per note. Keyed on the `TFile`, which Obsidian keeps
     * across a rename, so a rename during a run does not let a second run in.
     * Created on first use, so instances built without the constructor (tests)
     * get one too.
     */
    private fileRunLocks: WeakMap<TFile, Promise<void>> | undefined

    /**
     * Run `task` once the runs already started on the same note have finished,
     * so two runs (a file event and an API call, say) never serialize one
     * note at the same time. Runs of different notes do not wait for each other.
     */
    private async withFileRunLock<T>(file: TFile, task: () => Promise<T>): Promise<T> {
        const locks = (this.fileRunLocks ??= new WeakMap<TFile, Promise<void>>())
        const previous = locks.get(file) ?? Promise.resolve()
        let release = (): void => {}
        const current = new Promise<void>((resolve) => {
            release = resolve
        })
        const tail = previous.then(() => current)
        locks.set(file, tail)

        await previous
        try {
            return await task()
        } finally {
            release()
            if (locks.get(file) === tail) {
                locks.delete(file)
            }
        }
    }

    /**
     * Serialize the queries of one file. The single implementation behind
     * `processFile` and the refresh API; the options say how it behaves. Runs
     * on one note never overlap (see `withFileRunLock`).
     */
    private async runFile(
        _file: TAbstractFile,
        options: FileProcessingOptions
    ): Promise<FileRunDetails> {
        const emptyResult: FileProcessingResult = { filePath: '', errors: [], skipped: [] }

        // Fully inert when disabled on this device, regardless of how we got here
        // (file events, schedulers, or any programmatic caller).
        if (this.isDisabledOnDevice()) {
            return {
                result: emptyResult,
                status: 'disabled-on-device',
                written: false,
                otherSkipped: []
            }
        }

        if (!(_file instanceof TFile)) {
            return {
                result: emptyResult,
                status: 'not-processable',
                written: false,
                otherSkipped: []
            }
        }

        const file = _file
        return this.withFileRunLock(file, () => this.runLockedFile(file, options))
    }

    /** `runFile`, once no other run of the note is in progress */
    private async runLockedFile(
        file: TFile,
        options: FileProcessingOptions
    ): Promise<FileRunDetails> {
        const { force, targetQuery, isManualTrigger } = options
        const refreshMode = options.refreshMode ?? false
        const result: FileProcessingResult = { filePath: file.path, errors: [], skipped: [] }
        const run = createRunContext(refreshMode)
        const details = (
            status: FileRunStatus,
            extra: Partial<FileRunDetails> = {}
        ): FileRunDetails => ({
            result,
            status,
            written: false,
            otherSkipped: run.otherSkipped,
            ...extra
        })

        // One read per run, shared with the emptiness check. The refresh API
        // reads from disk: the cache can lag behind a note saved moments ago.
        let content: Promise<string> | undefined
        const readContent = (): Promise<string> =>
            (content ??= refreshMode ? this.app.vault.read(file) : this.app.vault.cachedRead(file))

        const ignoreReason = await this.getIgnoreReason(file, force, readContent)
        if (ignoreReason !== null) {
            return details(ignoreReason)
        }

        // Dataview disabled or mid-reload: nothing can answer the queries, and
        // reporting each one as failed would only flood the error notices
        if (!this.dataviewApi) {
            log(`Dataview is not loaded, skipping: ${file.path}`, 'debug')
            return details('dataview-not-loaded')
        }

        try {
            //log(`Processing file: ${file.path}`, 'debug');

            const text = await readContent()
            run.lineEnding = lineEndingOf(text)
            const { queries: foundQueries, duplicates } = findQueriesWithDuplicates(text)
            // Only the first copy of a query text is serialized: the refresh API
            // reports the others, which keep their previous output
            if (refreshMode) {
                for (const duplicate of duplicates) {
                    run.otherSkipped.push({
                        query: duplicate.query,
                        reason: DUPLICATE_QUERY_SKIP_REASON
                    })
                }
            }
            // Only a presence test is needed here; processInlineQueries parses the
            // (possibly rewritten) text itself, so parsing it twice served no purpose.
            const mayHaveInlineQueries = hasInlineQueryMarker(text)
            // With DataviewJS support off, the refresh API still looks for them,
            // to report the ones it leaves alone
            const dataviewJS =
                this.settings.enableDataviewJS || refreshMode
                    ? findDataviewJSQueriesWithDuplicates(text)
                    : { queries: [], duplicates: [] }
            const foundDataviewJSQueries: DataviewJSQueryWithContext[] = dataviewJS.queries
            // Same rule as block queries: only the first copy is serialized
            if (refreshMode) {
                for (const duplicate of dataviewJS.duplicates) {
                    run.otherSkipped.push({
                        query: dataviewJSQueryLabel(duplicate.jsCode),
                        reason: DUPLICATE_QUERY_SKIP_REASON
                    })
                }
            }

            if (
                foundQueries.length === 0 &&
                duplicates.length === 0 &&
                !mayHaveInlineQueries &&
                foundDataviewJSQueries.length === 0
            ) {
                // No queries to serialize found in the file
                return details('no-queries')
            }

            // Process the modified file
            let updatedText = `${text}` // To ensure we have access to replaceAll...

            // Query comments and result blocks inside fenced code or inline code are
            // examples: every match below skips them, so they are never rewritten.
            // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/91
            const textCodeRanges = findCodeRanges(text)

            // Every query in this file resolves its links against the same vault
            // state, so the file-name index is built at most once per file (and
            // not at all when no link needs shortening) instead of once per query.
            let vaultNameIndex: VaultNameIndex | undefined
            const getVaultNameIndex = (): VaultNameIndex => {
                vaultNameIndex ??= buildVaultNameIndex(this.app)
                return vaultNameIndex
            }

            // NOTE: We no longer strip serialized content upfront because:
            // 1. The replacement regex already handles replacing existing serialized blocks
            // 2. Stripping upfront breaks idempotency - if content hasn't changed, we skip
            //    the replacement, but the stripped content is never added back
            // 3. Orphaned serialized blocks (where query was removed) are left as-is
            //    which is safer than accidentally removing user content

            // Serialize the supported queries in memory
            log(`[DEBUG] Processing ${foundQueries.length} queries in file [${file.path}]`, 'debug')
            for (const queryWithContext of foundQueries) {
                const foundQuery = queryWithContext.query
                const updateMode = queryWithContext.updateMode
                const flagOpen = queryWithContext.flagOpen
                const flagClose = queryWithContext.flagClose
                const syntaxVariant = queryWithContext.syntaxVariant
                const indentation = queryWithContext.indentation
                // Inside a callout/blockquote, the result markers must repeat the
                // blockquote prefix, otherwise the callout is broken apart.
                // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/64
                const blockquotePrefix = getBlockquotePrefix(indentation)

                // Use appropriate result markers based on syntax variant
                const serializedStart =
                    syntaxVariant === 'alternative'
                        ? SERIALIZED_QUERY_START_ALT
                        : SERIALIZED_QUERY_START
                const serializedEnd =
                    syntaxVariant === 'alternative'
                        ? SERIALIZED_QUERY_END_ALT
                        : SERIALIZED_QUERY_END

                log(
                    `[DEBUG] Query: "${foundQuery}", mode: ${updateMode}, flagOpen: "${flagOpen}", flagClose: "${flagClose}", syntaxVariant: ${syntaxVariant}`,
                    'debug'
                )

                // If we are targeting a specific query, skip others
                if (targetQuery && foundQuery !== targetQuery) {
                    continue
                }

                // Check if query is already serialized (needed for 'once' mode check)
                // Look for a serialized block that immediately follows THIS query definition
                // We match ANY query text in the SerializedQuery marker (not the exact query)
                // because the user may have modified the query since it was last serialized
                // A multi-line definition is matched on its original text
                const regexParams = {
                    query: foundQuery,
                    flagOpen,
                    flagClose,
                    indentation,
                    originalQueryDefinition: queryWithContext.originalQueryDefinition
                }
                const isAlreadySerialized = !!matchOutsideCode(
                    text,
                    buildAlreadySerializedRegex(regexParams),
                    textCodeRanges
                )
                log(`[DEBUG] isAlreadySerialized: ${isAlreadySerialized}`, 'debug')

                // Skip queries based on update mode during automatic updates
                if (shouldSkipQuery({ updateMode, isManualTrigger, isAlreadySerialized })) {
                    log(`[DEBUG] Skipping query due to shouldSkipQuery`, 'debug')
                    continue
                }
                run.queriesToRun++

                // A FROM pointing at a missing note or folder (renamed, usually)
                // serializes to nothing: keep the previous output instead, and
                // never eject a once-and-eject query on that basis.
                // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/88
                if (this.skipIfUnresolved(foundQuery, result)) {
                    continue
                }

                // A query reading `this` before Dataview indexed the note sees
                // an empty page: keep the previous output (#103)
                if (this.skipIfNotIndexed(foundQuery, result, run)) {
                    continue
                }

                // Refresh API: whatever it does with this query, it checks what
                // follows the definition before writing (see checkPlacement)
                const placement: Placement | undefined = refreshMode
                    ? {
                          query: foundQuery,
                          locate: buildBlockQueryReplacementRegex(regexParams),
                          resultStarts: QUERY_RESULT_STARTS
                      }
                    : undefined
                if (placement) {
                    run.placements.push(placement)
                }

                log(`Processing query: [${foundQuery}] in file [${file.path}]`, 'debug')
                // Reference: https://github.com/IdreesInc/Waypoint/blob/master/main.ts
                const serializationResult: QuerySerializationResult = await serializeQuery({
                    query: foundQuery,
                    originFile: file.path,
                    dataviewApi: this.dataviewApi,
                    app: this.app,
                    indentation,
                    linkFormat: this.settings.linkFormat,
                    getVaultNameIndex,
                    ...(refreshMode ? { notifyOnError: false } : {})
                })

                // Check for errors
                if (!serializationResult.success && serializationResult.error) {
                    log(
                        `[DEBUG] Serialization error: ${serializationResult.error.message}`,
                        'debug'
                    )
                    result.errors.push(serializationResult.error)
                    continue
                }

                const serializedQuery = serializationResult.serializedContent

                log(
                    `[DEBUG] Serialized content length: ${serializedQuery.length}, content: "${serializedQuery.substring(0, 100)}..."`,
                    'debug'
                )

                // Idempotency check: compare new result with existing serialized content
                // If they're identical, skip this query to prevent unnecessary file modifications
                // This prevents infinite update loops for queries that always produce the same output
                // Look for a serialized block that immediately follows THIS query definition
                // We match ANY query text in the SerializedQuery marker (not the exact query)
                // because the user may have modified the query since it was last serialized
                const existingBlock = matchExistingSerializedBlock(
                    text,
                    regexParams,
                    textCodeRanges
                )
                log(`[DEBUG] Idempotency check - existingMatch found: ${!!existingBlock}`, 'debug')
                if (existingBlock) {
                    // Inside a blockquote, the prefix carried by every line (including the
                    // blank ones) is stripped before comparing, so that structural markers
                    // never make identical results look different.
                    const existingContent = stripLinePrefix(
                        toLf(existingBlock.content),
                        blockquotePrefix
                    ).trim()
                    const newContent = stripLinePrefix(serializedQuery, blockquotePrefix).trim()

                    // A block written before the blockquote fix carries unquoted markers,
                    // which breaks the callout. Its content may well be up to date, so the
                    // structure has to be checked too, otherwise it is never repaired.
                    // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/64
                    const markersAreUpToDate =
                        existingBlock.startPrefix === blockquotePrefix &&
                        existingBlock.endPrefix === blockquotePrefix

                    log(
                        `[DEBUG] Idempotency - existing length: ${existingContent.length}, new length: ${newContent.length}, match: ${existingContent === newContent}, markers up to date: ${markersAreUpToDate}`,
                        'debug'
                    )

                    if (markersAreUpToDate && existingContent === newContent) {
                        log(
                            `Skipping query in [${file.path}] - content unchanged: "${foundQuery}"`,
                            'debug'
                        )
                        continue
                    }
                }

                // An empty result is normally left out (the previous output stays).
                // The refresh API writes it over an existing result block, so the
                // note holds the current result; a query never serialized is left
                // alone (it shows nothing either way, and once queries stay open).
                if ('' !== serializedQuery || (refreshMode && existingBlock !== null)) {
                    // Match the query definition, optionally followed by an existing
                    // serialized block, so both can be replaced in one go
                    const originalQueryDefinition = queryWithContext.originalQueryDefinition
                    log(
                        `[DEBUG] Is multi-line query: ${!!originalQueryDefinition}, indentation: "${indentation}"`,
                        'debug'
                    )
                    const queryToSerializeRegex = buildBlockQueryReplacementRegex(regexParams)

                    log(`[DEBUG] Replacement regex: ${queryToSerializeRegex.source}`, 'debug')

                    // Test if the regex matches and what it matches.
                    // This scans the whole document purely to describe the match, so
                    // it is only worth doing when the output can actually be seen.
                    if (isDebugModeEnabled()) {
                        const regexTestMatch = updatedText.match(queryToSerializeRegex)
                        log(
                            `[DEBUG] Regex test - matches: ${regexTestMatch ? regexTestMatch.length : 0}, matched text length: ${regexTestMatch?.[0]?.length ?? 0}`,
                            'debug'
                        )
                        if (regexTestMatch) {
                            log(
                                `[DEBUG] Matched text (first 200 chars): "${regexTestMatch[0]?.substring(0, 200)}"`,
                                'debug'
                            )
                        }
                    }

                    let queryAndSerializedQuery = ''

                    // Determine if we need a trailing newline before the END marker.
                    // This is needed for indented content (to maintain structure) or
                    // when the setting is enabled (for static site generators like Jekyll).
                    // Blockquotes are excluded: the quoted blank line that already ends the
                    // content keeps the structure, so adding another one only inserts empty
                    // space inside the callout.
                    // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/64
                    const needsTrailingNewline =
                        (indentation.length > 0 && blockquotePrefix === '') ||
                        this.settings.addTrailingNewline

                    // Builds the replacement for one match of the definition
                    const buildReplacement = (definitionText: string): string =>
                        updateMode === 'once-and-eject'
                            ? `${serializedQuery}\n`
                            : buildSerializedBlock({
                                  queryDefinition: definitionText,
                                  startMarker: `${serializedStart}${foundQuery}${QUERY_FLAG_CLOSE}`,
                                  endMarker: serializedEnd,
                                  content: serializedQuery,
                                  indentation,
                                  // Tables need a blank line after the marker to render
                                  blankLineBeforeContent: isTableQuery(foundQuery),
                                  blankLineBeforeEnd: needsTrailingNewline
                              })

                    if (updateMode === 'once-and-eject') {
                        // For 'once-and-eject', remove all tags and leave only the serialized content
                        // Add a trailing newline to maintain proper document structure
                        queryAndSerializedQuery = `${serializedQuery}\n`
                    } else {
                        // Multi-line queries keep their original multi-line definition;
                        // single-line queries are rebuilt from their parts (flagClose is
                        // reused so the user's format is preserved).
                        // The SerializedQuery marker always uses the normalized query.
                        // Use syntax-appropriate result markers.
                        const queryDefinition =
                            originalQueryDefinition ??
                            `${indentation}${flagOpen}${foundQuery}${flagClose}`

                        queryAndSerializedQuery = buildSerializedBlock({
                            queryDefinition,
                            startMarker: `${serializedStart}${foundQuery}${QUERY_FLAG_CLOSE}`,
                            endMarker: serializedEnd,
                            content: serializedQuery,
                            indentation,
                            // Tables need a blank line after the marker to render
                            blankLineBeforeContent: isTableQuery(foundQuery),
                            blankLineBeforeEnd: needsTrailingNewline
                        })
                    }
                    // Written with the note's own line ends
                    queryAndSerializedQuery = withLineEnding(
                        queryAndSerializedQuery,
                        run.lineEnding
                    )
                    log(
                        `[DEBUG] Replacement string length: ${queryAndSerializedQuery.length}, first 200 chars: "${queryAndSerializedQuery.substring(0, 200)}"`,
                        'debug'
                    )

                    const textLengthBefore = updatedText.length
                    updatedText = replaceOutsideCode(
                        updatedText,
                        queryToSerializeRegex,
                        (match) => {
                            if (!placement) {
                                return queryAndSerializedQuery
                            }
                            // Refresh API: change nothing outside the block. Keep the
                            // definition as written (trailing spaces included) and
                            // the end of the note as it was (no final line end added).
                            const definitionText = (match[1] ?? '').replace(/\r?\n$/, '')
                            const replacement = keepFinalLineEnd(
                                withLineEnding(buildReplacement(definitionText), run.lineEnding),
                                match[0]
                            )
                            placement.placed ??= replacement
                            return replacement
                        }
                    )
                    if (placement && updateMode === 'once-and-eject') {
                        placement.ejected = true
                    }
                    log(
                        `[DEBUG] After replacement - text length before: ${textLengthBefore}, after: ${updatedText.length}, diff: ${updatedText.length - textLengthBefore}`,
                        'debug'
                    )
                }
            }

            // Process inline queries
            updatedText = this.processInlineQueries(
                updatedText,
                text,
                file.path,
                result,
                targetQuery,
                isManualTrigger,
                run
            )

            // Process DataviewJS queries (found only when enabled, or to report them)
            if (foundDataviewJSQueries.length > 0) {
                updatedText = await this.processDataviewJSQueries(
                    updatedText,
                    text,
                    file.path,
                    result,
                    foundDataviewJSQueries,
                    targetQuery,
                    isManualTrigger,
                    textCodeRanges,
                    run
                )
            }

            // Keep track of the last time this file was updated to avoid modification loops
            const startCooldown = (): void => {
                this.nextPossibleUpdates.set(
                    file.path,
                    add(new Date(), { seconds: MINIMUM_SECONDS_BETWEEN_UPDATES })
                )
            }

            // Save the updated version
            log(
                `[DEBUG] Final check - original length: ${text.length}, updated length: ${updatedText.length}, will save: ${updatedText !== text}`,
                'debug'
            )

            // Refresh API: every output must have landed where it belongs
            if (refreshMode && run.placements.length > 0) {
                const codeRanges = findCodeRanges(updatedText)
                for (const placement of run.placements) {
                    const problem = checkPlacement(updatedText, placement, codeRanges)
                    if (problem !== null) {
                        result.errors.push({ query: placement.query, message: problem })
                    }
                }
            }

            const hasErrors = result.errors.length > 0

            // All or nothing (refresh API): a note with a failing query keeps
            // its current text, including the output of the queries that worked
            if (refreshMode && hasErrors) {
                return details('query-errors')
            }

            if (updatedText === text) {
                // The refresh API starts the cooldown only after a write: a note
                // it did not touch stays free for the next automatic update
                if (!refreshMode) {
                    startCooldown()
                }
                return details(
                    hasErrors ? 'query-errors' : run.queriesToRun === 0 ? 'no-queries' : 'unchanged'
                )
            }

            this.filesToIgnoreFileEvents.add(file.path)
            // Safety net: ensure the file is eventually removed from the ignore list
            // even if the modify event doesn't fire or an error occurs.
            window.setTimeout(() => {
                if (this.filesToIgnoreFileEvents.has(file.path)) {
                    this.filesToIgnoreFileEvents.delete(file.path)
                }
            }, 2000)
            log('The file content has changed. Saving the modifications', 'info')

            const written = await this.saveSerializedContent(file, text, updatedText)
            if (written === 'written') {
                result.updated = true
                startCooldown()
                return details(hasErrors ? 'query-errors' : 'updated', { written: true })
            } else if (written === 'already-there') {
                // Another writer saved this very text: the note holds the output.
                // Nothing was written, so no modify event of ours will clear the
                // entry, and no cooldown (the other write's event may reprocess).
                this.filesToIgnoreFileEvents.delete(file.path)
                return details(hasErrors ? 'query-errors' : 'updated')
            } else {
                // No cooldown here on purpose: the write that overtook this run
                // fires its own modify event, and that event must be allowed to
                // reprocess the file immediately rather than be throttled away.
                this.filesToIgnoreFileEvents.delete(file.path)
                log(
                    `The file [${file.path}] changed while its queries were being serialized. The newer content was kept and will be serialized by the run that change triggers.`,
                    'info'
                )
                return details('conflict')
            }
        } catch (e: unknown) {
            // Ensure cleanup on error
            if (this.filesToIgnoreFileEvents.has(file.path)) {
                this.filesToIgnoreFileEvents.delete(file.path)
            }
            log('Failed to process the file', 'warn', e)
            return details('exception', { exception: e instanceof Error ? e.message : String(e) })
        }
    }

    /**
     * Write the serialized content, but only if the note still holds exactly the
     * content the serialization was computed from.
     *
     * Serializing a query is asynchronous, so another writer can land a new
     * version of the note in between: Templater rendering a note that was just
     * created from a template, a sync, a capture, another plugin. A plain
     * read-then-write would then save a version built on content that no longer
     * exists and silently discard the newer one. `Vault.process` reads and writes
     * under one lock, so comparing inside the callback closes that window.
     *
     * @param file The note to write
     * @param expectedText The content the serialization was computed from
     * @param updatedText The serialized content to save
     * @returns 'written'; 'already-there' when the newer version already holds
     *          exactly `updatedText` (nothing written, nothing lost);
     *          'conflict' when a different newer version was kept and nothing
     *          written
     */
    private async saveSerializedContent(
        file: TFile,
        expectedText: string,
        updatedText: string
    ): Promise<'written' | 'already-there' | 'conflict'> {
        let state: 'written' | 'already-there' | 'conflict' = 'written'

        await this.app.vault.process(file, (currentText: string) => {
            if (currentText === updatedText) {
                state = 'already-there'
                return currentText
            }

            if (currentText !== expectedText) {
                state = 'conflict'
                return currentText
            }

            return updatedText
        })

        return state
    }

    /**
     * Process inline queries in the given text.
     * This handles expressions like `<!-- IQ: =this.field -->value<!-- /IQ -->`.
     *
     * @param updatedText The current text content (may have been modified by block query processing)
     * @param originalText The original file text (for idempotency checks)
     * @param filePath The file path for evaluation context
     * @param result The file processing result to add errors to
     * @param targetQuery Optional specific query to process
     * @param isManualTrigger Whether this is a manual trigger (vs automatic)
     * @param run State of the run (query count, refresh mode)
     * @returns The updated text with serialized inline queries
     */
    private processInlineQueries(
        updatedText: string,
        _originalText: string,
        filePath: string,
        result: FileProcessingResult,
        targetQuery?: string,
        isManualTrigger = false,
        run: RunContext = createRunContext()
    ): string {
        // Refresh API: a marker inside a result block is query output, not a
        // live query (like a marker inside code). The output of an ejected
        // query is ordinary note text: a marker in it is live.
        const resultBlocks = run.refreshMode ? findResultBlockRanges(updatedText) : []
        const foundInlineQueries: InlineQueryWithContext[] = findInlineQueries(updatedText).filter(
            (query) =>
                !resultBlocks.some(
                    (range) => query.startOffset >= range.start && query.startOffset < range.end
                )
        )

        if (foundInlineQueries.length === 0) {
            return updatedText
        }

        // Process inline queries in reverse order to preserve offsets
        const sortedQueries = [...foundInlineQueries].sort((a, b) => b.startOffset - a.startOffset)

        for (const inlineQuery of sortedQueries) {
            const { expression, updateMode, currentResult, fullMatch, startOffset, syntaxVariant } =
                inlineQuery

            // If we are targeting a specific query, skip others
            if (targetQuery && expression !== targetQuery) {
                continue
            }

            // Check if query is already serialized (for 'once' mode check)
            const isAlreadySerialized = currentResult !== undefined && currentResult !== ''

            // Skip queries based on update mode during automatic updates
            if (shouldSkipQuery({ updateMode, isManualTrigger, isAlreadySerialized })) {
                continue
            }
            run.queriesToRun++

            // Same rule as block queries: an expression with a FROM clause
            // referencing a missing note or folder keeps its previous output
            if (this.skipIfUnresolved(expression, result)) {
                continue
            }

            // Same rule as block queries for `this` before indexing (#103)
            if (this.skipIfNotIndexed(expression, result, run)) {
                continue
            }

            // Determine if this is inside a table
            const inTable = isInsideTable(updatedText, startOffset)

            // Serialize the inline query
            const serializationResult = serializeInlineQuery({
                expression,
                originFile: filePath,
                dataviewApi: this.dataviewApi!,
                isTableCell: inTable
            })

            // Check for errors
            if (!serializationResult.success && serializationResult.error) {
                result.errors.push({
                    message: serializationResult.error.message,
                    query: expression
                })
                continue
            }

            const serializedContent = serializationResult.serializedContent

            // Idempotency check: compare new result with existing serialized content
            if (currentResult !== undefined) {
                const existingContent = currentResult.trim()
                const newContent = serializedContent.trim()

                if (existingContent === newContent) {
                    log(
                        `Skipping inline query in [${filePath}] - content unchanged: "${expression}"`,
                        'debug'
                    )
                    continue
                }
            }

            // Build the replacement
            let replacement: string
            if (updateMode === 'once-and-eject') {
                // For 'once-and-eject', remove all tags and leave only the serialized content
                replacement = serializedContent
            } else {
                // Build the serialized inline query with markers (using matching syntax variant)
                replacement = buildSerializedInlineQuery(
                    expression,
                    serializedContent,
                    updateMode,
                    syntaxVariant
                )
            }

            // Replace the full match with the new content
            updatedText =
                updatedText.substring(0, startOffset) +
                replacement +
                updatedText.substring(startOffset + fullMatch.length)
        }

        return updatedText
    }

    /**
     * Process DataviewJS queries in the given text.
     * This handles JavaScript-based Dataview queries.
     *
     * @param updatedText The current text content (may have been modified by previous processing)
     * @param originalText The original file text (for idempotency checks)
     * @param filePath The file path for evaluation context
     * @param result The file processing result to add errors to
     * @param foundDataviewJSQueries The DataviewJS queries found in the text
     * @param targetQuery Optional specific query to process
     * @param isManualTrigger Whether this is a manual trigger (vs automatic)
     * @param originalCodeRanges Code ranges of `originalText` (matches inside code are skipped)
     * @param run State of the run (query count, refresh mode, other skips)
     * @returns The updated text with serialized DataviewJS queries
     */
    private async processDataviewJSQueries(
        updatedText: string,
        originalText: string,
        filePath: string,
        result: FileProcessingResult,
        foundDataviewJSQueries: DataviewJSQueryWithContext[],
        targetQuery?: string,
        isManualTrigger = false,
        originalCodeRanges: CodeRange[] = findCodeRanges(originalText),
        run: RunContext = createRunContext()
    ): Promise<string> {
        log(
            `[DEBUG] Processing ${foundDataviewJSQueries.length} DataviewJS queries in file [${filePath}]`,
            'debug'
        )

        for (const dvjsQuery of foundDataviewJSQueries) {
            const { jsCode, updateMode, indentation, syntaxVariant, originalQueryDefinition } =
                dvjsQuery

            // If we are targeting a specific query, skip others
            // For DataviewJS, we use the JS code as the identifier
            if (targetQuery && jsCode !== targetQuery) {
                continue
            }

            // Determine the result markers based on syntax variant
            const serializedStart =
                syntaxVariant === 'alternative'
                    ? SERIALIZED_DATAVIEWJS_START_ALT
                    : SERIALIZED_DATAVIEWJS_START
            const serializedEnd =
                syntaxVariant === 'alternative'
                    ? SERIALIZED_DATAVIEWJS_END_ALT
                    : SERIALIZED_DATAVIEWJS_END

            // Inside a callout/blockquote, the result markers must repeat the blockquote
            // prefix, otherwise the callout is broken apart.
            // Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/64
            const blockquotePrefix = getBlockquotePrefix(indentation)

            // Check if query is already serialized (for 'once' mode check)
            // Check if there's already a result block after this query definition
            const queryDefIndex = indexOfOutsideCode(
                originalText,
                originalQueryDefinition,
                originalCodeRanges
            )
            const textAfterQuery =
                queryDefIndex !== -1
                    ? originalText.substring(queryDefIndex + originalQueryDefinition.length)
                    : ''
            // Drop the blockquote prefix so a quoted result block is still recognized
            const textAfterQueryStart = stripLinePrefix(
                textAfterQuery.trimStart(),
                blockquotePrefix
            ).trimStart()
            const isAlreadySerialized =
                textAfterQueryStart.startsWith(serializedStart.trim()) ||
                textAfterQueryStart.startsWith(SERIALIZED_DATAVIEWJS_START.trim()) ||
                textAfterQueryStart.startsWith(SERIALIZED_DATAVIEWJS_START_ALT.trim())

            log(
                `[DEBUG] DataviewJS: isAlreadySerialized: ${isAlreadySerialized}, mode: ${updateMode}`,
                'debug'
            )

            // Skip queries based on update mode during automatic updates
            if (shouldSkipQuery({ updateMode, isManualTrigger, isAlreadySerialized })) {
                log(`[DEBUG] Skipping DataviewJS query due to shouldSkipQuery`, 'debug')
                continue
            }
            run.queriesToRun++

            // Found only to be reported (refresh API): it keeps its previous output
            if (!this.settings.enableDataviewJS) {
                run.otherSkipped.push({
                    query: dataviewJSQueryLabel(jsCode),
                    reason: DATAVIEWJS_OFF_SKIP_REASON
                })
                continue
            }

            // Refresh API: whatever it does with this query, it checks what follows
            // the definition before writing (see checkPlacement)
            const dataviewJSRegexParams = { originalQueryDefinition, indentation }
            const placement: Placement | undefined = run.refreshMode
                ? {
                      query: dataviewJSQueryLabel(jsCode),
                      locate: buildDataviewJSReplacementRegex(dataviewJSRegexParams),
                      resultStarts: DATAVIEWJS_RESULT_STARTS
                  }
                : undefined
            if (placement) {
                run.placements.push(placement)
            }

            log(`Processing DataviewJS query in file [${filePath}]`, 'debug')

            // Serialize the DataviewJS query
            const serializationResult = await serializeDataviewJSQuery({
                jsCode,
                originFile: filePath,
                dataviewApi: this.dataviewApi!,
                indentation
            })

            // Check for errors
            if (!serializationResult.success && serializationResult.error) {
                log(
                    `[DEBUG] DataviewJS serialization error: ${serializationResult.error.message}`,
                    'debug'
                )
                result.errors.push({
                    message: serializationResult.error.message,
                    query: dataviewJSQueryLabel(jsCode)
                })
                continue
            }

            const serializedContent = serializationResult.serializedContent

            // Idempotency check: compare new result with existing serialized content
            // Find existing serialized block for this query
            const existingBlock = matchExistingDataviewJSBlock(
                originalText,
                dataviewJSRegexParams,
                originalCodeRanges
            )
            if (existingBlock) {
                // Strip the blockquote prefix before comparing so structural markers
                // never make identical results look different
                const existingContent = stripLinePrefix(
                    toLf(existingBlock.content),
                    blockquotePrefix
                ).trim()
                const newContent = stripLinePrefix(serializedContent, blockquotePrefix).trim()

                // Blocks written before the blockquote fix carry unquoted markers and must
                // be rewritten even when their content is unchanged
                const markersAreUpToDate =
                    existingBlock.startPrefix === blockquotePrefix &&
                    existingBlock.endPrefix === blockquotePrefix

                if (markersAreUpToDate && existingContent === newContent) {
                    log(`Skipping DataviewJS query in [${filePath}] - content unchanged`, 'debug')
                    continue
                }
            }

            // Build the replacement
            // An empty result is normally left out (the previous output stays), but
            // ejects a once-and-eject query. The refresh API writes it over an
            // existing result block, so the note holds the current result, and
            // never ejects on it (same rule as block queries).
            if (
                serializedContent !== '' ||
                (updateMode === 'once-and-eject' && !run.refreshMode) ||
                (run.refreshMode && existingBlock !== null && updateMode !== 'once-and-eject')
            ) {
                // Regex to match the query definition and any existing serialized block
                const queryToSerializeRegex = buildDataviewJSReplacementRegex(dataviewJSRegexParams)

                // Determine if we need a trailing newline before the END marker.
                // Blockquotes are excluded: the quoted blank line ending the content already
                // keeps the structure (see the block-query path).
                const needsTrailingNewline =
                    (indentation.length > 0 && blockquotePrefix === '') ||
                    this.settings.addTrailingNewline

                // For 'once-and-eject', remove all tags and leave only the serialized
                // content; otherwise the full serialized block. Written with the
                // note's own line ends.
                const buildReplacement = (queryDefinition: string): string =>
                    withLineEnding(
                        updateMode === 'once-and-eject'
                            ? `${serializedContent}\n`
                            : buildSerializedBlock({
                                  queryDefinition,
                                  startMarker: `${serializedStart}${QUERY_FLAG_CLOSE}`,
                                  endMarker: serializedEnd,
                                  content: serializedContent,
                                  indentation,
                                  blankLineBeforeContent: false,
                                  blankLineBeforeEnd: needsTrailingNewline
                              }),
                        run.lineEnding
                    )
                const replacement = buildReplacement(originalQueryDefinition)
                updatedText = replaceOutsideCode(updatedText, queryToSerializeRegex, (match) => {
                    if (!placement) {
                        return replacement
                    }
                    // Refresh API: change nothing outside the block. Keep the
                    // definition line as written (trailing spaces included) and the
                    // end of the note as it was (no final line end added).
                    const definitionLine = (match[1] ?? '').replace(/\r?\n$/, '')
                    const placed = keepFinalLineEnd(buildReplacement(definitionLine), match[0])
                    placement.placed ??= placed
                    return placed
                })
                if (placement && updateMode === 'once-and-eject') {
                    placement.ejected = true
                }
            }
        }

        return updatedText
    }

    /**
     * Check whether the given file is opted out of serialization via its frontmatter.
     * Synchronous because it reads from Obsidian's already-parsed metadata cache.
     */
    isFileIgnoredByFrontmatter(file: TFile): boolean {
        const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter
        return isIgnoredByFrontmatter(frontmatter)
    }

    async shouldFileBeIgnored(file: TFile, force = false): Promise<boolean> {
        return (await this.getIgnoreReason(file, force)) !== null
    }

    /**
     * Why the file must not be processed, or null when it must be.
     *
     * @param readContent reads the note; the run reuses that read
     * @returns 'not-processable' (no path, not Markdown), 'excluded-file-type'
     *          (the Canvas file, an Excalidraw drawing), 'ignored-by-flag' for
     *          the per-note ignore flag (honored even on forced runs),
     *          'throttled' for the cooldown and the ignored folders (bypassed by
     *          forced runs), 'empty' for a note without text
     */
    private async getIgnoreReason(
        file: TFile,
        force: boolean,
        readContent: () => Promise<string> = () => this.app.vault.cachedRead(file)
    ): Promise<IgnoreReason | null> {
        if (!file.path) {
            return 'not-processable'
        }

        if (MARKDOWN_FILE_EXTENSION !== file.extension) {
            return 'not-processable'
        }

        // Ignored Canvas files
        if (DEFAULT_CANVAS_FILE_NAME === file.name) {
            return 'excluded-file-type'
        }

        if (isExcalidrawFile(file)) {
            return 'excluded-file-type'
        }

        // Respect the per-note ignore frontmatter flag, even on manual/forced runs.
        if (this.isFileIgnoredByFrontmatter(file)) {
            log(`Ignoring file [${file.path}] due to frontmatter flag`, 'debug')
            return 'ignored-by-flag'
        }

        // Cooldown and ignored-folder rejections are metadata-only, so they too
        // run before the content read. Forced runs bypass both, matching the
        // behavior before the read was moved.
        if (!force) {
            // Make sure the file was not modified too recently (avoid update loops)
            if (this.nextPossibleUpdates.has(file.path)) {
                const nextPossibleUpdateForFile = this.nextPossibleUpdates.get(file.path)!
                if (isAfter(nextPossibleUpdateForFile, new Date())) {
                    log('File has been updated recently. Ignoring', 'debug', file.path)
                    return 'throttled'
                } else {
                    log('File has not been updated recently. Processing', 'debug', file.path)
                }
            }

            const isInIgnoredFolder = this.settings.ignoredFolders.some((ignoredFolder) =>
                file.path.startsWith(ignoredFolder)
            )
            if (isInIgnoredFolder) {
                return 'throttled'
            }
        }

        // Read last: the checks above reject a file without touching its
        // content, and the run reuses this very read (from the cache, or from
        // disk for the refresh API), so the two can never disagree.
        const fileContent = (await readContent()).trim()

        return fileContent.length === 0 ? 'empty' : null
    }
}
