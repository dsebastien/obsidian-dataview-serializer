import type { QueryValidationReport } from './query-validator'

/**
 * Whether a `refreshNotes` call processed the notes. Anything but 'ready'
 * means nothing ran and every note has the outcome 'not-run'. Checked in this
 * order:
 * - 'disabled-on-device': the plugin is disabled on this device
 * - 'dataview-not-loaded': Dataview is not loaded
 * - 'dataview-index-not-ready': Dataview is still indexing the vault (just
 *   after startup), so queries would return incomplete results
 * - 'dataview-index-busy': Dataview has not indexed the latest saved version
 *   of every note yet, after waiting about 5 seconds (recent edits, a sync);
 *   `RefreshReport.stalePaths` names the first notes still behind
 */
export type RefreshState =
    | 'ready'
    | 'disabled-on-device'
    | 'dataview-not-loaded'
    | 'dataview-index-not-ready'
    | 'dataview-index-busy'

/**
 * What `refreshNotes` did with one note (when a call runs several passes, see
 * `refreshNotes`, the outcome of the last pass, 'updated' if any pass wrote):
 * - 'updated': the note had queries to run, none failed, and the new output
 *   was written (or the note already held exactly that text)
 * - 'unchanged': the note had queries to run, none failed, and the note already
 *   held their output (a query that was never serialized and returns nothing
 *   is left alone and counts as current)
 * - 'no-queries': the note holds no query that a refresh runs (none at all, or
 *   only manual queries and once queries that already have output), or is
 *   empty
 * - 'ignored': the per-note ignore flag of the frontmatter excludes it, or the
 *   serializer never processes that kind of file (a note named `Canvas.md`;
 *   an Excalidraw drawing, recognized only while the Excalidraw plugin runs)
 * - 'not-found': no Markdown file at exactly that path
 * - 'conflict': the note changed during the refresh, so the write was refused
 * - 'failed': an exception, a query error, or an output that could not be
 *   placed in the note. The last pass wrote nothing; an earlier pass can have
 *   written the note, see `RefreshedNote.writes`
 * - 'not-run': the report state is not 'ready'
 * - 'stopped': the call was stopped (`RefreshOptions.signal`) before this note
 *   was refreshed: it was not touched by this call (an earlier pass of the same
 *   call may have refreshed it, then the outcome is that pass's, not 'stopped')
 */
export type RefreshOutcome =
    | 'updated'
    | 'unchanged'
    | 'no-queries'
    | 'ignored'
    | 'not-found'
    | 'conflict'
    | 'failed'
    | 'not-run'
    | 'stopped'

/** Options of `refreshNotes` */
export interface RefreshOptions {
    /**
     * Called after each note of each pass, with the notes done in this pass,
     * the notes of this pass, the pass number (1 to 3), and `notes`, the number
     * of distinct notes found for the call (it never changes, so
     * `done / notes` of pass 1 is the share of the call done). Pass 2 and 3
     * only run the notes that need another run, so `total` can shrink. A callback
     * that throws is logged to the console and never stops the refresh.
     */
    onProgress?: (progress: { done: number; total: number; pass: number; notes: number }) => void
    /**
     * Stops the refresh when it aborts: no note is started, no later pass
     * runs, and the report comes back. Notes already running finish (a note is
     * never written halfway). A note not refreshed by this call has the
     * outcome 'stopped'. After a stop, a note that ran but may list a note
     * written later is in `RefreshReport.unsettledPaths`. A signal already aborted refreshes nothing.
     */
    signal?: AbortSignal
}

/** A query that a refresh left untouched on purpose, and why */
export interface RefreshSkippedQuery {
    query: string
    reason: string
}

/** The result of `refreshNotes` for one note */
export interface RefreshedNote {
    /** The path as given to `refreshNotes` */
    path: string
    /**
     * The vault path of the note the entry is about (the path given, matched
     * exactly); null when no note was found or nothing ran
     */
    resolvedPath: string | null
    outcome: RefreshOutcome
    /**
     * How many times this call wrote the note's file: 0 when never; 2 or 3
     * when several passes wrote it, whatever the final outcome (a 'failed'
     * note can have been written by an earlier pass). Each write fires one
     * file event.
     */
    writes: number
    /**
     * Never empty when the outcome is 'failed'. An error that is not tied to a
     * query has `query: ''`. Also set (the "Not settled" error) on an 'updated'
     * or 'unchanged' note listed in `RefreshReport.unsettledPaths`.
     */
    errors: Array<{ query: string; message: string }>
    /**
     * Queries left untouched on purpose, which keep their previous output (a
     * FROM source that does not exist, a DataviewJS query while DataviewJS
     * support is off). Can be set with any outcome.
     */
    skipped: RefreshSkippedQuery[]
}

