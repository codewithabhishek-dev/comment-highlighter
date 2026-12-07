import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { getSyntax, supportedLanguageIds } from '../utils/commentSyntax';
import { scanComments } from '../utils/commentScanner';

/** The text of every comment found (marker and surrounding padding removed). */
function comments(lang: string, text: string): string[] {
  const syntax = getSyntax(lang);
  assert.ok(syntax, `language ${lang} is supported`);
  return scanComments(text, syntax).map(r => text.slice(r.contentStart, r.contentEnd).trim());
}

test('unsupported languages have no comments', () => {
  assert.equal(getSyntax('plaintext'), undefined);
});

test('every language id of the manifest activation list that has comments is supported', () => {
  const ids = supportedLanguageIds();
  for (const id of ['shellscript', 'javascriptreact', 'typescriptreact', 'jsonc', 'php', 'vue', 'svelte', 'sql']) {
    assert.ok(ids.includes(id), id);
  }
});

// ---- ISSUE 1: comment symbols inside strings are never comments ----

test('JS/TS: comment tokens inside strings, template literals and escaped quotes', () => {
  assert.deepEqual(comments('javascript', 'const u = "http://x.com"; // real\n'), ['real']);
  assert.deepEqual(comments('typescript', `const a = '//no'; const b = "/*no*/"; /* yes */\n`), ['yes']);
  assert.deepEqual(comments('javascript', 'const a = "x\\"//still string" // c\n'), ['c']);
  assert.deepEqual(comments('javascript', 'const t = `line1 // no\nline2 /* no */`;\n// yes\n'), ['yes']);
  assert.deepEqual(comments('javascriptreact', 'const a = <b title="//x"/>; // c\n'), ['c']);
});

test('JS: unterminated string ends at the line end and does not swallow later comments', () => {
  assert.deepEqual(comments('javascript', 'const a = "oops\n// still found\n'), ['still found']);
});

test('Python: "#" inside strings, triple-quoted docstrings and prefixes', () => {
  assert.deepEqual(comments('python', 's = "#tag"; delete_all()\n'), []);
  assert.deepEqual(comments('python', "x = '#a' # real\n"), ['real']);
  assert.deepEqual(comments('python', 'def f():\n    """doc # not\n    # still not\n    """\n    return 1  # yes\n'), ['yes']);
  assert.deepEqual(comments('python', "s = '''# no''' # yes\n"), ['yes']);
});

test('Shell: # only starts a comment at a word boundary; quotes hide it', () => {
  assert.deepEqual(comments('shellscript', 'echo $# # one\n'), ['one']);
  assert.deepEqual(comments('shellscript', 'echo ${#a} # two\n'), ['two']);
  assert.deepEqual(comments('shellscript', 'echo "a # b" # three\n'), ['three']);
  assert.deepEqual(comments('shellscript', "echo 'it # no' # four\n"), ['four']);
  assert.deepEqual(comments('bash', 'echo a#b # five\n'), ['five']);
  assert.deepEqual(comments('shellscript', 'echo a\\# b # six\n'), ['six']);
  assert.deepEqual(comments('shellscript', '#!/bin/sh\n'), ['!/bin/sh']);
});

test('YAML: quoted values hide #, a plain apostrophe does not start a string', () => {
  assert.deepEqual(comments('yaml', 'key: "a # b"  # c\n'), ['c']);
  assert.deepEqual(comments('yaml', "key: 'it''s # no' # c\n"), ['c']);
  assert.deepEqual(comments('yaml', "msg: don't # c\n"), ['c']);
  assert.deepEqual(comments('yaml', 'url: http://x.com#frag # c\n'), ['c']);
});

test('SQL: -- and /* inside quoted text are not comments, doubled quotes escape', () => {
  assert.deepEqual(comments('sql', `select '--x', "a--b" -- c\n`), ['c']);
  assert.deepEqual(comments('sql', `select 'it''s -- no' -- yes\n`), ['yes']);
});

test('CSS/SCSS/Less: unquoted url() is skipped, strings hide tokens', () => {
  assert.deepEqual(comments('scss', 'a { background: url(http://x.com/a.png); // real\n}\n'), ['real']);
  assert.deepEqual(comments('css', 'a { content: "/* no */"; } /* yes */\n'), ['yes']);
  assert.deepEqual(comments('less', 'a { b: url("//cdn.x/y.png"); // real\n}\n'), ['real']);
});

test('Lua: long brackets, strings and plain comments', () => {
  const src = 'print("--no") -- c\n--[[ block ]]\n--[==[ b2 ]==]\nlocal s = [[ -- no ]]\n';
  assert.deepEqual(comments('lua', src), ['c', 'block', 'b2']);
});

test('Haskell: -- inside operators is not a comment; nested block comments', () => {
  assert.deepEqual(comments('haskell', "x = a |-- b\n-- c\nf' = 1 -- d\n{- e {- nested -} still -}\n"), ['c', 'd', "e {- nested -} still"]);
});

test('Rust: lifetimes and char literals do not hide comments; nested block comments', () => {
  assert.deepEqual(comments('rust', "fn f<'a>(x: &'a str) { // c\n let c = '/'; // d\n /* a /* nested */ b */ }\n"), ['c', 'd', 'a /* nested */ b']);
});

