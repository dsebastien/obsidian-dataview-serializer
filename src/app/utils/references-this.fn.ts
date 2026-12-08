/**
 * Whether a DQL query (or inline expression) reads the page of its own note
 * through `this` (`this.file.name`, `this.status`, a bare `this`).
 *
 * Dataview answers `this` from its index: until it has indexed the note,
 * `this` is an empty page and every `this.<field>` is null, so a filter such as
 * `contains(cast, this.file.name)` can match every note of the vault.
 *
 * `this` inside a string (`"this"`), a link (`[[this]]`), a tag (`#this`) or
 * as part of a longer name (`thistle`, `is-this`, `file.this`) does not count.
 * `[[]]` does not count either: Dataview resolves it from the note's path.
 *
 * Pure: no Obsidian API, so it can be unit tested in isolation.
 */
export const referencesThis = (query: string): boolean => {
    const withoutLiterals = query
        // Strings, with backslash escapes
        .replace(/"(?:[^"\\]|\\.)*"/g, ' ')
        // Links and embeds
        .replace(/!?\[\[[^\]]*\]\]/g, ' ')
        // Tags
        .replace(/#[^\s,()[\]"]+/g, ' ')
    // Dataview names can hold letters of any script, digits, `_` and `-`;
    // a `-` with no name character before it is a minus sign (`-this.min`)
    return /(?:^|[^\p{L}\p{N}_.$-]|(?<![\p{L}\p{N}_])-)this(?![\p{L}\p{N}_$-])/u.test(
        withoutLiterals
    )
}