/** Outcome of a `refreshNotes` call. Plain data, safe to serialize as JSON. */
export interface RefreshReport {
    state: RefreshState
    /**
     * With 'dataview-index-busy' only: the first notes Dataview has not
     * indexed at their saved version (any note of the vault, not only the
     * notes of the call)
     */
    stalePaths?: string[]
    /**
     * With 'ready' only, when the passes did not settle: the last pass still
     * wrote a note and no later pass could run, so every note with queries
     * that ran in it may list an older version. Each gets the "Not settled"
     * error. A self-changing note (one that shows the current time, say)
     * writes in every pass, so it marks every note of its call: refresh it
     * alone, or the other notes without it.
     */
    unsettledPaths?: string[]
    /** Exactly one entry per input path, in input order (duplicates kept) */
    notes: RefreshedNote[]
}

/**
 * Public API of the plugin, for scripts, other plugins and AI agents:
 *
 * ```js
 * const api = app.plugins.plugins['dataview-serializer'].api
 * const report = await api.validateQueries()
 * const refresh = await api.refreshNotes(['Projects/Dashboard.md'])
 * ```
 *
 * - `validateQueries`: report broken queries (read-only)
 * - `fixSelfReferences`: replace self-references by name with `[[]]`
 * - `refreshNotes`: re-serialize the queries of the given notes now, and
 *   report exactly what happened to each one
 *
 * Results are plain data (JSON-serializable). Documented in `docs/api.md`.
 */
export interface DataviewSerializerApi {
    /**
     * Validate the queries of every note in scope ("Folders to scan", minus
     * ignored folders and notes with the per-note ignore flag), or of the
     * given notes. Read-only.
     *
     * @param options.runQueries also run each query through Dataview to report
     *        its errors (slow on large vaults; default false)
     * @param options.paths only validate these notes (vault paths)
     */
    validateQueries(options?: {
        runQueries?: boolean
        paths?: string[]
    }): Promise<QueryValidationReport>

    /**
     * Replace the self-references written by name (`[[My note]]`) in a note's
     * queries with `[[]]`, then re-serialize them (unless automatic updates
     * are disabled). Links with a heading or block part are left alone.
     *
     * @param path vault path of the note
     * @param query only fix this query (text as reported by validateQueries)
     * @returns the number of queries changed (0 when the plugin is disabled on
     *          this device or the note is excluded)
     */
    fixSelfReferences(path: string, query?: string): Promise<number>

    /**
     * Re-serialize the queries of the given notes now, for a caller that must
     * know which notes really were refreshed (e.g. before publishing them).
     *
     * Runs like an automatic update without its throttles: the cooldown,
     * "Folders to scan" and the ignored folders do not apply, the per-note
     * ignore flag does; manual queries and once queries that already have
     * output are not run again. Runs even when automatic updates are disabled.
     * Reads the notes from disk. An empty result clears an existing result
     * block (an inline query shows `-`). A note with a failing query, or whose
     * output cannot be put in its place, is not written at all. Shows no notice.
     *
     * Waits up to about 5 seconds for Dataview to index recent edits: let
     * Obsidian save and index your own edits before calling it. When a pass
     * wrote a note, runs another pass (at most 3) once Dataview indexed the
     * writes, so notes of one call that list each other are current.
     *
     * Gives control back to Obsidian during the work (after about 50 ms
     * without a pause), so that typing and redraws go on.
     *
     * @param paths vault paths of the notes, matched exactly
     * @param options `onProgress` to follow the work, `signal` to stop it (see
     *        `RefreshOptions`)
     * @returns one entry per path, in input order; when the plugin is
     *          disabled on this device, Dataview is not loaded, or its index is
     *          loading or behind, nothing runs (see `RefreshState`)
     * @throws TypeError when `paths` is not an array
     */
    refreshNotes(paths: string[], options?: RefreshOptions): Promise<RefreshReport>
}