test('C/C++/Java/C#/Go: char literals, digit separators, raw and verbatim strings', () => {
  assert.deepEqual(comments('cpp', "int x = 1'000; // c\n"), ['c']);
  assert.deepEqual(comments('c', "char q = '\"'; // c\n"), ['c']);
  assert.deepEqual(comments('java', 'String s = """\n // no\n"""; // yes\n'), ['yes']);
  assert.deepEqual(comments('csharp', 'var s = @"C:\\dir\\"; // c\n'), ['c']);
  assert.deepEqual(comments('go', 'var s = `raw // no`\n// yes\n'), ['yes']);
});

test('Ruby: =begin/=end blocks and interpolation', () => {
  assert.deepEqual(comments('ruby', '=begin\nblock\n=end\nputs "#{x}" # c\n'), ['block', 'c']);
});

test('PowerShell: block comments, escaped quotes', () => {
  assert.deepEqual(comments('powershell', `<# b #> $a = "#no" # c\n$b = 'it''s #no' # d\n`), ['b', 'c', 'd']);
});

test('Dockerfile: only whole-line comments', () => {
  assert.deepEqual(comments('dockerfile', '# c\nRUN echo a # not a comment\n'), ['c']);
});

test('Perl/R/Elixir/Erlang/Lisp/ML/F#/Dart/Julia: tokens and strings', () => {
  assert.deepEqual(comments('perl', 'print "#no"; $#a; # yes\n'), ['yes']);
  assert.deepEqual(comments('r', 'x <- "#no" # yes\n'), ['yes']);
  assert.deepEqual(comments('elixir', 'x = "#{y} # no" # yes\n'), ['yes']);
  assert.deepEqual(comments('erlang', 'X = "50%", % yes\n'), ['yes']);
  assert.deepEqual(comments('clojure', '(def s "a ; no") ; yes\n'), ['yes']);
  assert.deepEqual(comments('ocaml', 'let s = "(* no *)" (* yes *)\n'), ['yes']);
  assert.deepEqual(comments('fsharp', 'let s = "// no" // yes\n'), ['yes']);
  assert.deepEqual(comments('dart', "var s = '// no'; // yes\n"), ['yes']);
  assert.deepEqual(comments('julia', 'x = "#no" # yes\n#= block =#\n'), ['yes', 'block']);
});

// ---- ISSUE 12: SQL block comments, PHP #, Vue/Svelte script comments ----

test('SQL block comments', () => {
  assert.deepEqual(comments('sql', '/* multi\n line */ select 1; -- tail\n'), ['multi\n line', 'tail']);
});

test('PHP: # and // comments, #[ attributes are not comments, HTML outside <?php is not code', () => {
  const src = '<?php $a = "#x"; # c\n// d\n#[Attr]\n/* e */ ?>\n<p>don\'t # no // no</p>\n<?php // f ?>\n';
  assert.deepEqual(comments('php', src), ['c', 'd', 'e', 'f']);
  assert.deepEqual(comments('php', '$a = 1; # whole file is code\n'), ['whole file is code']);
});

test('Vue and Svelte: comments in <script> and <style>, plus HTML comments, but not template text', () => {
  const vue = [
    '<template><div>don\'t // no <!-- html --></div></template>',
    '<script>',
    'const a = "//x"; // js',
    '</script>',
    '<style lang="scss">',
    '// scss line',
    '/* css */',
    '</style>',
  ].join('\n');
  assert.deepEqual(comments('vue', vue), ['html', 'js', 'scss line', 'css']);
  const svelte = '<script lang="ts">\n  let a = 1; /* ts */\n</script>\n<p>// not a comment</p>\n<!-- h -->\n';
  assert.deepEqual(comments('svelte', svelte), ['ts', 'h']);
});

test('HTML/XML/Markdown: only <!-- --> comments', () => {
  assert.deepEqual(comments('html', '<p>// no</p><!-- yes --><script>// js\n</script>'), ['yes', 'js']);
  assert.deepEqual(comments('xml', '<a>// no</a><!-- yes -->'), ['yes']);
  assert.deepEqual(comments('markdown', '# Title // no\n<!-- yes -->\n'), ['yes']);
});

test('JSON and JSONC', () => {
  assert.deepEqual(comments('jsonc', '{ "a": "//no" } // yes\n/* b */\n'), ['yes', 'b']);
});

test('CRLF line endings do not leak \\r into line comments', () => {
  const text = '// a\r\nx = 1 // b\r\n';
  const syntax = getSyntax('javascript')!;
  const regions = scanComments(text, syntax);
  assert.deepEqual(regions.map(r => text.slice(r.contentStart, r.contentEnd)), [' a', ' b']);
});

test('an unterminated block comment runs to the end of the file', () => {
  assert.deepEqual(comments('javascript', 'a(); /* never closed\nstill comment'), ['never closed\nstill comment']);
});

test('scanning a large file stays fast', () => {
  const line = 'const value = "http://example.com/a//b"; // note\n';
  const text = line.repeat(50_000); // ~2.4 MB
  const started = Date.now();
  const regions = scanComments(text, getSyntax('javascript')!);
  assert.equal(regions.length, 50_000);
  assert.ok(Date.now() - started < 3000, 'scan took too long');
});
