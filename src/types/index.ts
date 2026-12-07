/**
 * Shared TypeScript types for Comment Highlighter extension
 */

import * as vscode from 'vscode';

/**
 * Configuration options for highlighting
 */
export interface HighlightOptions {
  /** Background color for the highlight (hex or CSS color name) */
  color: string;
  /** Optional category linked to this highlight */
  categoryId?: string;
}

/**
 * Represents a comment range in the document
 */
export interface CommentRange {
  /** The range of the comment */
  range: vscode.Range;
  /** The comment syntax used (e.g., '//', '#', '--') */
  commentSyntax: string;
  /** Whether this is a block comment */
  isBlockComment: boolean;
}

/**
 * Result of comment detection
 */
export interface CommentDetectionResult {
  /** Whether the selection is inside a comment */
  isInComment: boolean;
  /** The first (or only) range to highlight, if the selection is in a comment */
  commentRange?: CommentRange;
  /** Every range to highlight: one per comment line, or one for a block comment */
  ranges?: vscode.Range[];
  /** The selected text */
  selectedText: string;
}

