/**
 * Automatic updates wait for Dataview to index the notes they process.
 *
 * A file event (create, modify, rename) can reach the plugin before Dataview
 * has indexed the note at its saved version. Queries that read the note
 * through `this` then see an empty or outdated page: `contains(cast,
 * this.file.name)` becomes `contains(cast, null)` and matches every note
 * without a `cast`. Such a note is deferred: put back in the queue and
 * retried after the next debounce, instead of being processed now.
 *
 * Deferrals are capped per note, so a note Dataview never indexes at its
 * saved version (a sync tool that sets file times, a note Dataview cannot
 * parse) is processed anyway in the end and never loops.
 *
 * Pure: no Obsidian API, so it can be unit tested in isolation.
 * Reference: https://github.com/dsebastien/obsidian-dataview-serializer/issues/103
 */

/** Deferrals of one note, at most, before it is processed anyway */
export const MAX_INDEX_DEFERRALS = 6

/**
 * Deferral from which Dataview is asked to re-index the note. It normally
 * catches up on its own within the first debounce.
 */
export const INDEX_DEFERRAL_RELOAD_FROM = 2

/** What to do with a note Dataview has not indexed at its saved version */
export type DeferralDecision = 'defer' | 'defer-and-reindex' | 'give-up'

/**
 * Count one more deferral of the note in `deferrals` and say what to do.
 * 'give-up' forgets the note: the next file event starts a new count.
 */
export const nextDeferral = (path: string, deferrals: Map<string, number>): DeferralDecision => {
    const count = (deferrals.get(path) ?? 0) + 1
    if (count > MAX_INDEX_DEFERRALS) {
        deferrals.delete(path)
        return 'give-up'
    }
    deferrals.set(path, count)
    return count >= INDEX_DEFERRAL_RELOAD_FROM ? 'defer-and-reindex' : 'defer'
}

/** How a batch of updated files is split */
export interface IndexDeferralPlan<F> {
    /** Process now */
    process: F[]
    /** Put back in the queue for the next debounce */
    defer: F[]
    /** Ask Dataview to re-index (a subset of `defer`) */
    reindex: F[]
    /** Processed now although still not indexed: deferred too often (a subset of `process`) */
    givenUp: F[]
}

/**
 * Split a batch of updated files: the ones in `stalePaths` (not indexed at
 * their saved version) are deferred, the others are processed now.
 * Counts live in `deferrals`; a count is not cleared here, only after a run
 * that did not wait for the index (see `nextDeferral` for the cap).
 */
export const planIndexDeferrals = <F extends { path: string }>(
    files: readonly F[],
    stalePaths: ReadonlySet<string>,
    deferrals: Map<string, number>
): IndexDeferralPlan<F> => {
    const plan: IndexDeferralPlan<F> = { process: [], defer: [], reindex: [], givenUp: [] }
    for (const file of files) {
        if (!stalePaths.has(file.path)) {
            plan.process.push(file)
            continue
        }
        const decision = nextDeferral(file.path, deferrals)
        if (decision === 'give-up') {
            plan.process.push(file)
            plan.givenUp.push(file)
            continue
        }
        plan.defer.push(file)
        if (decision === 'defer-and-reindex') {
            plan.reindex.push(file)
        }
    }
    return plan
}
