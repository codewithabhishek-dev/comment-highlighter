// Comment Highlighter demo (JavaScript)
// TRY IT: select a few words in a comment, then right-click -> Highlight Comment.

const url = "http://example.com//path"; // select only the word 'select' here

/*
 * A multi-line block comment.
 * Select from "first" to "third": each line is highlighted
 * without painting the indentation in between.
 *
 * first line of text
 * second line of text
 * third line of text
 */

// Two consecutive line comments: select both lines at once.
// The second marker is never highlighted.
function demo() {
  return 1; // right-click a highlight to see "Remove Highlight"
}
