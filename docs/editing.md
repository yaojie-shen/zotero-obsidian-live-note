# Editing in Zotero

[Quick start](../README.md#try-it-in-zotero) · [Export to Obsidian](export.md)

Use a note attached to a regular Zotero item in the library or PDF reader. Standalone notes, attachment notes, merge dialogs, and separate note windows keep their usual behavior.

## Choose what to enable

Markdown shortcuts, slash commands, callouts, alternate checkboxes, math, and built-in snippets work without a vault. The editing features have separate switches under **Settings → Obsidian Live Note**. Leave the vault unconfigured, or click **Clear** in Settings, to disable all Obsidian vault integration (wikilink rendering, vault search, vault LaTeX snippets, library menu actions, and export) while keeping the standalone editor active.

For vault search, opening links in Obsidian, LaTeX Suite snippets, or export, choose the root folder containing `.obsidian`, even when your notes live in a subfolder. You can also click **Use MarkDB** to inherit the directory. A locally selected folder takes priority, and **Clear** disconnects both local and MarkDB vaults until you choose one again. See [vault options](export.md#vault-options).

[Writing shortcuts](#writing-in-zotero-notes) · [Slash commands](#slash-commands) · [Formulas](#dollars-and-formulas) · [Callouts](#callouts) · [Alternate checkboxes](#alternate-checkboxes) · [Wikilinks](#reading-and-following-wikilinks)

## Writing in Zotero Notes

Zotero keeps control of the native toolbar, note attachments, citations, annotation navigation, and autosave. Disabling a shortcut leaves Zotero's built-in input rules active, other settings can still protect source text as noted below, and existing formatting stays unchanged. There is no general Obsidian plugin runtime, and Markdown conversion is intentionally limited and may omit rich-text details such as table layouts and custom colors.

| Input | Result |
| --- | --- |
| `##` then Space at the start of a paragraph | Level 2 heading. Type the title, then press Enter for a new paragraph. |
| `**bold**`, `*emphasis*`, `~~strike~~`, `==highlight==` | Styled text |
| `> `, `- `, three backticks, `[label](https://example.org)` | Zotero's built-in quote, list, code, and link rules |
| `\$` | Literal dollar sign, for example `\$25` |
| `$x_i$` then Space | Inline formula |
| `$$` then Space in an empty paragraph | Display formula |
| `mk` | Start an inline formula immediately |
| `dm` in an empty paragraph | Start a display formula immediately |
| In math, `@a`, `sq`, `x/`, `//` | Alpha, square root, automatic fraction, or fraction template |
| `Tab` | Expand a manual snippet, jump to a placeholder, leave a pair, or leave math |
| In math, `pmat`, then `Tab`, `Enter`, `Shift+Tab` | Start a matrix, add a column, add a row, leave the matrix |
| `[[` or `[[@` | Search vault notes or switch to papers |
| `↑` / `↓`, `Enter` or `Tab`, `Esc` | Navigate, accept, or dismiss results. Click to select. |

### Slash commands

With no selection, type `/` at the start of a paragraph or heading, after a hard line break, or after whitespace. Commands use English names in both interface languages. Type `/heading` to see heading levels or type `/h2` and press Enter for a level-2 heading. Move with `↑` and `↓` and press Enter or click. Press `Esc` to keep literal text. Undo restores the query in one step.

| Example filters | Native action |
| --- | --- |
| `/h1`, `/h2`, `/h3`, `/paragraph` | Change heading level or return a heading to a paragraph |
| `/ul`, `/ol`, `/quote`, `/list` | Wrap one top-level paragraph in a bullet list, numbered list, or quote |
| `/callout`, `/tip`, `/tldr`, `/warning` | Start a callout with a title and keep existing text as the body |
| `/code` | Convert the current text block to a code block |
| `/inline`, `/display` | Enter inline math at the caret or display math on an otherwise empty paragraph |
| `/wiki`, `/paper` | Start `[[` or `[[@` completion when a vault is configured and that search is enabled |

Incompatible conversions are omitted, such as turning a paragraph with an image into a heading. Block commands change the whole block, and inline math and link commands replace only the query. With no match, Enter keeps normal behavior. Moving the caret, deleting the slash, leaving the editor, or scrolling away closes the menu, and IME composition hides it until text commits. Slashes inside words, native links, code, formulas, and pasted text are ignored. An absolute path starting with `/` can open the menu initially, so keep typing a separator or press `Esc`. Filters accept up to 32 English letters or digits. Typing Chinese text closes the menu and leaves the slash and text in the note. Toggle **Slash command menu** independently in **Settings → Obsidian Live Note → Editing and Formatting**.

### Dollars and formulas

Zotero controls manual math even with **Markdown shortcuts** off. On Zotero 10.0.11, the closing dollar in `$x+y$` or `$2+3$` stays plain text until a following space or punctuation character (anything outside ASCII letters, digits, and underscore) converts the pair and keeps that character. Enter or an arrow key right after the pair can also convert it, and a following `a` or `2` keeps it text. The same rules apply when editing existing text.

For display math, start an empty paragraph with `$$`, press Space, and type the formula. The second dollar alone never creates a formula. Pasting follows Zotero's paste rules, so pasting `$$x+y$$` or a multiline block can stay plain text. Type `dm` or type `/display` and press Enter before pasting into the formula.

Escape each literal dollar with one backslash, such as `Cost \$25 then $a+b$`. The backslash stays in Zotero and exported Markdown, and any odd number of backslashes escapes the dollar. Whenever any of Markdown shortcuts, snippets, slash commands, or link search is on, escaped endpoints stay protected from Zotero's follow-up conversion, including in inline code. Emphasis shortcuts leave subscripts like `$x_i+y_j$` to Zotero. Unescaped dollars pair with the nearest dollar even across prose or an earlier closing delimiter, so typing Space after the last dollar in `$x$ text $` can convert text between them. Use separate paragraphs or math commands to avoid ambiguity. Slash and wikilink completion pause inside unfinished dollar spans and backtick code (`$25` opens math source like `$x`, and `\$25` leaves completion active). Delimiters inside completed wikilinks, native links, code, or math nodes do not affect later text.

### LaTeX Suite snippets

The add-on reads literal snippets and variables from `.obsidian/plugins/obsidian-latex-suite/data.json`, supporting string triggers, bounded regular-expression captures, mode and priority flags, numbered tab stops, defaults, and visual selections. Typing, Markdown shortcuts, and links work while settings load, and suite shortcuts apply to new input once ready. Text snippets skip native links and code. Missing or unreadable files fall back to a small built-in set. JavaScript in the snippet list never runs. The add-on uses a built-in implementation when it recognizes the suite's `iden1`–`iden9` rule. External snippet files, arbitrary callbacks, complex regular expressions, linked editing of repeated placeholders, concealment, and full bracket colorization are unsupported. Reload the add-on after editing that file.

### Vault and paper search

Search indexes visible Markdown files in your vault. Regular search matches filenames, relative paths, and YAML aliases. Paper search expects a resolvable `@citekey.md` file and matches the citation key, aliases, and frontmatter field text, so give each paper a distinct basename. Duplicate ordinary filenames insert a relative path, and picking an alias inserts `[[target|alias]]`. Completing a target inside an existing wikilink keeps its alias and closing brackets. Selecting a result never edits or creates a target file.

## Callouts and task markers

### Callouts

Open the `/` menu, pick **Callout** next to **Quote**, and press Enter for a note callout. Press `→` or click `›` for more types, or type a type or alias directly (`/cite` starts a quote callout and `/quote` still starts an ordinary quote). Type over the type name for a custom title. Press Enter for the body, press Enter again on an empty final body paragraph to exit one level, and use `Shift+Enter` for a line break.

To wrap existing text, put the caret in a paragraph or plain quote, or select sibling paragraphs, then choose **Format Text → Callout** and a type. Inside a callout body, run `/callout` in a separate paragraph to nest one. Click the title icon to switch types, set a folding default, or convert back to **Plain quote** or regular blocks (**Unwrap**). Press `Esc` to close the picker. Backspace at the title start removes the callout marker. If remaining text starts with another marker like `[!tip] Literal`, **Plain quote** is disabled to protect it. If unwrapping would turn an enclosing quote into a callout, **Unwrap** and Backspace at the title start also leave the marker in place. Undo restores the callout.

You can also type `> ` and begin its first paragraph with `[!tldr] Title` for a teal abstract callout (omit `Title` to show the type name). Existing and nested quotes support all [Obsidian callout types and aliases](https://help.obsidian.md/callouts), with unknown types using the note style. Use `[!tip]+` for initially expanded folding or `[!tip]-` for collapsed. Click the chevron, or focus it and press Space or Enter, to fold or expand. Entering a folded body by typing, caret movement, or search opens enclosing folds automatically. Collapsing over a selection moves the caret to the end of the title. Folding stays local to the open editor and reopening uses the note's sign. With **Preview math while typing** on, callout prose renders simple inline source like `$f$` and `$h_{seg}$` in math italics with a subscript (one letter with an optional braced alphanumeric subscript in one text run). Use native math for complex TeX. Opening a note leaves source unchanged.

### Alternate checkboxes

Type `-` and press Space to start a bullet list. Then type a marker and press Space before the text. For example, `[b] Read later` shows an amber bookmark. The 22 markers are case-sensitive. Use `[i]` for information and `[I]` for an idea.

| Marker | Meaning | Marker | Meaning |
| --- | --- | --- | --- |
| `[ ]` | To do | `[b]` | Bookmark |
| `[/]` | In progress | `[i]` | Information |
| `[x]` | Done | `[I]` | Idea |
| `[-]` | Canceled | `[S]` | Savings |
| `[>]` | Forwarded | `[p]` | Pro |
| `[<]` | Scheduled | `[c]` | Con |
| `[?]` | Question | `[f]` | Fire |
| `[!]` | Important | `[k]` | Key |
| `[*]` | Star | `[w]` | Win |
| `["]` | Quote | `[u]` | Up |
| `[l]` | Location | `[d]` | Down |

Click an icon to select the character inside the brackets, then type a replacement. Press Space for an empty checkbox. Clicking alone leaves the marker unchanged.

The caret appears beside the icon as soon as you type a complete marker such as `[l]`. Without a space, `[l]word` stays literal. Numbered lists keep their numbers and export literal brackets. A nested bullet under a numbered item can use a checkbox.

### Marker rules and raw source

Keep each callout or task marker in one plain-text run followed by whitespace or line end. Format titles or task text separately. Bold, linked, code-formatted, or split markers stay literal. To edit raw markers directly, disable **Obsidian callouts** or **Alternate checkboxes** in **Settings → Obsidian Live Note → Editing and Formatting**. Disabling **Obsidian callouts** also removes callout commands and editing shortcuts. Opening a note or toggling either setting leaves existing content untouched.

With **Alternate checkboxes** on, typing a straight quote after a bullet's initial `[` keeps it straight, and typing the first prose `*` after `[*]` preserves the marker, even with **Markdown shortcuts** off. Both callout and task settings protect leading markers when finishing a Markdown link like `[paper](https://example.org)`. Only the last complete label and target convert into a link, leaving earlier raw text literal, and an incomplete or ambiguous destination keeps the closing parenthesis as typed. Markers stay in Zotero and export to Markdown. If an older export has escaped brackets, follow the [recovery steps](export.md#automatic-export-and-recovery) first.

## Reading and following wikilinks

The editor renders `[[Image classification|classification]]` inline as **classification** (links with no alias show the target). Click the label to open a preview card showing **Obsidian note · Image classification** and **Shown as classification**, then click its title to open the file in Obsidian. Literal links, including `[[@paper]]`, keep their brackets and aliases in Zotero and exported Markdown. Turning off the corresponding **Wikilinks** setting reveals the raw text.

- On a literal wikilink, **Edit** selects the target and alias inside the brackets, and **Unlink** leaves the visible text (Zotero undo reverses it). With the caret in the label, press `Shift+Tab` to focus controls, `Esc` to dismiss them, or `Cmd/Ctrl+Enter` to open the note. `Cmd/Ctrl-click` opens it without changing the text selection.
- Existing Zotero hyperlinks keep their native popup with Edit and Unlink controls. Recognized targets include a unique vault filename, a vault-relative path, and `obsidian://open` links to that vault. Recognized hyperlinks export as wikilinks using their target and displayed text. Opening a note never rewrites its HTML, bare mentions stay plain text, and web or Zotero links keep normal behavior.
- Use vault-relative paths for duplicate filenames. Filenames are rechecked before opening a local note. Embeds, heading and block references, links split across formatting runs, and links inside code or equations fall outside inline display. If an existing export formats links differently, follow the [recovery steps](export.md#automatic-export-and-recovery). Because link cards read a cached filename list, external renames can take a moment to show up on the next click. When a local lookup fails, times out, or finds no unique target, Zotero's native popup stays visible. Click away and select the link again to retry. Web and Zotero links skip local lookup.
