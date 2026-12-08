---
title: Usage
nav_order: 2
---

# Usage

This plugin automatically serializes configured Dataview queries present in your notes. Queries are re-serialized shortly after you stop editing, not on every keystroke. See [Update timing](#update-timing) for the delays involved and why each one is there.

The following files are automatically ignored by the plugin:
- Non-markdown files
- Empty files
- Excalidraw files
- Canvas.md files
- Files in folders configured as "Folders to ignore"
- Files whose frontmatter contains `dataview_serializer_ignore: true` (see [Ignoring a specific note](#ignoring-a-specific-note))

## Ignoring a specific note

To make the plugin skip a single note entirely (no queries in it will be serialized, even via manual commands), add the `dataview_serializer_ignore` property to its frontmatter:

```yaml
---
dataview_serializer_ignore: true
---
```

Any truthy value works (`true`, `yes`, `y`, `1`, `on`, or any non-empty string that isn't `false`/`no`/`n`/`0`/`off`). To re-enable processing, set the value to `false` or remove the property.

The queries need to be wrapped in a very specific structure for the plugin to recognize them. There are three query types available, each with different update behavior:

| Syntax | Behavior |
|--------|----------|
| `<!-- QueryToSerialize: <query> -->` | Automatic updates (default) |
| `<!-- QueryToSerializeManual: <query> -->` | Manual-only updates |
| `<!-- QueryToSerializeOnce: <query> -->` | Write-once (never auto-updates after first serialization) |
| `<!-- QueryToSerializeOnceAndEject: <query> -->` | Write-once and eject (serializes once, then removes all tags leaving only the output) |

Those tags are HTML comments, which are supported by Markdown, and Obsidian. Those are only visible in the source view, meaning that they disappear in the Reading mode. Moreover, the "code" that is within HTML comments is not interpreted by Obsidian. This means that even if you use a tag within a query, it won't be seen by Obsidian as an actual tag.

Here's an example query:

```
<!-- QueryToSerialize: LIST FROM #quotes WHERE public_note = true SORT file.name ASC -->
```

You can also write multi-line queries for better readability:

```
<!-- QueryToSerialize: LIST
FROM #quotes
WHERE public_note = true
SORT file.name ASC -->
```

Multi-line queries are normalized to a single line in the serialized output marker, but the original multi-line format is preserved in the query definition.

If the above line is present in one of your notes, this plugin will detect it, and will replace it by the following:

```
<!-- QueryToSerialize: LIST FROM #quotes WHERE public_note = true SORT file.name ASC -->
<!-- SerializedQuery: LIST FROM #quotes WHERE public_note = true SORT file.name ASC -->
- [[20 years from now, the only people who will remember that you worked late are your kids]]
- [[A beautiful book is a victory won in all the battlefields of human thought.md|A beautiful book is a victory won in all the battlefields of human thought]]
- [[A busy mind accelerates the perceived passage of time. Buy more time by cultivating peace of mind]]
...
<!-- SerializedQuery: END -->
```

As you can see above, the result of the query gets added as Markdown below the query. Notice that the serialized version is surrounded by `<!-- SerializedQuery: <query> -->` and `<!-- SerializedQuery END -->`. Those allow the plugin to know what to replace. They should not be removed.

Whenever you update that note, the query will be executed and serialized, replacing the previous serialized version.

Note that a single note can include multiple queries. As soon as a file is modified, this plugin reads it and tries to locate queries to serialize. It starts by removing all the serialized queries, recognized by the `<!--SerializedQuery: END -->`line. Then, it serializes all the found queries to Markdown and saves the file again.

## Update timing

The plugin does not serialize on every keystroke. Three separate delays sit between "a file changed" and "the file gets rewritten", and each exists for a different reason.

| Delay | Value | What it covers |
| --- | --- | --- |
| Event debounce | 500 ms | Regular updates after a file is created, modified, or renamed |
| Force-update debounce | 10 seconds | Re-serializing the folders listed in **Folders to force update** |
| Per-file cooldown | 5 seconds | Minimum time before the same file is allowed to be serialized again |

Optionally, a timer can also re-serialize every file in scope every X minutes (5 minimum, 30 by default), so index notes stay current even when nothing touches them. It is off by default and set per device. See [Periodic full serialization](configuration.md#periodic-full-serialization).

### Why the 500 ms event debounce exists

Obsidian fires `modify` events constantly: every autosave while you type, every write from a sync tool, every change made by another plugin. Serializing on each of those would mean reading the file, running Dataview, and rewriting the file dozens of times a minute, in the middle of your edit.

Instead, changed files pile up in a list and the countdown restarts every time a new event arrives. Once 500 ms pass with nothing new happening, the whole batch is processed at once, five files in parallel. So the rewrite lands just after you stop typing, and a file that changed ten times in two seconds is serialized once instead of ten times.

### Waiting for Dataview to index the note

Dataview indexes a note shortly after it is saved. A file event can reach the plugin first, especially for a note created or rewritten outside the editor (a script, a sync tool, another application). A query that reads its own note through `this` would then see an empty page: `this.file.name` is null, and a filter such as `contains(cast, this.file.name)` can match every note of your vault.

So automatic updates wait for Dataview. A note that Dataview has not indexed at its saved version is left aside, and serialized as soon as Dataview reports that it indexed it. If Dataview never reports it within ten seconds, the note is serialized anyway.

Even then, and for every kind of run (commands, refresh buttons, schedules), a query that uses `this` is not run while Dataview has no page for its note at all: it keeps its previous output, and a query never serialized stays empty. The plugin asks Dataview to index the note and serializes it once Dataview has. Queries that do not use `this` run as usual. `FROM [[]]` does not count as `this`: Dataview resolves it from the note's path. The "Scan and serialize Dataview queries in current file" command tells you when it had to leave such a query for later.

### Why the force-update debounce is longer

**Folders to force update** re-processes your index and dashboard notes whenever _anything_ in the vault changes. That is a much bigger hammer: one edit anywhere can trigger work across every dashboard you own.

So those runs wait for ten seconds of quiet instead of half a second. Bulk operations then cost you a single dashboard rebuild rather than hundreds: a sync pulling down 200 notes, a folder rename cascading through links, or another plugin rewriting frontmatter across your vault.

### Why the per-file cooldown exists

The plugin rewrites files. Rewriting a file fires a `modify` event. That event would schedule another serialization of the same file, which would rewrite it again. Left alone, that is an infinite loop.

Two guards prevent it. The plugin ignores the `modify` event triggered by its own write, and it refuses to serialize the same file twice within five seconds. The cooldown is the safety net for the cases the first guard misses, such as a sync tool writing the file back a moment later, or another plugin reacting to the change.

Manual runs skip the cooldown entirely. The commands and the inline refresh button always serialize immediately, so you never have to wait to see a result.

## Per-Query Update Control

You can control when individual queries are updated by using different query syntaxes. This allows you to mix automatic and manual queries in the same file.

### Automatic Updates (Default)

```
<!-- QueryToSerialize: LIST FROM #project -->
```

This is the standard behavior. The query is automatically re-serialized whenever the file is modified.

### Manual-Only Updates

```
<!-- QueryToSerializeManual: LIST FROM #archive -->
```

Manual queries are **skipped during automatic updates**, including the periodic full serialization timer. They will only be updated when you:
- Use the "Scan and serialize all Dataview queries" command
- Use the "Scan and serialize Dataview queries in current file" command
- Click the inline refresh button next to the query

This is useful for queries that are expensive to run or that you only want to update occasionally.

### Write-Once Updates

```
<!-- QueryToSerializeOnce: TABLE file.ctime FROM "Templates" -->
```

Write-once queries are serialized **only once**. After the first serialization, they will never be automatically updated again. Like manual queries, you can still force an update using commands or the refresh button.

This is useful for:
- Capturing a snapshot of data at a specific point in time
- Queries where you want the initial result preserved
- Reducing processing overhead for static content

### Write-Once and Eject Updates

```
<!-- QueryToSerializeOnceAndEject: LIST FROM #daily-notes LIMIT 5 -->
```

Write-once-and-eject queries are serialized **only once**, and then all surrounding tags are removed, leaving only the serialized output. After ejection, the query definition is gone, so it can never be updated again.

Before ejection:
```
<!-- QueryToSerializeOnceAndEject: LIST FROM #daily-notes LIMIT 5 -->
```

After ejection:
```
- [[2024-01-15]]
- [[2024-01-14]]
- [[2024-01-13]]
- [[2024-01-12]]
- [[2024-01-11]]
```

This is useful for:
- Template files where you want the query to populate once when a new note is created, then become static content
- One-time data insertion where the query mechanism should disappear after execution
- Creating "snapshot" content that blends seamlessly with regular markdown

### Example: Mixed Query Types

You can use different query types in the same file:

```markdown
# My Dashboard

## Active Projects (auto-updates)
<!-- QueryToSerialize: LIST FROM #project AND !#archived -->

## Archived Projects (manual refresh only)
<!-- QueryToSerializeManual: LIST FROM #project AND #archived -->

## Initial Setup Date (never changes)
<!-- QueryToSerializeOnce: LIST FROM "Setup" LIMIT 1 -->

## Template Content (ejects after first run)
<!-- QueryToSerializeOnceAndEject: TABLE file.name, file.ctime FROM "Templates" LIMIT 3 -->
```

## Queries Inside Callouts and Blockquotes

Queries can live inside a callout or a blockquote. Write the query as usual, keeping the `>` prefix of the surrounding block:

```markdown
> [!tip]- My Query Results
> <!-- QueryToSerialize: TABLE file.name FROM "SomeFolder" SORT file.name ASC -->
```

The serialized result inherits the same prefix, so the callout stays intact:

```markdown
> [!tip]- My Query Results
> <!-- QueryToSerialize: TABLE file.name FROM "SomeFolder" SORT file.name ASC -->
> <!-- SerializedQuery: TABLE file.name FROM "SomeFolder" SORT file.name ASC -->
>
> | File |
> | ---- |
> | Note A |
> | Note B |
>
> <!-- SerializedQuery END -->
```

Everything the plugin writes — the result markers **and** the blank separator lines — carries the prefix, so nothing can break out of the block.

### What works

- **Collapsible callouts**: `[!tip]-` and `[!tip]+` behave normally. The result is part of the callout, so it is hidden when collapsed and shown when expanded.
- **All query types**: block queries (`LIST`, `TABLE`, `TASK`) and DataviewJS queries, in both syntax variants. Inline queries were never affected, since they stay on a single line.
- **Nested blockquotes**: `> >` and deeper. The exact prefix of the query line is reused, so nesting is preserved.
- **Refresh buttons**: the per-query badge and refresh button work the same inside a callout.

### Multi-line queries

Repeat the prefix on every line. The `>` markers are stripped before the query runs, so they never end up in the query itself:

```markdown
> [!tip]- My Query Results
> <!-- QueryToSerialize:
> TABLE file.name
> FROM "SomeFolder"
> -->
```

The same applies to DataviewJS: the markers are removed before the JavaScript is executed.

### Notes

- **Blank lines inside the block are written as a bare `>`.** An empty line would end the blockquote, so the marker has to be repeated.
- **Existing notes are repaired automatically.** Versions before this fix wrote the result markers without the `>` prefix, which broke the callout apart. The next serialization rewrites them, even if the query result itself has not changed.
- **In Live Preview, the raw comments appear when your cursor is inside the block.** That is standard Obsidian behavior for the block being edited, and it applies to the query line too. In Reading mode the comments are invisible.
- **Removing queries works too.** "Remove all queries in current file" removes quoted query definitions and their result blocks, leaving the callout itself in place.

## Queries in Code Blocks Are Examples

A query written inside a fenced code block (` ``` ` or `~~~`, any length, any language, nested fences included) or inside inline code (`` `<!-- QueryToSerialize: ... -->` ``) is an example, not a query. The plugin ignores it everywhere: it is never serialized, gets no badge or refresh button, is not validated, and is not rewritten when a note it mentions is renamed. The "Convert Dataview query…" commands and "Remove all queries from current file" leave such examples alone too, including a ```` ```dataview ```` block nested in a ```` ````markdown ```` example.

A result block (`SerializedQuery`) already sitting inside a code block is left as it is: it becomes a static example.

Code blocks inside callouts count too. Indentation alone (four spaces) does not make a code block here, so a query indented in a list item stays live.

## Alternative Syntax

In addition to the original syntax documented above, the plugin supports an alternative, more descriptive syntax using the `dataview-serializer-` prefix. This alternative syntax is designed to be more discoverable for newcomers who might encounter these queries in shared vaults.

### Block Query Alternative Syntax

| Original | Alternative |
|----------|-------------|
| `<!-- QueryToSerialize: <query> -->` | `<!-- dataview-serializer-query: <query> -->` |
| `<!-- QueryToSerializeManual: <query> -->` | `<!-- dataview-serializer-query-manual: <query> -->` |
| `<!-- QueryToSerializeOnce: <query> -->` | `<!-- dataview-serializer-query-once: <query> -->` |
| `<!-- QueryToSerializeOnceAndEject: <query> -->` | `<!-- dataview-serializer-query-once-and-eject: <query> -->` |
| `<!-- SerializedQuery: <query> -->` | `<!-- dataview-serializer-result: <query> -->` |
| `<!-- SerializedQuery END -->` | `<!-- dataview-serializer-result-end -->` |

### Inline Query Alternative Syntax

| Original | Alternative |
|----------|-------------|
| `<!-- IQ: =<expr> -->result<!-- /IQ -->` | `<!-- dataview-serializer-iq: =<expr> -->result<!-- /dataview-serializer-iq -->` |
| `<!-- IQManual: =<expr> -->result<!-- /IQ -->` | `<!-- dataview-serializer-iq-manual: =<expr> -->result<!-- /dataview-serializer-iq -->` |
| `<!-- IQOnce: =<expr> -->result<!-- /IQ -->` | `<!-- dataview-serializer-iq-once: =<expr> -->result<!-- /dataview-serializer-iq -->` |
| `<!-- IQOnceAndEject: =<expr> -->result<!-- /IQ -->` | `<!-- dataview-serializer-iq-once-and-eject: =<expr> -->result<!-- /dataview-serializer-iq -->` |

### Key Points

- **Both syntaxes work simultaneously**: You don't need to choose one or the other. The plugin recognizes both.
- **No deprecation**: The original syntax is not deprecated and will continue to work indefinitely.
- **Syntax consistency**: When a query uses the alternative syntax, its result markers will also use the alternative format. Each query maintains consistent markers.
- **Mixed usage**: You can use both syntaxes in the same file. Each query will use its own consistent markers.
- **Conversion commands**: The conversion commands (e.g., "Convert Dataview query at cursor") currently generate the original syntax for maximum compatibility.

### Example with Alternative Syntax

```markdown
<!-- dataview-serializer-query: LIST FROM #project -->
<!-- dataview-serializer-result: LIST FROM #project -->
- [[Project A]]
- [[Project B]]
<!-- dataview-serializer-result-end -->
```

## Inline Expressions

In addition to block queries (LIST, TABLE, TASK), this plugin also supports **inline Dataview expressions**. These are expressions like `=this.name`, `=this.file.ctime`, or `=embed(this.portrait)` that evaluate to a single value.

### Inline Query Syntax

Inline queries use a compact syntax that works within regular text without disrupting readability:

| Syntax | Behavior |
|--------|----------|
| `<!-- IQ: =expression -->result<!-- /IQ -->` | Automatic updates |
| `<!-- IQManual: =expression -->result<!-- /IQ -->` | Manual-only updates |
| `<!-- IQOnce: =expression -->result<!-- /IQ -->` | Write-once (never auto-updates after first serialization) |
| `<!-- IQOnceAndEject: =expression -->result<!-- /IQ -->` | Write-once and eject (serializes once, then removes markers) |

### Examples

**Simple field access:**
```markdown
Character name: <!-- IQ: =this.name -->John Smith<!-- /IQ -->
```

**File metadata:**
```markdown
Created: <!-- IQ: =this.file.ctime -->2024-01-15<!-- /IQ -->
```

**Embedded images:**
```markdown
Portrait: <!-- IQ: =embed(this.portrait) -->![[portrait.png]]<!-- /IQ -->
```

**In tables:**
```markdown
| Property | Value |
|----------|-------|
| Name | <!-- IQ: =this.name -->John<!-- /IQ --> |
| Age | <!-- IQ: =this.age -->30<!-- /IQ --> |
```

### Converting Raw Inline Queries

If you have existing raw Dataview inline queries (using the `` `=expression` `` format), you can convert them to the serialized format using the "Convert Dataview query at cursor" or "Convert all Dataview queries in current file" commands. These commands will automatically detect inline expressions and convert them to the appropriate inline serialized format.

Before conversion:
```markdown
Name: `=this.name`
```

After conversion:
```markdown
Name: <!-- IQ: =this.name --><!-- /IQ -->
```

### Inline Query Features

- **Compact syntax**: Uses `IQ` prefix for minimal visual impact
- **Table support**: Pipe characters in results are automatically escaped
- **All update modes**: Same update control as block queries (auto, manual, once, once-and-eject)
- **Refresh button**: Small inline refresh button appears next to each query when enabled
- **Supports all Literal types**: Handles strings, numbers, dates, durations, links, arrays, and objects

### Inline Refresh Button

When enabled in settings, a refresh button (🔄) appears next to each serialized Dataview query in the editor (for all query types, including inline queries). Clicking this button will:

- Re-execute only that specific query
- Update the serialized output immediately
- Not affect other queries in the file

This is useful when you want to quickly update a single query without waiting for automatic updates or running a command. It also provides a way to manually refresh `QueryToSerializeManual` and `QueryToSerializeOnce` queries.

### Hide query text

Long query definitions can clutter Live Preview. **Hide query text** (on by default, in the plugin settings) collapses each single-line query, DQL or DataviewJS, down to its badge and refresh button. Place the cursor on the line (click just before the badge, or move to it with the arrow keys) and the full query shows again so you can edit it. Multi-line queries are never hidden.

## DataviewJS Queries

In addition to standard Dataview DQL queries, this plugin supports **DataviewJS queries**. DataviewJS allows you to write JavaScript code that uses the Dataview API to create complex, dynamic outputs.

### DataviewJS Query Syntax

DataviewJS queries use HTML comment markers similar to block queries, but with a `JS` suffix:

| Syntax | Behavior |
|--------|----------|
| `<!-- DataviewJSToSerialize: <js-code> -->` | Automatic updates |
| `<!-- DataviewJSToSerializeManual: <js-code> -->` | Manual-only updates |
| `<!-- DataviewJSToSerializeOnce: <js-code> -->` | Write-once (never auto-updates) |
| `<!-- DataviewJSToSerializeOnceAndEject: <js-code> -->` | Write-once and eject |

#### Alternative Syntax

| Original | Alternative |
|----------|-------------|
| `<!-- DataviewJSToSerialize: <js-code> -->` | `<!-- dataview-serializer-js: <js-code> -->` |
| `<!-- DataviewJSToSerializeManual: <js-code> -->` | `<!-- dataview-serializer-js-manual: <js-code> -->` |
| `<!-- DataviewJSToSerializeOnce: <js-code> -->` | `<!-- dataview-serializer-js-once: <js-code> -->` |
| `<!-- DataviewJSToSerializeOnceAndEject: <js-code> -->` | `<!-- dataview-serializer-js-once-and-eject: <js-code> -->` |

### Basic Examples

**Simple list:**
```markdown
<!-- dataview-serializer-js:
dv.list(dv.pages("#project").file.link)
-->
<!-- dataview-serializer-js-result -->
- [[Project A]]
- [[Project B]]
<!-- dataview-serializer-js-result-end -->
```

**Table with computed columns:**
```markdown
<!-- dataview-serializer-js:
dv.table(
  ["Name", "Status", "Days Old"],
  dv.pages("#task")
    .map(p => [
      p.file.link,
      p.status,
      Math.floor((Date.now() - p.file.ctime) / (1000 * 60 * 60 * 24))
    ])
)
-->
```

**Multi-line JavaScript (recommended for complex queries):**
```markdown
<!-- dataview-serializer-js:
const projects = dv.pages("#project")
  .where(p => p.status !== "archived")
  .sort(p => p.priority, "desc");

dv.header(2, "Active Projects");
dv.table(
  ["Project", "Priority", "Due Date"],
  projects.map(p => [p.file.link, p.priority, p.due])
);
-->
```

### Supported dv Methods

**Rendering methods** (output is captured and converted to markdown):

| Method | Output |
|--------|--------|
| `dv.list(values)` | Bullet list |
| `dv.table(headers, rows)` | Markdown table |
| `dv.taskList(tasks)` | Task list (checkboxes stripped) |
| `dv.paragraph(text)` | Plain text block |
| `dv.header(level, text)` | Markdown header (# to ######) |
| `dv.span(text)` | Inline text |
| `dv.el(tag, content, attrs)` | HTML element to markdown |
| `dv.execute(query)` | Executes DQL query and captures output |

**Query and data methods** (delegated to real Dataview API):

- `dv.pages(source)`, `dv.pagePaths(source)`, `dv.page(path)`, `dv.current()`
- `dv.query(source)`, `dv.queryMarkdown(source)`, `dv.tryQuery()`, `dv.tryQueryMarkdown()`
- `dv.evaluate(expr)`, `dv.tryEvaluate(expr)`

**Utility methods**:

- `dv.array(value)`, `dv.isArray(value)`
- `dv.date(text)`, `dv.duration(text)`
- `dv.fileLink(path, embed?, display?)`, `dv.sectionLink()`, `dv.blockLink()`
- `dv.compare(a, b)`, `dv.equal(a, b)`, `dv.clone(value)`, `dv.parse(value)`
- `dv.markdownList()`, `dv.markdownTable()`, `dv.markdownTaskList()`

**Async I/O methods**:

- `dv.io.load(path)` - Load file contents as string
- `dv.io.csv(path)` - Load and parse CSV file
- `dv.io.normalize(path)` - Normalize relative path to absolute

**Properties**:

- `dv.luxon` - Luxon DateTime library
- `dv.func`, `dv.value`, `dv.widget` - Dataview internals

### Using dv.fileLink()

`dv.fileLink()` returns a **Link object**, not a string. To output a link, you must pass it to a rendering method:

```markdown
<!-- dataview-serializer-js:
// This does nothing (just creates a Link object):
dv.fileLink("2021-08-08")

// This outputs the link:
dv.paragraph(dv.fileLink("2021-08-08"))
// → [[2021-08-08]]

// With display text:
dv.span(dv.fileLink("note", false, "My Note"))
// → [[note|My Note]]

// As an embed:
dv.paragraph(dv.fileLink("image.png", true))
// → ![[image.png]]

// In a list:
dv.list([
  dv.fileLink("note1"),
  dv.fileLink("note2")
])
// → - [[note1]]
// → - [[note2]]
-->
```

### Using dv.el() for Custom Formatting

`dv.el()` lets you create HTML elements that are converted to markdown:

```markdown
<!-- dataview-serializer-js:
dv.el("h2", "Section Title")        // → ## Section Title
dv.el("p", "A paragraph of text")   // → A paragraph of text
dv.el("strong", "Bold text")        // → **Bold text**
dv.el("em", "Italic text")          // → *Italic text*
dv.el("code", "const x = 1")        // → `const x = 1`
dv.el("a", "Click here", { href: "https://example.com" })  // → [Click here](https://example.com)
dv.el("hr")                         // → ---
-->
```

Supported tags: `p`, `div`, `span`, `h1`-`h6`, `b`, `strong`, `i`, `em`, `code`, `pre`, `a`, `img`, `br`, `hr`, `blockquote`, `li`

### Using dv.execute() for Embedded DQL Queries

`dv.execute()` runs a standard DQL query and captures the output:

```markdown
<!-- dataview-serializer-js:
dv.header(2, "Recent Notes");
await dv.execute("LIST FROM #note SORT file.ctime DESC LIMIT 5");

dv.header(2, "Project Tasks");
await dv.execute("TASK FROM #project WHERE !completed");
-->
```

### Async/Await Support

DataviewJS queries support `async/await` for asynchronous operations:

```markdown
<!-- dataview-serializer-js:
// Load external data
const content = await dv.io.load("data/config.json");
const config = JSON.parse(content);

dv.paragraph(`Current version: ${config.version}`);

// Load CSV data
const data = await dv.io.csv("data/items.csv");
dv.table(
  ["Name", "Value"],
  data.map(row => [row.name, row.value])
);
-->
```

### Custom Views

`dv.view(path, input)` works as in Dataview: it runs `path.js`, or `path/view.js` when there is no `path.js`, with `dv` and `input` in scope. The view's rendering calls are serialized like the query's own, so a view that renders through `dv.list()`, `dv.paragraph()` and the other methods above serializes as is. A view that builds HTML through `dv.container` has nothing to render into here, and a `view.css` next to `view.js` is not applied. If neither script exists, the query fails and keeps its previous output, where Dataview would render the error in place.

```markdown
<!-- DataviewJSToSerialize: await dv.view("views/tasks-for-day", { date: "2026-01-05" }) -->
```

### Not Supported

The following methods are **not supported** in serialized DataviewJS:

| Method | Reason |
|--------|--------|
| `dv.executeJs(code)` | Nested JavaScript execution not allowed |

### Known Limitations

1. **`--` operator forbidden**: HTML comments cannot contain `--`. Use `i -= 1` instead of `i--`, or avoid `--` in string literals.

2. **5-second timeout**: JavaScript execution times out after 5 seconds to prevent infinite loops.

3. **No DOM access**: The `dv` object is a proxy that captures output. Direct DOM manipulation is not available.

### Enabling/Disabling DataviewJS

DataviewJS support can be toggled in Settings → Dataview Serializer → "Enable DataviewJS queries". When disabled, DataviewJS queries will be ignored during serialization.

### Idempotency Protection

The plugin includes built-in protection against unnecessary file modifications. Before updating a serialized query, the plugin compares the new result with the existing serialized content. If they are identical, the file is not modified.

This provides several benefits:
- **Prevents infinite update loops**: If a query produces the same output, the file won't be re-saved, preventing cascading updates
- **Reduces disk writes**: Files are only written when the query results actually change
- **Better sync compatibility**: Fewer unnecessary file modifications means fewer sync conflicts

### Commands

#### Manual scan of all queries

The plugin includes a command you can use to scan and update all the Dataview queries to serialize in the entire vault: Hit CTRL/CMD + P then type "Scan and serialize all Dataview queries" to invoke it.

This command only acts on queries that already use the serializer markers (e.g., `<!-- QueryToSerialize: ... -->`, `<!-- DataviewJSToSerialize: ... -->`, their Manual/Once/OnceAndEject variants and the alternative syntax). Raw ` ```dataview ``` ` codeblocks, inline `` `= expression` `` queries and ` ```dataviewjs ``` ` codeblocks are ignored: they are rendered by Dataview itself, not serialized. To serialize existing DQL queries, convert them first (see [Convert existing Dataview queries](#convert-existing-dataview-queries)). DataviewJS codeblocks have no conversion command: wrap their code in `<!-- DataviewJSToSerialize: ... -->` manually, keeping the [known limitations](#known-limitations) in mind.

While the scan runs, a notice shows the live progress (e.g., `scanning 240/1300 files...`). Once it completes, a summary notice reports how many files were scanned, how many were updated, and how many errors occurred. This makes it easy to know when the scan is actually done (e.g., before committing the changes to a repository).

#### Scan current file

To serialize only the queries in the currently open file, use the command "Scan and serialize Dataview queries in current file". This is useful when you want to refresh a specific file without processing the entire vault.

#### Validate all queries

The command "Validate all queries" (shown as **Dataview Serializer: Validate all queries**) audits every query in scope (same scope as the full scan: "Folders to scan", minus ignored folders and notes with the per-note ignore flag) and lists, per note and per query:

- **Missing note**: a `[[link]]` in a positive `FROM` source that does not resolve
- **Missing folder or file**: a quoted `FROM` path (`"Projects/Active"`) that does not exist
- **Self-reference by name**: a link to the note itself written by name or path (`[[My note]]` inside `My note`). It breaks when the note is renamed; `[[]]` means the same and never breaks. A **Fix** button replaces it with `[[]]` for one query, **Fix all self-references** for the whole report (the `SerializedQuery` header is updated too, then the query is re-serialized). Links with a `#heading` or `#^block` part are reported but not fixed.
- **Dataview error**: only after clicking **Also check Dataview errors (slow)**. Dataview cannot check a query without running it, so this runs every query once (minutes on very large vaults). Queries with missing references are not run.

Click a note name to open it (Ctrl/Cmd-click: new tab). Block and inline queries are checked, in both syntaxes; DataviewJS is not. The same validation is available to scripts through the [API](api.md).

#### Add a new Dataview Serializer query

The plugin includes a command called "Insert query block" (shown as **Dataview Serializer: Insert query block** in the command palette) that can be used to quickly add a new Dataview Serializer query to the current note.

#### Convert existing Dataview queries

If you have existing Dataview queries in your notes (using the standard ` ```dataview ``` ` codeblock syntax or inline `` `= expression` `` queries), you can convert them to the serialized format using these commands:

**Convert Dataview query at cursor to serialized format**

This command converts a Dataview query at the current cursor position to the serialized format. It works in two modes:

- **With selection**: If you have text selected, all Dataview queries within the selection will be converted
- **Without selection**: The query containing the cursor (codeblock or inline) will be converted

Example - Before:
````markdown
```dataview
LIST FROM #project
```
````

After:
```markdown
<!-- QueryToSerialize: LIST FROM #project -->
```

**Convert all Dataview queries in current file to serialized format**

This command scans the entire current file and converts all Dataview codeblocks and inline queries to the serialized format. This is useful when migrating an existing note to use the Dataview Serializer plugin.

Both commands:
- Support ` ```dataview ``` ` codeblocks and inline `` `= expression` `` queries
- Only convert supported query types (LIST, TABLE, and TASK). Unsupported types (CALENDAR) are skipped and reported
- Preserve indentation from the original query
- Normalize multi-line queries to single-line format in the serialized output
- Do not convert ` ```dataviewjs ``` ` codeblocks (see [DataviewJS Queries](#dataviewjs-queries) for the manual syntax)

#### Remove all queries from current file

The command "Remove all queries from current file" (shown as **Dataview Serializer: Remove all queries from current file** in the command palette) strips all plugin query constructs and their serialized output from the current file. This removes:

- Block queries (query definitions and result blocks)
- Inline queries
- DataviewJS queries (query definitions and result blocks)
- Both legacy and alternative syntax variants

Regular markdown content is preserved. This is useful when you want to completely eject from the plugin, leaving only the non-query content behind.

### Error Handling

When a query fails to serialize (due to invalid syntax or other Dataview errors), the plugin provides helpful feedback:

- **Error notifications**: When enabled in settings, a notification popup appears showing:
  - The file containing the error
  - The problematic query (truncated if too long)
  - The error message from Dataview

- **Batch processing**: When scanning multiple files, the plugin shows up to 3 individual error notifications plus a summary if there are more errors.

- **Refresh button errors**: When clicking the inline refresh button on a query with an error, you'll see a specific error message for that query.

### Queries referencing missing notes or folders

Obsidian does not update links inside HTML comments when you rename a note or folder, so a query's `FROM` clause can end up pointing at something that no longer exists. Dataview then returns nothing.

By default, the plugin detects this before serializing: when a note linked in `FROM` (`[[Note]]`) or a folder/file named in it (`"Folder/Sub"`) cannot be found, the query is skipped. Its previous result stays in place (a never-serialized query stays empty, a `QueryToSerializeOnceAndEject` query is not ejected), and a notification names the note and the missing references. Fix the query, then refresh it. To find every such query at once, run [Validate all queries](#validate-all-queries). With **Update queries when notes or folders are renamed** on (default), renames made inside Obsidian are followed automatically, so this mostly catches renames made outside Obsidian or before that setting existed.

This applies to every query type (auto, manual, once, once-and-eject) and to inline queries. Negated sources, tags, `[[]]` and `""` are not checked. See **Skip queries that reference missing notes or folders** in the [configuration](configuration.md) to turn it off.

### Renaming notes and folders

Obsidian's link updater skips HTML comments, so it never touches your queries. The plugin does it instead (setting **Update queries when notes or folders are renamed**, on by default). When you rename or move a note or a folder, every query referencing it is rewritten, then re-serialized:

- Links, anywhere in the query: `[[Old name]]` becomes `[[New name]]`, `[[Folder/Old name]]` becomes `[[Folder/New name]]`. Aliases, `#headings` and `#^blocks` are kept. A link written as a basename stays a basename, unless another note shares the new name; then the full path is used.
- Quoted paths in `FROM`: `"Projects"` becomes `"Work"` and `"Projects/Active"` becomes `"Work/Active"` when you rename the `Projects` folder; `"Folder/Old name.md"` follows a renamed note. Negated sources (`!"Projects"`) are updated too, so they keep excluding the same folder.
- Every query flavor: block queries (all update modes), inline queries, the alternative `dataview-serializer-*` syntax, and the `SerializedQuery` header line. DataviewJS queries are not rewritten.

A notification sums it up: "updated 3 queries in 2 notes after renaming …". Notes opted out with `dataview_serializer_ignore` and notes in ignored folders are left alone.

Matching is exact: renaming `Projects` never touches `"Projects2"`. Links match case-insensitively (like Obsidian), quoted paths case-sensitively (like Dataview). A link that still leads to another existing note is left as is.

For self-references, prefer `[[]]` (this note): it never needs rewriting.

### TASK Query Behavior

When serializing TASK queries, the plugin **strips the checkbox markers** (`[ ]`, `[x]`, etc.) from the output. This means:

- `- [ ] Incomplete task` becomes `- Incomplete task`
- `- [x] Completed task` becomes `- Completed task`

**Why?** This is necessary to prevent feedback loops. Without stripping checkboxes, the serialized tasks would be recognized as actual tasks by Dataview on subsequent runs, causing duplicates to accumulate with each update.

**Caveat:** The serialized output of TASK queries will be a regular Markdown list, not a task list. You will lose the visual indication of task completion status (checkboxes). If you need to preserve checkbox states, consider using a LIST query with task metadata fields instead.

### Syncing Vaults Across Devices

If you sync your vault across multiple devices using Git or other sync tools, you may encounter issues with internal links having different formats on different devices. For example:

- Desktop: `[[2025-04-01]]`
- Mobile: `[[30 Journal/31 Daily/2025-04/2025-04-01.md|2025-04-01]]`

This can cause unnecessary commit noise as links keep changing back and forth.

To solve this, go to Settings → Dataview Serializer and change the **Link format** setting to one of:

- **Use Obsidian setting**: Respects your vault's "New link format" preference. Make sure this setting is the same across all your devices.
- **Absolute path**: Always uses the full path, ensuring consistent output regardless of Obsidian's settings or file uniqueness.

Using "Absolute path" guarantees that all devices produce identical serialized output, eliminating sync conflicts.

### Updating or turning off Dataview

You don't need to restart Obsidian after updating Dataview, or after turning it off and on again: the plugin uses the Dataview that is loaded at that moment. While Dataview is disabled, the plugin leaves your notes untouched instead of reporting every query as failed.

### Troubleshooting

If you're experiencing issues with the plugin:

1. **Enable debug logging**: Go to Settings → Dataview Serializer → enable "Debug logging". This will output detailed information to the browser console (open with Ctrl/Cmd+Shift+I → Console tab).

2. **Check for query errors**: Enable "Show error notifications" to see when queries fail. Common issues include:
   - Invalid Dataview syntax
   - References to non-existent fields
   - Links or folders in `FROM` that no longer exist (see [Queries referencing missing notes or folders](#queries-referencing-missing-notes-or-folders))
   - Queries that depend on other plugins not being loaded

3. **Console warnings**: Warnings and errors are only written to the console when debug logging is enabled. Turn it on before reproducing an issue, then check the console for what the plugin encountered.

4. **Link format inconsistencies**: If you're seeing different link formats when syncing across devices, see the "Syncing Vaults Across Devices" section above.
