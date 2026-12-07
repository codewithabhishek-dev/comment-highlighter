/**
 * Per-language lexical rules used by the comment scanner: which tokens start
 * comments and which constructs (strings, char literals) hide comment tokens.
 */

export interface QuoteSpec {
  open: string;
  /** Closing delimiter. Defaults to `open`. */
  close?: string;
  /** Escape character. Defaults to a backslash; `false` disables escapes. */
  escape?: string | false;
  /** Whether the string may span several lines. Unterminated single-line strings end at the line end. */
  multiline?: boolean;
  /** A doubled closing delimiter is a literal (SQL, PowerShell, YAML single quotes). */
  doubleClose?: boolean;
  /** Only a one-character or escaped literal ('a', '\n'); otherwise the quote is a lifetime/prime/digit separator. */
  charLiteral?: boolean;
  /** The quote only starts a string at the start of a line or after one of these characters (YAML values). */
  afterOnly?: string;
  /** Preceded by `@` the string is verbatim: no escapes, doubled quotes (C#). */
  verbatimAt?: boolean;
}

export interface LineSpec {
  token: string;
  /** Only a comment at the start of a word: after whitespace, line start or one of ;&|( (shell, YAML, Perl). */
  boundary?: boolean;
  /** Only a comment when nothing but whitespace precedes it on the line (Dockerfile). */
  lineStartOnly?: boolean;
  /** Not a comment when followed by this character (PHP attributes `#[`). */
  notFollowedBy?: string;
  /** Haskell/Elm rules: two or more dashes that are not part of an operator. */
  dashes?: boolean;
}

export interface BlockSpec {
  open: string;
  close: string;
  nested?: boolean;
  /** The opening token must be the first thing on its line (Ruby =begin). */
  lineStartOnly?: boolean;
}

export interface Syntax {
  line: LineSpec[];
  block: BlockSpec[];
  quotes: QuoteSpec[];
  /** Lua long brackets: --[[ ]] comments and [[ ]] strings. */
  luaBrackets?: boolean;
  /** CSS-like url(...) with an unquoted argument is not scanned (it may contain //). */
  cssUrl?: boolean;
  /** Markup languages: comments are <!-- -->; <script>/<style> contents use the languages below. */
  markup?: { scripts: boolean };
  /** Only the code between <?php ... ?> is scanned. */
  php?: boolean;
}

const DQ: QuoteSpec = { open: '"' };
const SQ: QuoteSpec = { open: "'" };
const DQ_ML: QuoteSpec = { open: '"', multiline: true };
const SQ_ML: QuoteSpec = { open: "'", multiline: true };
const CHAR: QuoteSpec = { open: "'", charLiteral: true };
const TRIPLE_DQ: QuoteSpec = { open: '"""', multiline: true };
const TRIPLE_SQ: QuoteSpec = { open: "'''", multiline: true };
const BACKTICK_ML: QuoteSpec = { open: '`', multiline: true };
const BACKTICK_RAW_ML: QuoteSpec = { open: '`', multiline: true, escape: false };

const SLASH_LINE: LineSpec[] = [{ token: '//' }];
const C_BLOCK: BlockSpec[] = [{ open: '/*', close: '*/' }];
const C_BLOCK_NESTED: BlockSpec[] = [{ open: '/*', close: '*/', nested: true }];
const HASH_LINE: LineSpec[] = [{ token: '#' }];
const HASH_BOUNDARY: LineSpec[] = [{ token: '#', boundary: true }];

const js: Syntax = { line: SLASH_LINE, block: C_BLOCK, quotes: [BACKTICK_ML, DQ, SQ] };
const css: Syntax = { line: [], block: C_BLOCK, quotes: [DQ, SQ], cssUrl: true };
const scss: Syntax = { line: SLASH_LINE, block: C_BLOCK, quotes: [DQ, SQ], cssUrl: true };

const shell: Syntax = {
  line: HASH_BOUNDARY,
  block: [],
  quotes: [{ open: "'", escape: false, multiline: true }, DQ_ML],
};
const yaml: Syntax = {
  line: HASH_BOUNDARY,
  block: [],
  quotes: [
    { open: '"', multiline: true, afterOnly: ':-,[{?' },
    { open: "'", escape: false, doubleClose: true, multiline: true, afterOnly: ':-,[{?' },
  ],
};
const lisp: Syntax = { line: [{ token: ';' }], block: [], quotes: [DQ_ML] };
const sql: Syntax = {
  line: [{ token: '--' }],
  block: C_BLOCK,
  quotes: [
    { open: "'", escape: false, doubleClose: true, multiline: true },
    { open: '"', escape: false, doubleClose: true, multiline: true },
    { open: '`', escape: false, multiline: true },
  ],
};
const haskell: Syntax = {
  line: [{ token: '--', dashes: true }],
  block: [{ open: '{-', close: '-}', nested: true }],
  quotes: [DQ, CHAR],
};
const ml: Syntax = {
  line: [],
  block: [{ open: '(*', close: '*)', nested: true }],
  quotes: [DQ_ML, CHAR],
};

