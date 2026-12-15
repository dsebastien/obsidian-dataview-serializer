/**
 * How many milliseconds to wait before hiding notices
 */
export const NOTICE_TIMEOUT = 5000

/**
 * Automatic runs report a query skipped for unresolved FROM references
 * (missing note or folder) at most once per this many milliseconds.
 * Manual runs always report.
 */
export const UNRESOLVED_REFERENCE_NOTICE_COOLDOWN_MS = 10 * 60 * 1000

/**
 * Renames are collected until the vault has been quiet this long, then
 * processed as one batch (a folder rename fires one event per descendant).
 */
export const RENAME_BATCH_DELAY_MS = 1000

/**
 * After rewriting renamed references, the written notes are checked again
 * this much later, in case a concurrent writer overwrote the change.
 */
export const RENAME_SETTLE_RECHECK_MS = 3000

/**
 * The query reference index is built in the background, in small groups of
 * notes with a pause after each one: its reads share Obsidian's file queue.
 */
export const QUERY_REFERENCE_INDEX_CHUNK_SIZE = 20
export const QUERY_REFERENCE_INDEX_PAUSE_MS = 20

/** Notes read per step once a rename waits for the index (no pauses either) */
export const QUERY_REFERENCE_INDEX_URGENT_CHUNK_SIZE = 200

/** Time given to Obsidian to start its own indexing before the build reads notes */
export const QUERY_REFERENCE_INDEX_SETTLE_MS = 3000

/** How often the build checks whether Obsidian has finished indexing */
export const OBSIDIAN_INDEXING_POLL_MS = 1000

/** The build waits for Obsidian's indexing this long in total, then reads anyway */
export const OBSIDIAN_INDEXING_WAIT_MAX_MS = 10 * 60 * 1000

/**
 * The query reference cache is saved at most this often; more often during the
 * build, so that an interrupted build goes on where it stopped.
 */
export const QUERY_REFERENCE_CACHE_SAVE_DELAY_MS = 2 * 60 * 1000
export const QUERY_REFERENCE_CACHE_BUILD_SAVE_DELAY_MS = 30 * 1000

/** Without an answer from the storage after this long, every note is read */
export const QUERY_REFERENCE_CACHE_LOAD_TIMEOUT_MS = 10 * 1000

export const DEFAULT_CANVAS_FILE_NAME = 'Canvas.md'
export const MARKDOWN_FILE_EXTENSION = 'md'

/**
 * Frontmatter property key that, when truthy, makes the plugin skip the note entirely.
 * Underscores keep the key compatible with Dataview field-access syntax (`file.dataview_serializer_ignore`).
 * Example:
 *   ---
 *   dataview_serializer_ignore: true
 *   ---
 */
export const IGNORE_FRONTMATTER_KEY = 'dataview_serializer_ignore'

/**
 * Key of the random name of this vault's query reference cache on this device
 * (vault-scoped `localStorage`). The IndexedDB databases of every vault live
 * side by side, so each vault needs a name of its own.
 */
export const QUERY_REFERENCE_CACHE_NAME_STORAGE_KEY =
    'dataview-serializer-query-reference-cache-name'

/**
 * Key used to persist the per-device "disable on this device" flag.
 *
 * Stored via `app.saveLocalStorage`/`app.loadLocalStorage`, which write to the
 * vault-scoped browser `localStorage`. This is intentionally NOT part of the
 * synced plugin settings (`data.json`): the flag MUST stay local to the device
 * it is toggled on and MUST NEVER be synchronized to other devices.
 */
export const DEVICE_DISABLED_STORAGE_KEY = 'dataview-serializer:disabled-on-device'

/**
 * Key used to persist the periodic serialization timer config (enabled + interval).
 *
 * Device-local for the same reason as DEVICE_DISABLED_STORAGE_KEY: several
 * devices rewriting the same synced notes on a timer produce sync conflicts, so
 * each device opts in on its own. MUST NEVER be part of the synced settings.
 */
export const PERIODIC_SERIALIZATION_STORAGE_KEY = 'dataview-serializer:periodic-serialization'

/**
 * Bounds of the periodic serialization interval, in minutes. The minimum keeps
 * a full scan of a large vault from running back to back.
 */
export const PERIODIC_SERIALIZATION_MIN_MINUTES = 5
export const PERIODIC_SERIALIZATION_DEFAULT_MINUTES = 30

// Legacy syntax (original)
export const QUERY_FLAG_OPEN = `<!-- QueryToSerialize: `
export const QUERY_FLAG_MANUAL_OPEN = `<!-- QueryToSerializeManual: `
export const QUERY_FLAG_ONCE_OPEN = `<!-- QueryToSerializeOnce: `
export const QUERY_FLAG_ONCE_AND_EJECT_OPEN = `<!-- QueryToSerializeOnceAndEject: `
export const QUERY_FLAG_CLOSE = ` -->`

// Alternative syntax (more descriptive)
export const QUERY_FLAG_OPEN_ALT = `<!-- dataview-serializer-query: `
export const QUERY_FLAG_MANUAL_OPEN_ALT = `<!-- dataview-serializer-query-manual: `
export const QUERY_FLAG_ONCE_OPEN_ALT = `<!-- dataview-serializer-query-once: `
export const QUERY_FLAG_ONCE_AND_EJECT_OPEN_ALT = `<!-- dataview-serializer-query-once-and-eject: `
// Closing flag is the same for both syntaxes: ` -->`

