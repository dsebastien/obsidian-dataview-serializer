import { beforeAll, describe, expect, it, mock } from 'bun:test'
import { add, sub } from 'date-fns'
import { DataviewSerializerPlugin } from './plugin'
import { TFile } from 'obsidian'
import { createDefaultSettings } from './types/plugin-settings.intf'
import { INDEX_WAIT_FALLBACK_MS, IndexWaitList } from './index-wait-list'

/**
 * Harness for `shouldFileBeIgnored`.
 *
 * The plugin extends Obsidian's `Plugin`, which is mocked as an empty class, so
 * an instance is built from the prototype and given only the collaborators this
 * method touches. That keeps the test focused on the decision logic rather than
 * on Obsidian's lifecycle.
 */
interface HarnessOptions {
    content?: string
    ignoredFolders?: string[]
    frontmatter?: Record<string, unknown> | undefined
    nextPossibleUpdates?: Map<string, Date>
}

const createPlugin = (options: HarnessOptions = {}) => {
    const cachedRead = mock(() => Promise.resolve(options.content ?? 'some content'))
    const read = mock(() => Promise.resolve(options.content ?? 'some content'))

    const plugin = Object.create(DataviewSerializerPlugin.prototype) as DataviewSerializerPlugin
    Object.assign(plugin, {
        app: {
            vault: { cachedRead, read },
            metadataCache: {
                getFileCache: () => ({ frontmatter: options.frontmatter })
            }
        },
        settings: { ignoredFolders: options.ignoredFolders ?? [] },
        nextPossibleUpdates: options.nextPossibleUpdates ?? new Map<string, Date>()
    })

    return { plugin, cachedRead, read }
}

const createFile = (path: string): TFile => {
    const name = path.split('/').pop() ?? path
    const extension = name.includes('.') ? name.split('.').pop()! : ''
    // A real instance of the (mocked) class, so `instanceof TFile` holds
    return Object.assign(new TFile(), { path, name, extension })
}

