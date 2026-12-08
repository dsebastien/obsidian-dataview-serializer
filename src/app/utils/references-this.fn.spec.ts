import { describe, expect, it } from 'bun:test'
import { referencesThis } from './references-this.fn'

describe('referencesThis', () => {
    it('finds a field of this', () => {
        expect(referencesThis('LIST FROM #type/media WHERE contains(cast, this.file.name)')).toBe(
            true
        )
        expect(referencesThis('TABLE status WHERE date = this.date')).toBe(true)
    })

    it('finds a bare this', () => {
        expect(referencesThis('LIST WHERE contains(file.outlinks, this.file.link)')).toBe(true)
        expect(referencesThis('LIST WHERE parent = this')).toBe(true)
        expect(referencesThis('this.file.name')).toBe(true)
        expect(referencesThis('LIST WHERE x = this["field"]')).toBe(true)
    })

    it('finds this at the start of an inline expression', () => {
        expect(referencesThis('this.file.mtime')).toBe(true)
    })

    it('ignores this inside a string', () => {
        expect(referencesThis('LIST WHERE title = "this one"')).toBe(false)
        expect(referencesThis('LIST FROM "this/folder"')).toBe(false)
        expect(referencesThis('LIST WHERE title = "a \\"this\\" b"')).toBe(false)
    })

    it('ignores this inside a link or a tag', () => {
        expect(referencesThis('LIST FROM [[this]]')).toBe(false)
        expect(referencesThis('LIST FROM #this')).toBe(false)
        expect(referencesThis('LIST FROM #tags/this')).toBe(false)
    })

    it('ignores longer names and fields named this', () => {
        expect(referencesThis('LIST WHERE thistle = 1')).toBe(false)
        expect(referencesThis('LIST WHERE file.this = 1')).toBe(false)
        expect(referencesThis('LIST WHERE is_this = 1')).toBe(false)
        expect(referencesThis('LIST WHERE is-this = 1')).toBe(false)
        expect(referencesThis('LIST WHERE this-x = 1')).toBe(false)
        expect(referencesThis('LIST WHERE éthis = 1')).toBe(false)
        expect(referencesThis('LIST WHERE !this.done')).toBe(true)
        expect(referencesThis('LIST WHERE x > -this.min')).toBe(true)
        expect(referencesThis('LIST WHERE x>-this.min')).toBe(true)
    })

    it('ignores the current-note link [[]]', () => {
        expect(referencesThis('LIST FROM #type/quote AND [[]] SORT file.name ASC')).toBe(false)
    })

    it('still finds this next to a string or a link', () => {
        expect(referencesThis('LIST FROM [[]] WHERE this.status = "done"')).toBe(true)
    })
})
