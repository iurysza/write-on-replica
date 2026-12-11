// The document's data shapes, shared by every pure module under web/src/doc, keys and ai.
// Type-only: imported with `import type`, so Node never loads this file.

/** A place in the document: an offset into the text of block `block`. */
export interface Pos {
  block: number;
  offset: number;
}

/** A stretch of the document from `start` to `end`. */
export interface Range {
  start: Pos;
  end: Pos;
}

/** What a selection looks like to the pure modules: two positions, maybe in reverse. */
export interface Selection {
  anchor: Pos;
  focus: Pos;
}

/** The marks a run can carry besides its group: each is either true or absent. */
export type MarkFlag = 'ghost' | 'bold' | 'italic' | 'code';

export interface Marks {
  vid?: string;
  ghost?: boolean;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

/** A piece of a block's text with the same marks throughout. */
export interface Run extends Marks {
  text: string;
}

export type RichBlockKind = 'code' | 'quote' | 'ul' | 'ol';

export type BlockKind = 'p' | 'h' | RichBlockKind | 'blank';

/** One line of the document. `level` is set on headings, `vid` on a paragraph group. */
export interface Block {
  kind: BlockKind;
  level?: number;
  vid?: string;
  runs: Run[];
}

// --- alternative groups ----------------------------------------------------------------------

export type Scope = 'word' | 'sentence' | 'paragraph';

/** An alternative group: one stretch of the document and the versions written for it. */
export interface VariantGroup {
  scope: Scope;
  variants: string[];
  active: number;
  ai?: string[];
}

export type Groups = Record<string, VariantGroup>;

// --- review items ----------------------------------------------------------------------------

export type ReviewKind = 'general' | 'comment' | 'suggestion';

export type ReviewScope = 'document' | 'paragraph' | 'inline';

export type ReviewStatus = 'open' | 'applied' | 'resolved';

/** Where a paragraph or inline review item points, and the text it was made against. */
export interface ReviewAnchor {
  block: number;
  start: number;
  end: number;
  quote: string;
  contentHash?: string;
  contextBefore?: string;
  contextAfter?: string;
  detached?: boolean;
}

export interface ReviewItem {
  id: string;
  kind: ReviewKind;
  scope: ReviewScope;
  body: string;
  status: ReviewStatus;
  createdAt: number;
  author?: string;
  suggestion?: string;
  anchor?: ReviewAnchor;
}

/** The anchor of a review item as one tagged value (M12). */
export type AnchorState =
  | { kind: 'document' }
  | {
      kind: 'attached' | 'detached';
      block: number;
      start: number;
      end: number;
      quote: string;
      contentHash: string;
    };

// --- the document in memory ------------------------------------------------------------------

/** A document in memory: the editor's html, its groups, the overflow and any review items. */
export interface DocState {
  html: string;
  groups: Groups;
  overflow: string;
  reviews?: ReviewItem[];
}