describe('DataviewSerializerPlugin.shouldFileBeIgnored', () => {
    describe('cheap rejections happen without reading the file', () => {
        it('should ignore a file with no path', async () => {
            const { plugin, cachedRead, read } = createPlugin()

            expect(await plugin.shouldFileBeIgnored(createFile(''))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
            expect(read).not.toHaveBeenCalled()
        })

        it('should ignore a non-markdown file without reading it', async () => {
            const { plugin, cachedRead, read } = createPlugin()

            expect(await plugin.shouldFileBeIgnored(createFile('folder/image.png'))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
            expect(read).not.toHaveBeenCalled()
        })

        it('should ignore the canvas file without reading it', async () => {
            const { plugin, cachedRead } = createPlugin()

            expect(await plugin.shouldFileBeIgnored(createFile('Canvas.md'))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
        })

        it('should ignore a frontmatter-opted-out file without reading it', async () => {
            const { plugin, cachedRead } = createPlugin({
                frontmatter: { dataview_serializer_ignore: true }
            })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
        })

        it('should respect the frontmatter flag even on a forced run', async () => {
            const { plugin } = createPlugin({
                frontmatter: { dataview_serializer_ignore: true }
            })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'), true)).toBe(true)
        })
    })

    describe('content read', () => {
        it('should read through the cache rather than from disk', async () => {
            const { plugin, cachedRead, read } = createPlugin({ content: 'content' })

            await plugin.shouldFileBeIgnored(createFile('note.md'))

            expect(cachedRead).toHaveBeenCalledTimes(1)
            expect(read).not.toHaveBeenCalled()
        })

        it('should ignore an empty file', async () => {
            const { plugin } = createPlugin({ content: '' })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(true)
        })

        it('should ignore a whitespace-only file', async () => {
            const { plugin } = createPlugin({ content: '   \n\t  \n' })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(true)
        })

        it('should still ignore an empty file on a forced run', async () => {
            const { plugin } = createPlugin({ content: '' })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'), true)).toBe(true)
        })

        it('should not ignore a file with content', async () => {
            const { plugin } = createPlugin({ content: 'real content' })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(false)
        })
    })

    describe('recently updated files', () => {
        it('should ignore a file updated too recently, without reading it', async () => {
            const nextPossibleUpdates = new Map([['note.md', add(new Date(), { seconds: 30 })]])
            const { plugin, cachedRead, read } = createPlugin({ nextPossibleUpdates })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
            expect(read).not.toHaveBeenCalled()
        })

        it('should process a file whose cooldown has elapsed', async () => {
            const nextPossibleUpdates = new Map([['note.md', sub(new Date(), { seconds: 30 })]])
            const { plugin } = createPlugin({ nextPossibleUpdates })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'))).toBe(false)
        })

        it('should bypass the cooldown on a forced run', async () => {
            const nextPossibleUpdates = new Map([['note.md', add(new Date(), { seconds: 30 })]])
            const { plugin } = createPlugin({ nextPossibleUpdates })

            expect(await plugin.shouldFileBeIgnored(createFile('note.md'), true)).toBe(false)
        })
    })

    describe('ignored folders', () => {
        it('should ignore a file inside an ignored folder, without reading it', async () => {
            const { plugin, cachedRead, read } = createPlugin({ ignoredFolders: ['Archive'] })

            expect(await plugin.shouldFileBeIgnored(createFile('Archive/note.md'))).toBe(true)
            expect(cachedRead).not.toHaveBeenCalled()
            expect(read).not.toHaveBeenCalled()
        })

        it('should not ignore a file outside the ignored folders', async () => {
            const { plugin } = createPlugin({ ignoredFolders: ['Archive'] })

            expect(await plugin.shouldFileBeIgnored(createFile('Notes/note.md'))).toBe(false)
        })

        it('should bypass ignored folders on a forced run', async () => {
            const { plugin } = createPlugin({ ignoredFolders: ['Archive'] })

            expect(await plugin.shouldFileBeIgnored(createFile('Archive/note.md'), true)).toBe(
                false
            )
        })
    })
})

/**
 * Harness for `saveSerializedContent`.
 *
 * The method is the plugin's only writer, so the fake vault is a single mutable
 * string plus an implementation of `Vault.process` that behaves like the real
 * one: it hands the callback the content as it is at write time and stores
 * whatever comes back.
 */
const createWriter = (initialContent: string) => {
    const state = { content: initialContent }

    const process = mock((_file: TFile, fn: (data: string) => string) => {
        state.content = fn(state.content)
        return Promise.resolve(state.content)
    })

    const plugin = Object.create(DataviewSerializerPlugin.prototype) as DataviewSerializerPlugin
    Object.assign(plugin, { app: { vault: { process } } })

    return { plugin, state, process }
}

const writerFile = Object.assign(new TFile(), { path: 'Journal/2026-09-06.md' })

/** Call the private `saveSerializedContent` */
const save = (
    plugin: DataviewSerializerPlugin,
    expectedText: string,
    updatedText: string
): Promise<string> => {
    const method: unknown = Reflect.get(plugin, 'saveSerializedContent')
    if (typeof method !== 'function') {
        throw new Error('saveSerializedContent is missing')
    }
    const saveContent = method as (f: TFile, e: string, u: string) => Promise<string>
    return saveContent.call(plugin, writerFile, expectedText, updatedText)
}

describe('DataviewSerializerPlugin.saveSerializedContent', () => {
    it('should write when the note still holds the content the queries were serialized from', async () => {
        const { plugin, state } = createWriter('before')

        expect(await save(plugin, 'before', 'serialized')).toBe('written')
        expect(state.content).toBe('serialized')
    })

    it('should keep a newer version written while the queries were being serialized', async () => {
        // Templater rendering a note created from a template is the case that
        // motivated this: its output landed between the read and the write, and
        // a plain write replaced the rendered note with the raw template.
        const { plugin, state } = createWriter('rendered by another writer')

        expect(await save(plugin, 'before', 'serialized')).toBe('conflict')
        expect(state.content).toBe('rendered by another writer')
    })

    it('should report a newer version that already holds the serialized text', async () => {
        const { plugin, state } = createWriter('serialized')

        expect(await save(plugin, 'before', 'serialized')).toBe('already-there')
        expect(state.content).toBe('serialized')
    })

    it('should write through the vault under a single lock rather than reading first', async () => {
        const { plugin, process } = createWriter('before')

        await save(plugin, 'before', 'serialized')

        expect(process).toHaveBeenCalledTimes(1)
    })
})

/**
 * Harness for `processFile` and the unresolved FROM reference rule (#88).
 *
 * The vault holds one note, written through a fake `Vault.process`. Dataview
 * is a stub returning a fixed result, so a test can tell "serialized" from
 * "skipped" by whether the note changed and whether Dataview was asked.
 */
interface ProcessHarnessOptions {
    content: string
    existingLinks?: string[]
    existingPaths?: string[]
    queryResult?: string
    skipQueriesWithUnresolvedReferences?: boolean
    /** The notes Dataview has indexed; when absent, the API has no readable index */
    indexedPaths?: string[]
}

const createProcessor = (options: ProcessHarnessOptions) => {
    const state = { content: options.content }
    const existingLinks = options.existingLinks ?? []
    const existingPaths = options.existingPaths ?? []

    const process = mock((_file: TFile, fn: (data: string) => string) => {
        state.content = fn(state.content)
        return Promise.resolve(state.content)
    })
    const tryQueryMarkdown = mock(() => Promise.resolve(options.queryResult ?? '- [[Fresh]]\n'))
    const getFirstLinkpathDest = mock((linkpath: string) =>
        existingLinks.includes(linkpath) ? createFile(`${linkpath}.md`) : null
    )

    // The Dataview API: tests can give it an index afterwards
    const dataviewApi: Record<string, unknown> = {
        tryQueryMarkdown,
        ...(options.indexedPaths
            ? {
                  index: {
                      initialized: true,
                      pages: new Map(options.indexedPaths.map((path) => [path, {}]))
                  }
              }
            : {})
    }

    const plugin = Object.create(DataviewSerializerPlugin.prototype) as DataviewSerializerPlugin
    Object.assign(plugin, {
        app: {
            vault: {
                cachedRead: () => Promise.resolve(state.content),
                process,
                getFiles: () => [createFile('Fresh.md')],
                getAbstractFileByPath: (path: string) =>
                    existingPaths.includes(path) ? createFile(path) : null
            },
            metadataCache: {
                getFileCache: () => ({ frontmatter: undefined }),
                getFirstLinkpathDest
            },
            plugins: { plugins: { dataview: { api: dataviewApi } } }
        },
        settings: {
            ...createDefaultSettings(),
            skipQueriesWithUnresolvedReferences: options.skipQueriesWithUnresolvedReferences ?? true
        },
        nextPossibleUpdates: new Map<string, Date>(),
        filesToIgnoreFileEvents: new Set<string>(),
        isDisabledOnDevice: () => false
    })

    return { plugin, state, process, tryQueryMarkdown, getFirstLinkpathDest, dataviewApi }
}

/**
 * What Obsidian adds to the globals and processFile relies on: String
 * contains(), and window (for its timers)
 */
const installObsidianShims = (): void => {
    if (!('contains' in String.prototype)) {
        Object.defineProperty(String.prototype, 'contains', {
            value: function (this: string, search: string): boolean {
                return this.includes(search)
            },
            configurable: true,
            writable: true
        })
    }
    // `self` is Bun's global object (the same object as `globalThis`)
    if (!('window' in self)) {
        Object.defineProperty(self, 'window', {
            value: self,
            configurable: true,
            writable: true
        })
    }
}

const previousBlock = (query: string): string =>
    `<!-- QueryToSerialize: ${query} -->\n<!-- SerializedQuery: ${query} -->\n- [[Previous]]\n<!-- SerializedQuery END -->\n`

describe('DataviewSerializerPlugin.processFile with unresolved FROM references', () => {
    beforeAll(() => {
        // Obsidian extends String with contains(); processFile schedules a
        // cleanup through window.setTimeout
        const proto = String.prototype as unknown as {
            contains?: (this: string, search: string) => boolean
        }
        proto.contains ??= function (this: string, search: string): boolean {
            return this.includes(search)
        }
        // `self` is Bun's global object (the same object as `globalThis`)
        const scope = self as unknown as { window?: unknown }
        scope.window ??= self
    })

    const goal = createFile('Goals/Teach Organizing (Goal).md')

    it('keeps the previous output when a linked note is missing', async () => {
        const query = 'LIST FROM #type/plan AND [[Teach Organization (Goal)]]'
        const content = `# Plans\n${previousBlock(query)}`
        const { plugin, state, process, tryQueryMarkdown } = createProcessor({ content })

        const result = await plugin.processFile(goal, true)

        expect(state.content).toBe(content)
        expect(process).not.toHaveBeenCalled()
        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(result.skipped).toEqual([
            {
                filePath: goal.path,
                query,
                unresolved: ['[[Teach Organization (Goal)]]']
            }
        ])
    })

    it('writes nothing for a never-serialized query with a missing folder', async () => {
        const content = '<!-- QueryToSerialize: LIST FROM "Gone/Folder" -->\n'
        const { plugin, state } = createProcessor({ content })

        const result = await plugin.processFile(goal, true)

        expect(state.content).toBe(content)
        expect(result.skipped[0]?.unresolved).toEqual(['"Gone/Folder"'])
    })

    it('does not eject a once-and-eject query that was skipped', async () => {
        const content = '<!-- QueryToSerializeOnceAndEject: LIST FROM [[Gone]] -->\n'
        const { plugin, state } = createProcessor({ content })

        await plugin.processFile(goal, true, undefined, true)

        expect(state.content).toBe(content)
    })

    it('skips manual and once queries on manual runs too', async () => {
        const content = [
            '<!-- QueryToSerializeManual: LIST FROM [[Gone]] -->',
            '<!-- QueryToSerializeOnce: LIST FROM "Gone" -->',
            ''
        ].join('\n')
        const { plugin, state, tryQueryMarkdown } = createProcessor({ content })

        const result = await plugin.processFile(goal, true, undefined, true)

        expect(state.content).toBe(content)
        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(result.skipped).toHaveLength(2)
    })

    it('serializes when every positive source resolves', async () => {
        const query = 'LIST FROM [[Goal|g]] AND "Plans" AND "Notes/Index"'
        const { plugin, state, getFirstLinkpathDest } = createProcessor({
            content: previousBlock(query),
            existingLinks: ['Goal'],
            existingPaths: ['Plans', 'Notes/Index.md']
        })

        const result = await plugin.processFile(goal, true)

        expect(result.skipped).toEqual([])
        expect(state.content).toContain('- [[Fresh]]')
        expect(state.content).not.toContain('[[Previous]]')
        expect(getFirstLinkpathDest).toHaveBeenCalledWith('Goal', goal.path)
    })

    it('serializes when only negated sources are missing', async () => {
        const query = 'LIST FROM "Plans" AND !"Archive" AND -[[Gone]]'
        const { plugin, state } = createProcessor({
            content: previousBlock(query),
            existingPaths: ['Plans']
        })

        const result = await plugin.processFile(goal, true)

        expect(result.skipped).toEqual([])
        expect(state.content).toContain('- [[Fresh]]')
    })

    it('keeps the old behavior when the setting is off', async () => {
        const query = 'LIST FROM [[Gone]]'
        const { plugin, state } = createProcessor({
            content: previousBlock(query),
            skipQueriesWithUnresolvedReferences: false
        })

        const result = await plugin.processFile(goal, true)

        expect(result.skipped).toEqual([])
        expect(state.content).toContain('- [[Fresh]]')
    })

    it('only skips the broken query of a note', async () => {
        const broken = 'LIST FROM [[Gone]]'
        const fine = 'LIST FROM [[]]'
        const { plugin, state } = createProcessor({
            content: `${previousBlock(broken)}\n${previousBlock(fine)}`
        })

        const result = await plugin.processFile(goal, true)

        expect(result.skipped.map((s) => s.query)).toEqual([broken])
        expect(state.content).toContain(`${previousBlock(broken)}`)
        expect(state.content).toContain('- [[Fresh]]')
    })
})

describe('DataviewSerializerPlugin.processFile with queries inside code (#91)', () => {
    beforeAll(() => {
        const proto = String.prototype as unknown as {
            contains?: (this: string, search: string) => boolean
        }
        proto.contains ??= function (this: string, search: string): boolean {
            return this.includes(search)
        }
        const scope = self as unknown as { window?: unknown }
        scope.window ??= self
    })

    const docs = createFile('Docs.md')
    const query = 'LIST FROM [[]]'
    const fencedExample = [
        '````markdown',
        `<!-- QueryToSerialize: ${query} -->`,
        `<!-- SerializedQuery: ${query} -->`,
        '- [[Stale example output]]',
        '<!-- SerializedQuery END -->',
        '```dataview',
        'LIST',
        '```',
        '````'
    ].join('\n')
    const inlineExample = `Write \`<!-- QueryToSerialize: ${query} -->\` to add a query.`

    it('serializes the live query and leaves the identical examples untouched', async () => {
        const content = `${fencedExample}\n${inlineExample}\n<!-- QueryToSerialize: ${query} -->\n`
        const { plugin, state, tryQueryMarkdown } = createProcessor({ content })

        await plugin.processFile(docs, true, undefined, true)

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(state.content).toBe(
            `${fencedExample}\n${inlineExample}\n<!-- QueryToSerialize: ${query} -->\n<!-- SerializedQuery: ${query} -->\n- [[Fresh]]\n\n<!-- SerializedQuery END -->\n`
        )
    })

    it('updates the live block, not the example block written before it', async () => {
        const content = `${fencedExample}\n${previousBlock(query)}`
        const { plugin, state } = createProcessor({ content })

        await plugin.processFile(docs, true, undefined, true)

        expect(state.content).toBe(
            `${fencedExample}\n${previousBlock(query).replace('- [[Previous]]', '- [[Fresh]]\n')}`
        )
    })

    it('does nothing for a note whose queries are all examples', async () => {
        const content = `${fencedExample}\n${inlineExample}\n`
        const { plugin, state, process, tryQueryMarkdown } = createProcessor({ content })

        await plugin.processFile(docs, true, undefined, true)

        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(process).not.toHaveBeenCalled()
        expect(state.content).toBe(content)
    })
})

describe('DataviewSerializerPlugin after Dataview reloads', () => {
    it('queries the Dataview API loaded now, not the one it started with', async () => {
        const { plugin, state, tryQueryMarkdown } = createProcessor({
            content: '<!-- QueryToSerialize: LIST -->\n'
        })
        await plugin.processFile(createFile('Docs.md'), true, undefined, true)
        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)

        // Disabling and re-enabling Dataview registers a new API object; the
        // previous one keeps answering from an index that no longer updates.
        const reloaded = mock(() => Promise.resolve('- [[Reloaded]]\n'))
        Object.assign(plugin.app, {
            plugins: { plugins: { dataview: { api: { tryQueryMarkdown: reloaded } } } }
        })
        await plugin.processFile(createFile('Docs.md'), true, undefined, true)

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(reloaded).toHaveBeenCalledTimes(1)
        expect(state.content).toBe(
            '<!-- QueryToSerialize: LIST -->\n<!-- SerializedQuery: LIST -->\n- [[Reloaded]]\n\n<!-- SerializedQuery END -->\n'
        )
    })

    it('leaves notes untouched while Dataview is disabled', async () => {
        const content = '<!-- QueryToSerialize: LIST -->\n'
        const { plugin, state, process } = createProcessor({ content })
        Object.assign(plugin.app, { plugins: { plugins: {} } })

        const result = await plugin.processFile(createFile('Docs.md'), true, undefined, true)

        expect(result.errors).toEqual([])
        expect(process).not.toHaveBeenCalled()
        expect(state.content).toBe(content)
    })
})

/**
 * Harness for the vault event handlers that drive forced updates.
 *
 * `onLayoutReady` runs its callback at once and `vault.on` records each
 * handler, so a test fires `modify` and `rename` the way Obsidian does.
 * `scheduleForcedUpdate` is replaced so the forced update starts at once and
 * can be awaited; `processFile` records which notes were re-serialized.
 */
const createForcedUpdateHarness = (settings: {
    foldersToForceUpdate: string[]
    forceUpdateTriggers?: string[]
}) => {
    const handlers = new Map<string, (file: TFile, oldPath?: string) => void>()
    const files = ['Weeks/2030-12-30.md', 'Weeks/Recurring.md', 'Notes/Other.md'].map(createFile)
    const processed: string[] = []

    const plugin = Object.create(DataviewSerializerPlugin.prototype) as DataviewSerializerPlugin
    Object.assign(plugin, {
        app: {
            workspace: { onLayoutReady: (callback: () => void) => callback() },
            vault: {
                on: (name: string, handler: (file: TFile, oldPath?: string) => void) => {
                    handlers.set(name, handler)
                    return { name }
                },
                getMarkdownFiles: () => files
            },
            metadataCache: { on: (name: string) => ({ name }) }
        },
        settings: { ...createDefaultSettings(), showErrorNotifications: false, ...settings },
        filesToIgnoreFileEvents: new Set<string>(),
        recentlyUpdatedFiles: new Set<TFile>(),
        indexWaitList: new IndexWaitList<TFile>(),
        registerEvent: () => {},
        scheduleUpdate: () => {},
        processFile: (file: TFile) => {
            processed.push(file.path)
            return Promise.resolve({ filePath: file.path, errors: [], skipped: [] })
        }
    })
    let forcedUpdate: Promise<void> = Promise.resolve()
    Object.assign(plugin, {
        scheduleForcedUpdate: () => {
            forcedUpdate = plugin.processForceUpdateFiles()
        }
    })
    plugin.setupEventHandlers()

    const fire = async (event: string, path: string, oldPath?: string): Promise<string[]> => {
        processed.length = 0
        forcedUpdate = Promise.resolve()
        handlers.get(event)!(createFile(path), oldPath)
        await forcedUpdate
        return [...processed]
    }

    return {
        modify: (path: string) => fire('modify', path),
        rename: (path: string, oldPath: string) => fire('rename', path, oldPath)
    }
}

describe('DataviewSerializerPlugin forced updates', () => {
    it('re-serializes forced folders after a change to any note when no trigger is set', async () => {
        const { modify } = createForcedUpdateHarness({ foldersToForceUpdate: ['Weeks/'] })

        expect(await modify('Notes/Other.md')).toEqual([
            'Weeks/2030-12-30.md',
            'Weeks/Recurring.md'
        ])
    })

    it('skips forced folders when the changed note is not a trigger', async () => {
        const { modify } = createForcedUpdateHarness({
            foldersToForceUpdate: ['Weeks/'],
            forceUpdateTriggers: ['Weeks/Recurring.md']
        })

        expect(await modify('Notes/Other.md')).toEqual([])
        expect(await modify('Weeks/2030-12-30.md')).toEqual([])
    })

    it('re-serializes forced folders when a trigger note changes', async () => {
        const { modify } = createForcedUpdateHarness({
            foldersToForceUpdate: ['Weeks/'],
            forceUpdateTriggers: ['Weeks/Recurring.md']
        })

        expect(await modify('Weeks/Recurring.md')).toEqual([
            'Weeks/2030-12-30.md',
            'Weeks/Recurring.md'
        ])
    })

    for (const trigger of ['Notes/', 'Notes']) {
        it(`treats the trigger '${trigger}' as a folder`, async () => {
            const { modify } = createForcedUpdateHarness({
                foldersToForceUpdate: ['Weeks/'],
                forceUpdateTriggers: [trigger]
            })

            expect(await modify('Notes/Other.md')).toEqual([
                'Weeks/2030-12-30.md',
                'Weeks/Recurring.md'
            ])
            expect(await modify('Notes-archive/Other.md')).toEqual([])
        })
    }

    it('resolves date placeholders in triggers', async () => {
        const { modify } = createForcedUpdateHarness({
            foldersToForceUpdate: ['Weeks/'],
            forceUpdateTriggers: ['Notes/{{year}}/']
        })

        expect(await modify(`Notes/${new Date().getFullYear()}/Other.md`)).toEqual([
            'Weeks/2030-12-30.md',
            'Weeks/Recurring.md'
        ])
        expect(await modify('Notes/1999/Other.md')).toEqual([])
    })

    it('re-serializes forced folders when a trigger note is moved away', async () => {
        const { rename } = createForcedUpdateHarness({
            foldersToForceUpdate: ['Weeks/'],
            forceUpdateTriggers: ['Weeks/Recurring.md']
        })

        expect(await rename('Archive/Recurring.md', 'Weeks/Recurring.md')).toEqual([
            'Weeks/2030-12-30.md',
            'Weeks/Recurring.md'
        ])
        expect(await rename('Notes/Renamed.md', 'Notes/Other.md')).toEqual([])
    })
})

describe('DataviewSerializerPlugin.processFile before Dataview indexed the note (#103)', () => {
    beforeAll(installObsidianShims)

    const person = createFile('People/Jane Doe.md')
    const thisQuery = 'LIST FROM #type/media WHERE contains(cast, this.file.name)'

    it('keeps the previous output of a query reading `this` while the note is not indexed', async () => {
        const content = `# Jane\n${previousBlock(thisQuery)}`
        const { plugin, state, process, tryQueryMarkdown } = createProcessor({
            content,
            indexedPaths: ['Other.md']
        })

        const result = await plugin.processFile(person, true)

        expect(state.content).toBe(content)
        expect(process).not.toHaveBeenCalled()
        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(result.awaitingIndex).toBe(true)
        expect(result.errors).toEqual([])
    })

    it('writes nothing for a never-serialized query reading `this`', async () => {
        const content = `# Jane\n<!-- QueryToSerialize: ${thisQuery} -->\n`
        const { plugin, state, tryQueryMarkdown } = createProcessor({ content, indexedPaths: [] })

        await plugin.processFile(person, true)

        expect(state.content).toBe(content)
        expect(tryQueryMarkdown).not.toHaveBeenCalled()
    })

    it('runs the query once Dataview has indexed the note', async () => {
        const content = `# Jane\n${previousBlock(thisQuery)}`
        const { plugin, tryQueryMarkdown } = createProcessor({
            content,
            indexedPaths: [person.path]
        })

        const result = await plugin.processFile(person, true)

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(result.awaitingIndex).toBeUndefined()
    })

    it('runs queries that do not read `this` while the note is not indexed', async () => {
        const query = 'LIST FROM #type/quote AND [[]] SORT file.name ASC'
        const { plugin, tryQueryMarkdown } = createProcessor({
            content: `# Jane\n${previousBlock(query)}`,
            indexedPaths: []
        })

        const result = await plugin.processFile(person, true)

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(result.awaitingIndex).toBeUndefined()
    })

    it('runs every query with a Dataview whose index it cannot read', async () => {
        const { plugin, tryQueryMarkdown } = createProcessor({
            content: `# Jane\n${previousBlock(thisQuery)}`
        })

        await plugin.processFile(person, true)

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
    })

    it('applies the same rule to an inline query', async () => {
        const content = 'Name: <!-- IQ: =this.file.name -->Old<!-- /IQ -->'
        const { plugin, state } = createProcessor({ content, indexedPaths: [] })

        const result = await plugin.processFile(person, true)

        expect(state.content).toBe(content)
        expect(result.awaitingIndex).toBe(true)
    })
})

describe('DataviewSerializerPlugin automatic updates wait for the Dataview index (#103)', () => {
    beforeAll(installObsidianShims)

    const thisQuery = 'LIST FROM #type/media WHERE contains(cast, this.file.name)'
    const otherQuery = 'LIST FROM #type/quote AND [[]]'
    const fresh = (query: string): string =>
        `<!-- QueryToSerialize: ${query} -->\n<!-- SerializedQuery: ${query} -->\n- [[Fresh]]\n\n<!-- SerializedQuery END -->\n`

    /**
     * A plugin whose automatic queue runs the real processing of one note,
     * with a Dataview index the test controls
     */
    const createQueue = (content: string, options: { ignoredFolders?: string[] } = {}) => {
        const note = Object.assign(createFile('People/Jane Doe.md'), {
            stat: { mtime: 1000, ctime: 0, size: 0 }
        })
        const harness = createProcessor({ content })
        const { plugin } = harness
        const pages = new Map<string, unknown>()
        const reload = mock((_file: TFile) => Promise.resolve())
        const clock = { now: 0 }
        const scheduleUpdate = mock(() => {})
        harness.dataviewApi['index'] = { initialized: true, pages, reload }
        Object.assign(plugin.app.vault, {
            getAbstractFileByPath: (path: string) => (path === note.path ? note : null)
        })
        Object.assign(plugin, {
            settings: { ...plugin.settings, ignoredFolders: options.ignoredFolders ?? [] },
            recentlyUpdatedFiles: new Set(),
            indexWaitList: new IndexWaitList<TFile>(() => clock.now),
            scheduleUpdate,
            scheduleIndexWaitFallback: () => {}
        })
        /** Dataview indexes the note at its saved version */
        const index = (): void => {
            pages.set(note.path, { mtime: note.stat.mtime })
        }
        /** A file event, then the debounce */
        const event = async (): Promise<void> => {
            plugin.recentlyUpdatedFiles.add(note)
            await plugin.processRecentlyUpdatedFiles()
        }
        /** The debounce runs what is queued */
        const flush = async (): Promise<void> => {
            await plugin.processRecentlyUpdatedFiles()
        }
        return { ...harness, note, index, event, flush, reload, clock, scheduleUpdate }
    }

    it('does not run the queries of a note Dataview has not indexed', async () => {
        const content = previousBlock(thisQuery)
        const { plugin, state, tryQueryMarkdown, event, note } = createQueue(content)

        await event()

        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(state.content).toBe(content)
        expect(plugin.indexWaitList.has(note.path)).toBe(true)
    })

    it('runs them once Dataview reports the note', async () => {
        const { plugin, state, tryQueryMarkdown, event, index, flush, note, scheduleUpdate } =
            createQueue(previousBlock(thisQuery))
        await event()

        index()
        plugin.onDataviewMetadataChange('update', note)
        expect(scheduleUpdate).toHaveBeenCalled()
        await flush()

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(state.content).toBe(fresh(thisQuery))
        expect(plugin.indexWaitList.has(note.path)).toBe(false)
    })

    it('ignores a Dataview event while Dataview still has no page for the note', async () => {
        const { plugin, event, note, scheduleUpdate } = createQueue(previousBlock(thisQuery))
        await event()

        plugin.onDataviewMetadataChange('update', note)

        expect(scheduleUpdate).not.toHaveBeenCalled()
        expect(plugin.indexWaitList.has(note.path)).toBe(true)
    })

    it('forgets a waiting note that Dataview dropped', async () => {
        const { plugin, event, note, scheduleUpdate } = createQueue(previousBlock(thisQuery))
        await event()

        plugin.onDataviewMetadataChange('delete', note)

        expect(scheduleUpdate).not.toHaveBeenCalled()
        expect(plugin.indexWaitList.has(note.path)).toBe(false)
    })

    it('queues every waiting note when Dataview finishes its first index', async () => {
        const { plugin, event, scheduleUpdate } = createQueue(previousBlock(thisQuery))
        await event()

        plugin.onDataviewIndexReady()

        expect(plugin.recentlyUpdatedFiles.size).toBe(1)
        expect(scheduleUpdate).toHaveBeenCalled()
        expect(plugin.indexWaitList.size).toBe(0)
    })

    it('after the fallback, runs the other queries, keeps waiting for `this`, and is not stopped by the cooldown', async () => {
        const content = `${previousBlock(otherQuery)}\n${previousBlock(thisQuery)}`
        const { plugin, state, tryQueryMarkdown, event, flush, index, note, reload, clock } =
            createQueue(content)
        await event()

        // Dataview never reports the note: the fallback processes it anyway
        clock.now = INDEX_WAIT_FALLBACK_MS
        plugin.retryExpiredIndexWaits()
        await flush()

        expect(tryQueryMarkdown).toHaveBeenCalledTimes(1)
        expect(state.content).toBe(`${fresh(otherQuery)}\n${previousBlock(thisQuery)}`)
        // That write started the cooldown, Dataview was asked to index the note
        expect(plugin.nextPossibleUpdates.has(note.path)).toBe(true)
        expect(reload).toHaveBeenCalledTimes(1)
        expect(plugin.indexWaitList.has(note.path)).toBe(true)

        // Dataview indexes it: the retry is not throttled by the cooldown
        index()
        plugin.onDataviewMetadataChange('update', note)
        await flush()

        expect(state.content).toBe(`${fresh(otherQuery)}\n${fresh(thisQuery)}`)
        expect(plugin.indexWaitList.has(note.path)).toBe(false)
    })

    it('processes a note Dataview has indexed without waiting', async () => {
        const { plugin, state, event, index, note } = createQueue(previousBlock(thisQuery))
        index()

        await event()

        expect(state.content).toBe(fresh(thisQuery))
        expect(plugin.indexWaitList.has(note.path)).toBe(false)
    })

    it('does not make an excluded note wait', async () => {
        const { plugin, tryQueryMarkdown, event, note } = createQueue(previousBlock(thisQuery), {
            ignoredFolders: ['People/']
        })

        await event()

        expect(tryQueryMarkdown).not.toHaveBeenCalled()
        expect(plugin.indexWaitList.has(note.path)).toBe(false)
    })

    it('forgets a waiting note that was deleted when its wait ends', async () => {
        const { plugin, event, clock, scheduleUpdate } = createQueue(previousBlock(thisQuery))
        await event()
        Object.assign(plugin.app.vault, { getAbstractFileByPath: () => null })

        clock.now = INDEX_WAIT_FALLBACK_MS
        plugin.retryExpiredIndexWaits()

        expect(plugin.indexWaitList.size).toBe(0)
        expect(scheduleUpdate).not.toHaveBeenCalled()
    })

    it('arms the fallback timer only while automatic updates are on', async () => {
        const { plugin, event } = createQueue(previousBlock(thisQuery))
        await event()
        // The real method, not the harness stub
        const arm = (): void =>
            DataviewSerializerPlugin.prototype['scheduleIndexWaitFallback'].call(plugin)

        Object.assign(plugin, { indexWaitTimer: null, modifyEventRef: null })
        arm()
        expect(plugin['indexWaitTimer']).toBeNull()

        Object.assign(plugin, { modifyEventRef: { name: 'modify' } })
        arm()
        expect(plugin['indexWaitTimer']).not.toBeNull()
        plugin['clearIndexWaitFallback']()
        expect(plugin['indexWaitTimer']).toBeNull()
    })

    it('keeps a once-and-eject query reading `this` while the note is not indexed', async () => {
        const content = `<!-- QueryToSerializeOnceAndEject: ${thisQuery} -->\n`
        const { plugin, state, note } = createQueue(content)

        const result = await plugin.processFile(note, true)

        expect(state.content).toBe(content)
        expect(result.awaitingIndex).toBe(true)
    })
})
