/**
 * The notes an automatic update left for later because Dataview had not
 * indexed them yet.
 *
 * A file event (create, modify, rename) can reach the plugin before Dataview
 * has indexed the note at its saved version. Queries that read the note
 * through `this` then see an empty or outdated page: `contains(cast,
 * this.file.name)` becomes `contains(cast, null)` and matches every note
 * without a `cast`. Such a note waits here, and is queued again when Dataview
 * reports that it indexed it (`dataview:metadata-change`), when Dataview
 * finishes its first index (`dataview:index-ready`), or, if Dataview never
 * reports it, once `INDEX_WAIT_FALLBACK_MS` have passed: the note is then
 * processed anyway (the plugin "gives up" waiting before the run).
 *
 * A note whose run still skipped a query reading `this` (Dataview has no page
 * for it at all, see `skipIfNotIndexed`) keeps waiting, for Dataview's events
 * only: no second fallback, so it can never loop.
 *
 * Pure: no Obsidian API, so it can be unit tested in isolation.
 * Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/103
 */

/** How long a note waits for Dataview before it is processed anyway */
export const INDEX_WAIT_FALLBACK_MS = 10_000

/** Notes kept at most; the oldest are forgotten first (a sync must not grow it without end) */
export const MAX_NOTES_WAITING_FOR_INDEX = 1000

interface WaitingNote<F> {
    file: F
    /** When the note started waiting */
    since: number
    /** The fallback already ran: wait for Dataview's events only */
    gaveUp: boolean
}

export class IndexWaitList<F extends { path: string }> {
    private readonly notes = new Map<string, WaitingNote<F>>()

    constructor(private readonly now: () => number = Date.now) {}

    get size(): number {
        return this.notes.size
    }

    has(path: string): boolean {
        return this.notes.has(path)
    }

    /**
     * A note of the batch that Dataview has not indexed at its saved version.
     *
     * @returns true when the note must wait (not processed now); false when it
     *          must be processed now: it waited `INDEX_WAIT_FALLBACK_MS`
     *          already, or the fallback ran before
     */
    shouldWait(file: F): boolean {
        const entry = this.notes.get(file.path)
        if (!entry) {
            this.add(file.path, { file, since: this.now(), gaveUp: false })
            return true
        }
        entry.file = file
        if (entry.gaveUp) {
            return false
        }
        if (this.now() - entry.since >= INDEX_WAIT_FALLBACK_MS) {
            entry.gaveUp = true
            return false
        }
        return true
    }

    /**
     * After a run of the note: when it skipped a query reading `this`
     * (`awaitingIndex`), the note waits for Dataview's events (the fallback
     * does not run again); otherwise it is forgotten.
     */
    afterRun(file: F, awaitingIndex: boolean): void {
        if (!awaitingIndex) {
            this.notes.delete(file.path)
            return
        }
        const entry = this.notes.get(file.path)
        if (entry) {
            entry.file = file
            entry.gaveUp = true
            return
        }
        // Processed without waiting first (Dataview had a page, or no readable
        // index), yet the run found no page: give the fallback its chance
        this.add(file.path, { file, since: this.now(), gaveUp: false })
    }

    /** Dataview indexed this note: take it off the list (to queue it again) */
    take(path: string): F | undefined {
        const entry = this.notes.get(path)
        this.notes.delete(path)
        return entry?.file
    }

    /** Dataview finished indexing the vault: take every note off the list */
    takeAll(): F[] {
        const files = [...this.notes.values()].map((entry) => entry.file)
        this.notes.clear()
        return files
    }

    /**
     * The notes whose wait is over and that have not given up yet. They stay on
     * the list: queued again, `shouldWait` then lets them through.
     */
    expired(): F[] {
        const now = this.now()
        return [...this.notes.values()]
            .filter((entry) => !entry.gaveUp && now - entry.since >= INDEX_WAIT_FALLBACK_MS)
            .map((entry) => entry.file)
    }

    /** When the next wait ends (ms, same clock as `now`); null when nothing waits on a timer */
    nextDeadline(): number | null {
        let next: number | null = null
        for (const entry of this.notes.values()) {
            if (entry.gaveUp) {
                continue
            }
            const deadline = entry.since + INDEX_WAIT_FALLBACK_MS
            if (next === null || deadline < next) {
                next = deadline
            }
        }
        return next
    }

    /** The note was renamed or deleted */
    forget(path: string): void {
        this.notes.delete(path)
    }

    private add(path: string, entry: WaitingNote<F>): void {
        this.notes.set(path, entry)
        while (this.notes.size > MAX_NOTES_WAITING_FOR_INDEX) {
            const oldest = this.notes.keys().next().value
            if (oldest === undefined) {
                break
            }
            this.notes.delete(oldest)
        }
    }
}