const SYNTAXES: Record<string, Syntax> = {
  javascript: js,
  javascriptreact: js,
  typescript: js,
  typescriptreact: js,
  json: { line: SLASH_LINE, block: [], quotes: [DQ] },
  jsonc: { line: SLASH_LINE, block: C_BLOCK, quotes: [DQ] },
  java: { line: SLASH_LINE, block: C_BLOCK, quotes: [TRIPLE_DQ, DQ, CHAR] },
  csharp: { line: SLASH_LINE, block: C_BLOCK, quotes: [TRIPLE_DQ, { open: '"', verbatimAt: true }, CHAR] },
  cpp: { line: SLASH_LINE, block: C_BLOCK, quotes: [DQ, CHAR] },
  c: { line: SLASH_LINE, block: C_BLOCK, quotes: [DQ, CHAR] },
  go: { line: SLASH_LINE, block: C_BLOCK, quotes: [BACKTICK_RAW_ML, DQ, CHAR] },
  rust: { line: SLASH_LINE, block: C_BLOCK_NESTED, quotes: [DQ_ML, CHAR] },
  swift: { line: SLASH_LINE, block: C_BLOCK_NESTED, quotes: [TRIPLE_DQ, DQ] },
  kotlin: { line: SLASH_LINE, block: C_BLOCK_NESTED, quotes: [TRIPLE_DQ, DQ, CHAR] },
  scala: { line: SLASH_LINE, block: C_BLOCK_NESTED, quotes: [TRIPLE_DQ, DQ, CHAR] },
  dart: { line: SLASH_LINE, block: C_BLOCK_NESTED, quotes: [TRIPLE_DQ, TRIPLE_SQ, DQ, SQ] },
  php: {
    line: [{ token: '//' }, { token: '#', notFollowedBy: '[' }],
    block: C_BLOCK,
    quotes: [DQ_ML, SQ_ML, BACKTICK_ML],
    php: true,
  },
  css,
  scss,
  less: scss,
  python: { line: HASH_LINE, block: [], quotes: [TRIPLE_DQ, TRIPLE_SQ, DQ, SQ] },
  ruby: {
    line: HASH_LINE,
    block: [{ open: '=begin', close: '\n=end', lineStartOnly: true }],
    quotes: [DQ_ML, SQ_ML, BACKTICK_ML],
  },
  perl: { line: HASH_BOUNDARY, block: [], quotes: [DQ_ML, SQ_ML] },
  r: { line: HASH_LINE, block: [], quotes: [DQ_ML, SQ_ML] },
  julia: { line: HASH_LINE, block: [{ open: '#=', close: '=#', nested: true }], quotes: [TRIPLE_DQ, DQ, CHAR] },
  powershell: {
    line: HASH_LINE,
    block: [{ open: '<#', close: '#>' }],
    quotes: [{ open: '"', escape: '`', multiline: true }, { open: "'", escape: false, doubleClose: true, multiline: true }],
  },
  shell,
  shellscript: shell,
  bash: shell,
  sh: shell,
  zsh: shell,
  yaml,
  yml: yaml,
  dockerfile: { line: [{ token: '#', lineStartOnly: true }], block: [], quotes: [] },
  sql,
  lua: { line: [{ token: '--' }], block: [], quotes: [DQ, SQ], luaBrackets: true },
  haskell,
  elm: haskell,
  fsharp: { line: SLASH_LINE, block: [{ open: '(*', close: '*)', nested: true }], quotes: [TRIPLE_DQ, DQ_ML, CHAR] },
  ocaml: ml,
  clojure: lisp,
  scheme: lisp,
  racket: lisp,
  commonlisp: lisp,
  erlang: { line: [{ token: '%' }], block: [], quotes: [DQ_ML, SQ] },
  elixir: { line: HASH_LINE, block: [], quotes: [TRIPLE_DQ, TRIPLE_SQ, DQ_ML, SQ_ML] },
  html: { line: [], block: [], quotes: [], markup: { scripts: true } },
  vue: { line: [], block: [], quotes: [], markup: { scripts: true } },
  svelte: { line: [], block: [], quotes: [], markup: { scripts: true } },
  xml: { line: [], block: [], quotes: [], markup: { scripts: false } },
  markdown: { line: [], block: [], quotes: [], markup: { scripts: false } },
};

/** Syntax used for the contents of <script> and <style> elements in markup files. */
export const SCRIPT_SYNTAX: Syntax = js;
export const STYLE_SYNTAX: Syntax = css;
export const STYLE_SYNTAX_PREPROCESSOR: Syntax = scss;

export function getSyntax(languageId: string): Syntax | undefined {
  return SYNTAXES[languageId.toLowerCase()];
}

export function supportedLanguageIds(): string[] {
  return Object.keys(SYNTAXES);
}
