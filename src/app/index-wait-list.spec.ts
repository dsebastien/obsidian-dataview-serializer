import { describe, expect, it } from 'bun:test'
import {
    INDEX_WAIT_FALLBACK_MS,
    IndexWaitList,
    MAX_NOTES_WAITING_FOR_INDEX
} from './index-wait-list'

const file = (path: string) => ({ path })

const createList = () => {
    const clock = { now: 0 }
    const list = new IndexWaitList<{ path: string }>(() => clock.now)
    return { list, clock }
}

describe('IndexWaitList', () => {
    it('makes a note wait the first time Dataview is behind on it', () => {
        const { list } = createList()

        expect(list.shouldWait(file('A.md'))).toBe(true)
        expect(list.has('A.md')).toBe(true)
    })

    it('keeps it waiting until the fallback delay is over, then lets it through', () => {
        const { list, clock } = createList()
        list.shouldWait(file('A.md'))

        clock.now = INDEX_WAIT_FALLBACK_MS - 1
        expect(list.shouldWait(file('A.md'))).toBe(true)
        expect(list.expired()).toEqual([])

        clock.now = INDEX_WAIT_FALLBACK_MS
        expect(list.expired()).toEqual([file('A.md')])
        expect(list.shouldWait(file('A.md'))).toBe(false)
        // The fallback ran: no timer left for it
        expect(list.expired()).toEqual([])
        expect(list.nextDeadline()).toBeNull()
    })

    it('forgets a note after a run that did not wait for the index', () => {
        const { list } = createList()
        list.shouldWait(file('A.md'))

        list.afterRun(file('A.md'), false)

        expect(list.has('A.md')).toBe(false)
    })

    it('keeps a note whose run skipped a query reading `this`, for Dataview events only', () => {
        const { list, clock } = createList()
        list.shouldWait(file('A.md'))
        clock.now = INDEX_WAIT_FALLBACK_MS
        list.shouldWait(file('A.md'))

        list.afterRun(file('A.md'), true)

        expect(list.has('A.md')).toBe(true)
        expect(list.nextDeadline()).toBeNull()
        // A new event lets it through at once (no new wait, no loop)
        expect(list.shouldWait(file('A.md'))).toBe(false)
    })

    it('gives a note that was not waiting one fallback when its run found no page', () => {
        const { list, clock } = createList()

        list.afterRun(file('A.md'), true)

        expect(list.nextDeadline()).toBe(INDEX_WAIT_FALLBACK_MS)
        clock.now = INDEX_WAIT_FALLBACK_MS
        expect(list.expired()).toEqual([file('A.md')])
    })

    it('hands a note back when Dataview indexed it', () => {
        const { list } = createList()
        const a = file('A.md')
        list.shouldWait(a)

        expect(list.take('A.md')).toBe(a)
        expect(list.has('A.md')).toBe(false)
        expect(list.take('A.md')).toBeUndefined()
    })

    it('hands every note back when Dataview finished indexing', () => {
        const { list } = createList()
        list.shouldWait(file('A.md'))
        list.shouldWait(file('B.md'))

        expect(list.takeAll().map((entry) => entry.path)).toEqual(['A.md', 'B.md'])
        expect(list.size).toBe(0)
    })

    it('gives the earliest deadline', () => {
        const { list, clock } = createList()
        list.shouldWait(file('A.md'))
        clock.now = 300
        list.shouldWait(file('B.md'))

        expect(list.nextDeadline()).toBe(INDEX_WAIT_FALLBACK_MS)
        list.forget('A.md')
        expect(list.nextDeadline()).toBe(300 + INDEX_WAIT_FALLBACK_MS)
    })

    it('forgets the oldest notes beyond its limit', () => {
        const { list } = createList()
        for (let i = 0; i <= MAX_NOTES_WAITING_FOR_INDEX; i++) {
            list.shouldWait(file(`${i}.md`))
        }

        expect(list.size).toBe(MAX_NOTES_WAITING_FOR_INDEX)
        expect(list.has('0.md')).toBe(false)
        expect(list.has(`${MAX_NOTES_WAITING_FOR_INDEX}.md`)).toBe(true)
    })
})
