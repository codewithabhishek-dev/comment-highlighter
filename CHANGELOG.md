# Changelog

All notable changes to the **Comment Highlighter** extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Refreshed the **My Highlights** Activity Bar icon with a theme-adaptive bookmark and text marker.
- Built-in and custom highlight categories, category filtering, category-aware search, custom color selection, and per-highlight category/color editing.
- **My Highlights** Activity Bar view for browsing, searching, opening, and individually deleting saved highlights.
- **Remove All Highlights in File** command (asks for confirmation).
- `commentHighlighter.showNotifications` setting to turn off confirmation messages.
- The `commentHighlighter.highlightColor` setting now works, and accepts CSS color names as well as `#rgb` / `#rrggbb`.
- Support for `shellscript` (shell scripts), `javascriptreact`, `typescriptreact` and `jsonc` files, SQL `/* */` comments, PHP `#` comments, and comments inside `<script>` / `<style>` of HTML, Vue and Svelte files.
- Unit and integration tests (`npm test`), a flat ESLint 9 configuration, and a `.vscodeignore` that keeps the package small.

### Changed

- Comment detection scans the file and skips strings and character literals. A comment marker inside a string (`"#tag"`, `"http://x"`) is no longer taken for a comment. The scan result is cached per document version.
- Marker-pen look: highlights are a vivid, nearly solid background behind exactly the selected characters, with no border, radius or padding. The highlighted characters are drawn in black or white for contrast, and multi-line highlights are painted line by line without the indentation. The preset colors are now yellow, cyan, green, orange, pink and purple (the blue and red presets were replaced by cyan, orange and pink; `commentHighlighter.highlightColor` still accepts any hex or CSS color).
- Highlights cover exactly the selected text, also inside multi-line block comments (previously the whole block).
- A selection may include the comment marker or end at column 0 of the next line (for example after `Shift+Down`).
- Selecting several consecutive line comments highlights each line separately, so the markers of the later lines are never highlighted.
- **Remove Highlight** only removes the highlight under the cursor or selection, including partial selections. It never clears the whole file; if nothing matches, or the cursor is between two touching highlights, it says so.
- The **Remove Highlight** context-menu entry appears whenever the cursor or selection is on a highlight, and the **Highlight Comment** submenu only when the selection is inside a comment. The five color commands no longer clutter the Command Palette.
- Highlighting text that is already highlighted in another color recolors it instead of stacking a second highlight.
- The decoration has no border, and the editor is no longer re-scanned on scroll.
- Development dependencies updated (ESLint 9, `@vscode/vsce` 4, which needs Node.js 22); `npm audit` reports no vulnerabilities.

### Fixed

- Highlights follow the text when lines are inserted or deleted above them, in every open file (visible or not) and in every split editor.
- Highlights are re-located by their text when a file was changed outside VS Code, and dropped instead of attached to an unrelated comment.
- Highlights of renamed files follow the file; those of deleted files are removed; untitled documents (and Git diff or output views) no longer keep or inherit highlights.
- Several windows no longer overwrite each other's highlights: each window saves only the files it changed, retries a failed save, and picks up other windows' changes when it regains focus.
- Malformed saved data is ignored and cleaned up; the same range saved in two colors by an older version is collapsed.
- Invalid or short colors (`#f00`, `orange`, garbage) no longer produce an invalid background.
- Selection changes in an editor that is not the active one no longer change the context-menu state.

### Removed

- The hidden `comment-highlighter.debug` command and the unused helper functions and duplicate color tables behind it.

## [1.0.1] - 2026-09-30

### Fixed

- Duplicate highlights when highlighting the same text more than once.
- Other bug fixes.

## [1.0.0] - 2026-09-29

### Added

- Highlight selected text inside code comments
- Custom highlight colors
- Remove comment highlights
- Context menu integration
- Support for multiple programming languages