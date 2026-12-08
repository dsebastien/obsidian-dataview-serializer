import { describe, expect, it } from 'bun:test'
import {
    INDEX_DEFERRAL_RELOAD_FROM,
    MAX_INDEX_DEFERRALS,
    nextDeferral,
    planIndexDeferrals,
    type DeferralDecision
} from './index-deferral'

const file = (path: string) => ({ path })

describe('nextDeferral', () => {
    it('defers, then asks for a re-index, then gives up after the cap', () => {
        const deferrals = new Map<string, number>()
        const decisions = Array.from({ length: MAX_INDEX_DEFERRALS + 1 }, () =>
            nextDeferral('A.md', deferrals)
        )

        expect(decisions.slice(0, INDEX_DEFERRAL_RELOAD_FROM - 1)).toEqual(
            Array<DeferralDecision>(INDEX_DEFERRAL_RELOAD_FROM - 1).fill('defer')
        )
        expect(decisions.slice(INDEX_DEFERRAL_RELOAD_FROM - 1, MAX_INDEX_DEFERRALS)).toEqual(
            Array<DeferralDecision>(MAX_INDEX_DEFERRALS - INDEX_DEFERRAL_RELOAD_FROM + 1).fill(
                'defer-and-reindex'
            )
        )
        expect(decisions[MAX_INDEX_DEFERRALS]).toBe('give-up')
    })

    it('forgets a note it gave up on, so a later event starts over', () => {
        const deferrals = new Map<string, number>([['A.md', MAX_INDEX_DEFERRALS]])

        expect(nextDeferral('A.md', deferrals)).toBe('give-up')
        expect(deferrals.has('A.md')).toBe(false)
        expect(nextDeferral('A.md', deferrals)).toBe('defer')
    })

    it('counts each note on its own', () => {
        const deferrals = new Map<string, number>()
        nextDeferral('A.md', deferrals)
        nextDeferral('A.md', deferrals)

        expect(nextDeferral('B.md', deferrals)).toBe('defer')
        expect(deferrals.get('A.md')).toBe(2)
        expect(deferrals.get('B.md')).toBe(1)
    })
})

describe('planIndexDeferrals', () => {
    it('processes the notes Dataview has indexed and defers the others', () => {
        const deferrals = new Map<string, number>()
        const a = file('A.md')
        const b = file('B.md')

        const plan = planIndexDeferrals([a, b], new Set(['B.md']), deferrals)

        expect(plan.process).toEqual([a])
        expect(plan.defer).toEqual([b])
        expect(plan.reindex).toEqual([])
        expect(plan.givenUp).toEqual([])
        expect(deferrals.get('B.md')).toBe(1)
    })

    it('asks for a re-index from the second deferral', () => {
        const deferrals = new Map<string, number>([['A.md', INDEX_DEFERRAL_RELOAD_FROM - 1]])
        const a = file('A.md')

        const plan = planIndexDeferrals([a], new Set(['A.md']), deferrals)

        expect(plan.defer).toEqual([a])
        expect(plan.reindex).toEqual([a])
    })

    it('processes a note anyway once deferred too often', () => {
        const deferrals = new Map<string, number>([['A.md', MAX_INDEX_DEFERRALS]])
        const a = file('A.md')

        const plan = planIndexDeferrals([a], new Set(['A.md']), deferrals)

        expect(plan.process).toEqual([a])
        expect(plan.givenUp).toEqual([a])
        expect(plan.defer).toEqual([])
    })

    it('keeps the count of a note processed now (cleared only after its run)', () => {
        const deferrals = new Map<string, number>([['A.md', 3]])

        planIndexDeferrals([file('A.md')], new Set(), deferrals)

        expect(deferrals.get('A.md')).toBe(3)
    })

    it('does nothing with an empty batch', () => {
        expect(planIndexDeferrals([], new Set(['A.md']), new Map())).toEqual({
            process: [],
            defer: [],
            reindex: [],
            givenUp: []
        })
    })
})
