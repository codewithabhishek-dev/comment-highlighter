# Comment Highlighter

Highlight important text inside code comments directly in Visual Studio Code.

Code comments often hold TODOs, warnings, explanations, and references. Comment Highlighter makes the parts that matter stand out, so you can spot them at a glance while you work.

## Features

- Highlight exactly the text you select inside a comment, like a marker pen: a vivid background directly behind the selected characters, in one of six colors (yellow, cyan, green, orange, pink, purple) or any color you configure. Nothing else is decorated: no borders, padding or whole-line background, and the font, size and weight are unchanged. The highlighted text is shown in black or white, whichever reads better on the color.
- Highlights follow your text: they move when you add or delete lines above them, and they are restored when you reopen the file.
- Remove one highlight, or clear a whole file after confirming.
- Browse, search, filter, open, and remove saved highlights from the **My Highlights** Activity Bar view.
- Organize highlights with five built-in categories or create custom categories.
- Choose a preset color or create a custom color for individual highlights and categories.
- Change or remove categories and colors from saved highlights without changing their text or position.
- Works with line and block comments in 40+ languages (see [Supported Languages](#supported-languages)).

## My Highlights

The **My Highlights** view is an Activity Bar panel that shows every saved highlight from the workspace.

- Highlights are grouped by file and show a preview, line number, category, and highlight color.
- Click a highlight to open its file, navigate to the exact range, and select the highlighted text.
- Use the search button to find highlights by highlighted text, file name, or category name.
- Use the filter button to show highlights from one category or only uncategorized highlights.
- Use the refresh button to reload highlights and category changes.
- Right-click a highlight to assign or remove a category, change its color, or delete only that highlight.

The tree keeps the existing file-grouped view, so highlights remain easy to find while also supporting category filtering.

## Highlight categories

The extension includes these built-in categories:

| Category | Associated color |
|---|---|
| Important | Yellow |
| Bug | Red |
| Review | Blue |
| Learning | Green |
| TODO | Purple |

Assigning a category also applies that category's color. Changing a category color later updates the decorations of highlights assigned to that category.

### Creating and managing categories

1. Open **My Highlights** in the Activity Bar.
2. Click **Manage Highlight Categories** in the view title bar, or run **Manage Highlight Categories** from the Command Palette.
3. Choose **Create category**, **Edit custom category**, or **Delete custom category**.
4. Enter a unique category name and choose a category color.

Category names must be unique. Built-in categories cannot be renamed or deleted. Deleting a custom category asks for confirmation; the affected highlights remain saved, keep their current colors, and become uncategorized.

### Assigning a category to a highlight

1. Select comment text in the editor.
2. Run **Highlight Comment with Category or Color** from the Command Palette, or run **Highlight Comment** and choose a category when prompted.
3. Select one of the built-in categories, a custom category, or an uncategorized color.

To change or remove a category from a saved highlight:

1. Open **My Highlights**.
2. Right-click the highlight.
3. Choose **Set Highlight Category**.
4. Select a category or choose **Remove category**.

## Custom colors

You can use a preset color or open a native color picker.

### Add a highlight with a custom color

1. Select comment text inside a comment.
2. Run **Highlight Comment with Custom Color** from the Command Palette.
3. Choose a color in the color picker and apply it.

You can also right-click the selected comment text and choose **Highlight Comment with Custom Color**.

### Change a saved highlight's color

1. Open **My Highlights**.
2. Right-click the saved highlight.
3. Choose **Set Custom Highlight Color**.
4. Pick a color and apply it.

The existing **Change Highlight Color** action also provides preset colors and a custom-color entry. Custom colors are stored with the highlight and remain available after VS Code restarts.

### Choose a custom category color

1. Run **Manage Highlight Categories**.
2. Create or edit a custom category.
3. Choose **Choose a custom color…** in the color picker.
4. Select a color and apply it.

## Usage

1. Open a file that contains comments.
2. Select text **inside a comment**. For example, in `// TODO: Fix this bug`, select `Fix this bug`.
3. Press `Ctrl+Alt+H` (Windows/Linux) or `Cmd+Alt+H` (macOS).
4. If no default `commentHighlighter.highlightColor` setting is configured, choose a category, preset color, or custom color.

The selection may include the comment marker, indentation, or run to the start of the next line (for example when you select a whole line with `Shift+Down`). The marker itself is never highlighted. If you select several consecutive `//` or `#` comment lines, each line is highlighted separately, so the markers of the later lines stay clear. A selection that includes any code is rejected.

You can also right-click the selection and choose **Highlight Comment** to pick a color from the menu, or run **Highlight Comment** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

Use **Highlight Comment with Category or Color** from the Command Palette to choose a category even when a default highlight color is configured. The **My Highlights** view lets you change a saved highlight's category or color later, filter by category, and manage custom categories. Custom categories and highlight colors are saved in the extension's existing global state.

To open the custom color chooser directly, run **Highlight Comment with Custom Color** with comment text selected, or use **Set Custom Highlight Color** from a highlight's context menu in **My Highlights**. In category/color pickers, **Choose a custom color…** is the first option.

The built-in categories are **Important**, **Bug**, **Review**, **Learning**, and **TODO**. Choose **Manage Highlight Categories** to create, edit, or delete custom categories. Deleting a custom category asks for confirmation; assigned highlights keep their current colors and become uncategorized. A category color change updates the decorations of its assigned highlights.

Custom colors use a small VS Code webview with the native HTML color input. Choosing a custom color for a highlight or category stores the resulting hex color in the existing highlight record or category state.

| Built-in category | Color |
|---|---|
| Important | Yellow |
| Bug | Red |
| Review | Blue |
| Learning | Green |
| TODO | Purple |

### Removing highlights

- Put the cursor in a highlight, or select all or part of it, and press `Ctrl+Alt+Shift+H` (`Cmd+Alt+Shift+H` on macOS). Only the highlight under the cursor or selection is removed. If there is none, nothing is removed and a message says so.
- The same action is in the right-click menu as **Remove Highlight**, shown when the cursor or selection is on a highlight.
- To clear a whole file, run **Remove All Highlights in File** from the Command Palette. It asks for confirmation first.
- In **My Highlights**, use the item menu to remove one highlight or click an entry to open its file and select the highlighted text.

### My Highlights

Open the **My Highlights** icon in the Activity Bar to browse highlights grouped by file. Use the view's search button to filter by highlighted text, file name, or category name as you type. Use the filter button to show one category or only uncategorized highlights. Use the refresh button to reload the tree. Each entry shows a shortened preview, category, line number, and saved color.

Highlighting text that already has a highlight in another color changes its color. If the cursor sits exactly between two touching highlights, nothing is removed; select the text of the one you want to remove.

## Example

![Comment Highlighter demo](images/Video.gif)

## Commands

| Command | Shortcut (Windows/Linux) | Shortcut (macOS) | Description |
|---|---|---|---|
| Highlight Comment | `Ctrl+Alt+H` | `Cmd+Alt+H` | Highlight the selected comment text |
| Highlight Comment with Category or Color | | | Choose a built-in/custom category or color for the selected comment text |
| Highlight Comment with Custom Color | | | Open the custom color picker for the selected comment text |
| Manage Highlight Categories | | | Create, edit, or delete custom categories |
| Filter My Highlights by Category | | | Filter the sidebar to a category or uncategorized highlights |
| Set Highlight Category | | | Assign or remove a category on a My Highlights entry |
| Change Highlight Color | | | Choose a preset or custom color for a My Highlights entry |
| Set Custom Highlight Color | | | Open the custom color picker for a My Highlights entry |
| Remove Highlight | `Ctrl+Alt+Shift+H` | `Cmd+Alt+Shift+H` | Remove the highlight under the cursor or selection |
| Remove All Highlights in File | | | Remove every highlight in the current file (asks first) |

## Settings

| Setting | Default | Description |
|---|---|---|
| `commentHighlighter.highlightColor` | empty | Color that **Highlight Comment** applies directly: a hex value (`#rgb` or `#rrggbb`) or a CSS color name such as `orange`. When it is empty, you pick a color each time. An invalid value shows a warning. The color submenu in the context menu always uses the color you click. |
| `commentHighlighter.showNotifications` | `true` | Show a message after highlighting or removing highlights. Warnings, and messages that explain why nothing happened, are always shown. |

Example `settings.json`:

```json
{
  "commentHighlighter.highlightColor": "orange",
  "commentHighlighter.showNotifications": false
}
```

You can also open **Settings** and search for "Comment Highlighter".

## Supported Languages

| Language | Comments recognized |
|---|---|
| JavaScript, TypeScript (including JSX/TSX), Java, C, C++, C#, Go, Rust, Swift, Kotlin, Scala, Dart | `//` and `/* */` |
| JSON with comments (`jsonc`), JSON | `//` (and `/* */` in `jsonc`) |
| PHP | `//`, `#` (not `#[Attribute]`) and `/* */`, only inside `<?php ... ?>` |
| Python, Ruby (also `=begin`/`=end`), Shell (`shellscript`), PowerShell (also `<# #>`), YAML, R, Perl, Elixir, Julia, Dockerfile | `#` |
| SQL | `--` and `/* */` |
| Lua, Haskell, Elm | `--` and block comments |
| HTML, Vue, Svelte | `<!-- -->`, plus `//` and `/* */` inside `<script>` and `/* */` (or `//` for SCSS/Less) inside `<style>` |
| XML, Markdown | `<!-- -->` |
| CSS | `/* */` |
| SCSS, Less | `//` and `/* */` |
| Clojure, Scheme, Racket, Common Lisp | `;` |
| OCaml, F# | `(* *)` |
| Erlang | `%` |

Languages that are not listed are not supported.

## How it works and limitations

- Comments are found by scanning the file and skipping string and character literals, so a `#` or `//` inside a string (for example `"#tag"` in Python or `"http://x"` in JavaScript) is not treated as a comment. Shell and YAML only start a comment at a word boundary, Dockerfile only at the start of a line.
- The scan is a lexer, not a full parser. It does not know regular-expression literals (`/a\/\/b/`), heredocs, Rust raw strings (`r#"..."#`), or code nested inside template-literal placeholders (`${ ... }`); a comment marker in one of those can be mistaken for a comment.
- Highlights are saved per file in VS Code's global storage and restored when you reopen the file. They follow your edits. If a file was changed outside VS Code in the meantime, each highlight is looked up again by its text, and dropped (not guessed) when its text can no longer be found unambiguously.
- Highlights of files you rename follow the file; those of deleted files are removed.
- Untitled (unsaved) files and read-only views such as Git diffs work during the session, but their highlights are not saved, and highlights in an untitled file are lost when you save it under a name.
- Several VS Code windows share the same saved highlights. Each window saves only the files it changed, and picks up other windows' changes when it regains focus. If two windows change the same file at the same time, the later save wins for that file.
- Highlights of different colors that only partly overlap are drawn on top of each other.

## Requirements

Visual Studio Code 1.85.0 or later.

## Development

Requires Node.js 22 or later.

```bash
npm ci            # install dependencies
npm run compile   # build to out/
npm test          # run the unit tests
npm run lint      # ESLint
npm run package   # build the .vsix
```

## Issues and Feedback

Found a bug or have a feature request? Please open an issue on the [GitHub repository](https://github.com/codewithabhishek-dev/comment-highlighter/issues).

## License

[MIT](LICENSE)
