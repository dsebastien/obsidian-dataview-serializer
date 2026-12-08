import type { EventRef } from 'obsidian'

/**
 * The events Dataview triggers on the metadata cache. Dataview's own typings
 * do not declare them.
 */
declare module 'obsidian' {
    interface MetadataCache {
        /** Dataview indexed (`update`, `rename`) or dropped (`delete`) a note */
        on(
            name: 'dataview:metadata-change',
            callback: (type: unknown, file: unknown, oldPath?: unknown) => unknown,
            ctx?: unknown
        ): EventRef
        /** Dataview finished its first index of the vault */
        on(name: 'dataview:index-ready', callback: () => unknown, ctx?: unknown): EventRef
    }
}
