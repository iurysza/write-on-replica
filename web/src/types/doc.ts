export interface Pos {
  block: number;
  offset: number;
}

export interface Range {
  start: Pos;
  end: Pos;
}

export interface Selection {
  anchor: Pos;
  focus: Pos;
}

export type MarkFlag = 'ghost' | 'bold' | 'italic' | 'code';

export interface Marks {
  vid?: string;
  ghost?: boolean;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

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

export type Scope = 'word' | 'sentence' | 'paragraph';

export interface VariantGroup {
  scope: Scope;
  variants: string[];
  active: number;
  ai?: string[];
}

export type Groups = Record<string, VariantGroup>;

export type ReviewKind = 'general' | 'comment' | 'suggestion';

export type ReviewScope = 'document' | 'paragraph' | 'inline';

export type ReviewStatus = 'open' | 'applied' | 'resolved';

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

export interface DocState {
  html: string;
  groups: Groups;
  overflow: string;
  reviews?: ReviewItem[];
}