// Query and serialized query structure: <!-- SerializedQuery: QUERY -->\n<markdown>\n<!-- SerializedQuery END -->
// Legacy result markers
export const SERIALIZED_QUERY_START = `<!-- SerializedQuery: `
export const SERIALIZED_QUERY_END = '<!-- SerializedQuery END -->'
// Alternative result markers
export const SERIALIZED_QUERY_START_ALT = `<!-- dataview-serializer-result: `
export const SERIALIZED_QUERY_END_ALT = '<!-- dataview-serializer-result-end -->'

// Regex to match serialized query blocks (legacy syntax)
export const serializedQueriesRegex = new RegExp(
    `${SERIALIZED_QUERY_START}[^\\n]*${QUERY_FLAG_CLOSE}(?:\\n|$)([\\s\\S]*?)${SERIALIZED_QUERY_END}(?:\\n|$)`,
    'g'
)

// Regex to match serialized query blocks (alternative syntax)
export const serializedQueriesRegexAlt = new RegExp(
    `${SERIALIZED_QUERY_START_ALT}[^\\n]*${QUERY_FLAG_CLOSE}(?:\\n|$)([\\s\\S]*?)${SERIALIZED_QUERY_END_ALT}(?:\\n|$)`,
    'g'
)

export const MINIMUM_SECONDS_BETWEEN_UPDATES = 5

export const MINIMUM_MS_BETWEEN_EVENTS = 500

// Legacy inline query markers (for expressions like =this.field)
export const INLINE_QUERY_FLAG_OPEN = `<!-- IQ: `
export const INLINE_QUERY_FLAG_MANUAL_OPEN = `<!-- IQManual: `
export const INLINE_QUERY_FLAG_ONCE_OPEN = `<!-- IQOnce: `
export const INLINE_QUERY_FLAG_ONCE_AND_EJECT_OPEN = `<!-- IQOnceAndEject: `
export const INLINE_QUERY_FLAG_CLOSE = ` -->`
export const INLINE_QUERY_END = `<!-- /IQ -->`

// Alternative inline query markers
export const INLINE_QUERY_FLAG_OPEN_ALT = `<!-- dataview-serializer-iq: `
export const INLINE_QUERY_FLAG_MANUAL_OPEN_ALT = `<!-- dataview-serializer-iq-manual: `
export const INLINE_QUERY_FLAG_ONCE_OPEN_ALT = `<!-- dataview-serializer-iq-once: `
export const INLINE_QUERY_FLAG_ONCE_AND_EJECT_OPEN_ALT = `<!-- dataview-serializer-iq-once-and-eject: `
// Closing flag is the same for both syntaxes: ` -->`
export const INLINE_QUERY_END_ALT = `<!-- /dataview-serializer-iq -->`

export const QUERY_TYPE_LIST = 'list'
export const QUERY_TYPE_TABLE = 'table'
export const QUERY_TYPE_TASK = 'task'

export const SUPPORTED_QUERY_TYPES = [QUERY_TYPE_LIST, QUERY_TYPE_TABLE, QUERY_TYPE_TASK]

// DataviewJS query markers - Legacy syntax
export const DATAVIEWJS_FLAG_OPEN = `<!-- DataviewJSToSerialize:`
export const DATAVIEWJS_FLAG_MANUAL_OPEN = `<!-- DataviewJSToSerializeManual:`
export const DATAVIEWJS_FLAG_ONCE_OPEN = `<!-- DataviewJSToSerializeOnce:`
export const DATAVIEWJS_FLAG_ONCE_AND_EJECT_OPEN = `<!-- DataviewJSToSerializeOnceAndEject:`
// Closing flag is the same as regular queries: ` -->`

// DataviewJS query markers - Alternative syntax
export const DATAVIEWJS_FLAG_OPEN_ALT = `<!-- dataview-serializer-js:`
export const DATAVIEWJS_FLAG_MANUAL_OPEN_ALT = `<!-- dataview-serializer-js-manual:`
export const DATAVIEWJS_FLAG_ONCE_OPEN_ALT = `<!-- dataview-serializer-js-once:`
export const DATAVIEWJS_FLAG_ONCE_AND_EJECT_OPEN_ALT = `<!-- dataview-serializer-js-once-and-eject:`

// DataviewJS result markers - Legacy syntax
export const SERIALIZED_DATAVIEWJS_START = `<!-- SerializedDataviewJS`
export const SERIALIZED_DATAVIEWJS_END = '<!-- SerializedDataviewJS END -->'

// DataviewJS result markers - Alternative syntax
export const SERIALIZED_DATAVIEWJS_START_ALT = `<!-- dataview-serializer-js-result`
export const SERIALIZED_DATAVIEWJS_END_ALT = '<!-- dataview-serializer-js-result-end -->'

// DataviewJS execution timeout (5 seconds)
export const DATAVIEWJS_TIMEOUT_MS = 5000
