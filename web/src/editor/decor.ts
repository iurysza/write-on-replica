// The marks that show where alternatives are (design spec 6.2): an underline with dots
// beneath it for a word, a lower underline ending in dots for a sentence, and a bar in the
// margin for a paragraph. They are drawn in an SVG laid over the page, from where the
// text is; nothing is added to the text itself. The tint behind the group under the
// pointer (6.3) is drawn the same way, in a layer beneath the text.

import { wobblePath } from './wobble.ts';
import { createSelectionPainter } from './selection-paint.ts';
import type { Editor } from './editor.ts';
import type { ReviewItem, ReviewKind, VariantGroup } from '../types/doc.ts';

/** A line of a group's text in window coordinates, as `Decor.lines` gives it. */
export interface DecorLine {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** The CSS font shorthand the line is set in. */
  font: string;
  /** The group's text, for a group that sits on one line. */
  text?: string | null;
}

export type ReviewPulseMode = 'focus' | 'arrive';

export interface ReviewInteractHandlers {
  onClick?: ((id: string) => void) | null;
  onHover?: ((id: string | null) => void) | null;
}

export interface AppliedRange {
  block?: number;
  start?: number;
  end?: number;
  scope?: string;
}

/** The marks for the groups, the hover tint and the review highlights over the page. */
export interface Decor {
  draw(): void;
  schedule(): void;
  lines(vid: string): DecorLine[];
  setRows(vid: string | null, rows?: number): void;
  setScale(next: number): void;
  setHover(vid: string | null): void;
  setCaret(vid: string | null): void;
  setReviewState(state?: { activeId?: string | null; hoveredId?: string | null }): void;
  onReviewInteract(handlers?: ReviewInteractHandlers): void;
  pulseReview(id: string | null | undefined, mode?: ReviewPulseMode): void;
  flashAppliedRange(range?: AppliedRange): void;
}

type MarkScope = 'word' | 'sentence' | 'paragraph';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A line of a group's text relative to the overlay: no bottom is needed there. */
interface Line {
  left: number;
  right: number;
  top: number;
}

interface Layout {
  target: HTMLElement;
  scope: MarkScope;
  lines: Line[];
  ascent: number;
}

interface Grid {
  line: number;
  filled: number;
  ring: number;
  x(center: number): number;
  y(center: number): number;
}

interface TintBox extends Box {
  name: MarkScope;
  lead: number;
  trail: number;
}

interface ReviewBox {
  role: 'hl' | 'bar';
  scope: 'paragraph' | 'inline';
  id: string;
  kind: ReviewKind;
  active: boolean;
  hovered: boolean;
  resolved: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Draw = (group: SVGGElement, model: VariantGroup, vid: string, lines: Line[], ascent: number, grid: Grid, count: number) => void;

const SVG = 'http://www.w3.org/2000/svg';

// Measured from the clips, in px. Heights are from the text baseline, downward.
const DOT_PITCH = 5; // a 3px dot and 2px of air
const DOT_SIZE = 3; // across, for the filled dot and for a ring with its line
const RING_LINE = 0.5; // one pixel of the display the clips were made on

// `lead` and `trail` are the lengths over which a stroke fades in and out, like a pen
// touching down and lifting off.
const WORD = { line: 3.8, dots: 7.9, lead: 6, trail: 7 };
const SENTENCE = { line: 9.8, dots: 9.05, gap: 2.2, lead: 18, trail: 2 };
const PARAGRAPH = { left: 19.1, above: 18.2, below: 3.85, dots: 5.65, dotsDown: 0.6, lead: 7, trail: 7 };

type WordMarkSize = typeof WORD;

type SentenceMarkSize = typeof SENTENCE;

type ParagraphMarkSize = typeof PARAGRAPH;

// The tint under a hovered group: how far it reaches past the text at each end, above and
// below the baseline, and the lengths over which its ends fade.
const TINT = {
  word: { before: 1, after: 0.5, above: 20.45, below: 9.3, lead: 8, trail: 8 },
  sentence: { before: 0, after: -1, above: 20.55, below: 13, lead: 13, trail: 12 },
};

type TintSize = typeof TINT.word;

/** How many rows the panel lists for group `vid` (null when the panel has let go). */
interface ListedRows {
  vid: string | null;
  rows: number;
}

type Tint = { word: TintSize; sentence: TintSize };

function el<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name);

  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));

  return node;
}

/**
 * Where dots go on a display with `ratio` pixels to the px, for marks drawn from `origin`.
 * A dot is three px across. Drawn between the display's pixels it is smeared into its
 * neighbors, and on a display with one pixel to the px it can hardly be seen; so each dot
 * is seated with its edges on pixel edges, and a ring's line is never thinner than a pixel.
 */
function dotGrid(origin: DOMRect, ratio: number): Grid {
  const whole = (length: number): number => Math.max(1, Math.round(length * ratio)) / ratio;
  const size = whole(DOT_SIZE);
  const line = Math.max(RING_LINE, 1 / ratio);
  const seat = (center: number, from: number): number => Math.round((from + center - size / 2) * ratio) / ratio + size / 2 - from;

  return {
    line,
    filled: size / 2,
    ring: (size - line) / 2, // radius of the ring's center line
    x: (center: number) => seat(center, origin.left),
    y: (center: number) => seat(center, origin.top),
  };
}

/** How far below the top of an inline box its text baseline sits, for an element's font. */
function measureAscent(source: Element): number {
  const style = getComputedStyle(source);
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none';
  host.style.fontFamily = style.fontFamily;
  host.style.fontSize = style.fontSize;
  host.style.fontWeight = style.fontWeight;
  host.style.fontStyle = style.fontStyle;
  const text = document.createElement('span');
  text.textContent = 'x';
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  text.append(probe);
  host.append(text);
  document.body.append(host);
  const ascent = probe.getBoundingClientRect().top - text.getBoundingClientRect().top;
  host.remove();

  return ascent;
}

/** One box per line of text, top to bottom, from the boxes the browser reports. */
function lineBoxes(rects: Iterable<DOMRect>): Box[] {
  const lines: Box[] = [];

  for (const rect of rects) {
    if (rect.width <= 0 && rect.height <= 0) continue;
    const line = lines.find((l) => Math.abs(l.top - rect.top) < rect.height / 2);

    if (line) {
      line.left = Math.min(line.left, rect.left);
      line.right = Math.max(line.right, rect.right);
      line.bottom = Math.max(line.bottom, rect.bottom);
    } else {
      lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
  }

  return lines.sort((a, b) => a.top - b.top);
}

/**
 * Draws and keeps up to date the marks for `editor`'s groups inside `svg`, and the hover
 * tint inside `underlay`. Both must lie over the page with the same origin, the svg above
 * the text and the underlay below it.
 */
export function createDecor({ svg, underlay, editor }: { svg: SVGSVGElement; underlay: HTMLElement; editor: Editor }): Decor {
  const ascents = new Map<string, number>(); // kind of line -> ascent
  // The measurements above are for text at its usual size. For larger or smaller text
  // (features/textsize.js) the distances from the text grow or shrink with it; the dots
  // stay the size they are.
  let scale = 1;
  let word: WordMarkSize = WORD;
  let sentence: SentenceMarkSize = SENTENCE;
  let paragraph: ParagraphMarkSize = PARAGRAPH;
  let tint: Tint = TINT;

  // Every value of a size is a length: each is multiplied by the scale, and the keys stay.
  const scaled = <T extends Record<string, number>>(lengths: T): T => {
    const out = { ...lengths };

    for (const name in lengths) {
      const value: number = lengths[name];
      Object.assign(out, { [name]: value * scale });
    }

    return out;
  };

  // The marks as they stand, by group: { key, node }. A mark is drawn again only when its
  // key changes, which is everything its shape depends on. Most keystrokes move nothing.
  const drawn = new Map<string, { key: string; node: SVGGElement }>();
  let tintKey = '';
  let reviewKey = '';
  let reviewActiveId: string | null = null;
  let reviewHoveredId: string | null = null;
  let reviewClickHandler: ((id: string) => void) | null = null;
  let reviewHoverHandler: ((id: string | null) => void) | null = null;
  let queued = false;
  let serial = 0;
  let hovered: string | null = null; // id of the group to tint: the one under the pointer
  let careted: string | null = null; // and the one the caret is on

  // Split #underlay into dedicated layers so review highlights and applied-suggestion
  // flashes never collide with alternatives hover/caret tints or custom selection masks.
  const tintLayer = document.createElement('div');
  tintLayer.className = 'tint-layer';
  const selectionLayer = document.createElement('div');
  selectionLayer.className = 'selection-layer';
  const reviewLayer = document.createElement('div');
  reviewLayer.className = 'review-layer';
  const flashLayer = document.createElement('div');
  flashLayer.className = 'flash-layer';
  underlay.replaceChildren(tintLayer, selectionLayer, reviewLayer, flashLayer);
  // The underlay always sits inside the page it is laid over (index.html).
  const page = underlay.parentElement ?? underlay;
  const selectionPainter = createSelectionPainter({ layer: selectionLayer, editor, page });

  /** The review bar an event happened on, if any. */
  const barOf = (event: Event): HTMLElement | null => {
    const target = event.target;
    const bar = target instanceof Element ? target.closest('.review-bar') : null;

    return bar instanceof HTMLElement ? bar : null;
  };

  reviewLayer.addEventListener('mousedown', (event) => {
    if (barOf(event)) event.preventDefault();
  });
  reviewLayer.addEventListener('click', (event) => {
    const id = barOf(event)?.dataset.reviewId;

    if (id) reviewClickHandler?.(id);
  });
  reviewLayer.addEventListener('mouseover', (event) => {
    const id = barOf(event)?.dataset.reviewId;

    if (id) reviewHoverHandler?.(id);
  });
  reviewLayer.addEventListener('mouseout', (event) => {
    if (barOf(event)) reviewHoverHandler?.(null);
  });
  // The group the panel is working on has a dot for every row of the panel's list, which
  // can be longer than the group: the empty row, the row that is asking, suggestions
  // arriving. In the clips the dots under the word keep step with that list.
  let listed: ListedRows = { vid: null, rows: 0 };
  const dotsFor = (vid: string, model: VariantGroup): number => (vid === listed.vid ? Math.max(model.variants.length, listed.rows) : model.variants.length);

  /** Measures and caches ascent per block style (heading levels, code blocks, body prose). */
  function ascentOf(element: HTMLElement): number {
    const line = element.tagName === 'P' ? element : element.closest('p');
    const heading = line?.dataset.h;
    const key = heading ? `h${heading}` : line?.hasAttribute('data-code') ? 'code' : 'text';
    const known = ascents.get(key);

    if (known !== undefined) return known;
    const ascent = measureAscent(element);
    ascents.set(key, ascent);

    return ascent;
  }

  /** A stroke along one axis that fades in over `lead` px and out over `trail` px. */
  function stroke(
    group: SVGGElement,
    { from, to, across, seed, lead, trail, vertical = false, amp = 0.3 }: { from: number; to: number; across: number; seed: string; lead: number; trail: number; vertical?: boolean; amp?: number },
  ): void {
    const length = to - from;

    if (!(length > 0.5)) return;
    const d = wobblePath({ x0: from, x1: to, y: across, seed, amp, vertical });
    const id = `decor-fade-${(serial += 1)}`;
    const along = vertical ? { x1: 0, y1: from, x2: 0, y2: to } : { x1: from, y1: 0, x2: to, y2: 0 };
    const gradient = el('linearGradient', { id, gradientUnits: 'userSpaceOnUse', ...along });
    const start = Math.min(lead, length * 0.3) / length;
    const end = 1 - Math.min(trail, length * 0.15) / length;
    const stops: Array<[number, number]> = [[0, 0], [start, 1], [end, 1], [1, 0]];

    for (const [offset, opacity] of stops) {
      gradient.append(el('stop', { offset, 'stop-color': 'currentColor', 'stop-opacity': opacity }));
    }

    group.append(gradient, el('path', { class: 'line', d, stroke: `url(#${id})` }));
  }

  /** `count` dots at `place(index)`, moved onto whole pixels; the showing variant's is filled. */
  function dots(group: SVGGElement, model: VariantGroup, count: number, grid: Grid, place: (index: number) => [number, number]): void {
    for (let index = 0; index < count; index++) {
      const active = index === model.active;
      const [cx, cy] = place(index);
      group.append(el('circle', { class: active ? 'dot active' : 'dot', cx: grid.x(cx), cy: grid.y(cy), r: active ? grid.filled : grid.ring }));
    }
  }

  const drawWord: Draw = (group, model, vid, lines, ascent, grid, count) => {
    lines.forEach((line, index) => {
      stroke(group, { from: line.left, to: line.right - 0.5, across: line.top + ascent + word.line, seed: `${vid}:${index}`, lead: word.lead, trail: word.trail });
    });
    // Dots sit in 5px cells, the row of cells centered under the last line of the word.
    const last = lines[lines.length - 1];

    if (!last) return;
    const first = (last.left + last.right) / 2 - (count * DOT_PITCH) / 2 + DOT_SIZE / 2;
    dots(group, model, count, grid, (index) => [first + index * DOT_PITCH, last.top + ascent + word.dots]);
  };

  const drawSentence: Draw = (group, model, vid, lines, ascent, grid, count) => {
    // The dots take the end of the last line; the underline stops short of them.
    const reserved = count * DOT_PITCH;
    lines.forEach((line, index) => {
      const final = index === lines.length - 1;
      stroke(group, {
        from: line.left,
        to: final ? line.right - reserved - sentence.gap : line.right,
        across: line.top + ascent + sentence.line,
        seed: `${vid}:${index}`,
        lead: index === 0 ? sentence.lead : sentence.trail,
        trail: sentence.trail,
        amp: 0.25,
      });
    });
    const last = lines[lines.length - 1];

    if (!last) return;
    const first = last.right - reserved + DOT_SIZE / 2;
    dots(group, model, count, grid, (index) => [first + index * DOT_PITCH, last.top + ascent + sentence.dots]);
  };

  const drawParagraph: Draw = (group, model, vid, lines, ascent, grid, count) => {
    const firstLine = lines[0];
    const lastLine = lines[lines.length - 1];

    if (!firstLine || !lastLine) return;
    const x = lines.reduce((left, line) => Math.min(left, line.left), Infinity) - paragraph.left;
    const top = firstLine.top + ascent - paragraph.above;
    const bottom = lastLine.top + ascent + paragraph.below;
    stroke(group, { from: top, to: bottom, across: x, seed: vid, lead: paragraph.lead, trail: paragraph.trail, vertical: true, amp: 0.4 });
    const first = (top + bottom) / 2 + paragraph.dotsDown - ((count - 1) * DOT_PITCH) / 2;
    dots(group, model, count, grid, (index) => [x - paragraph.dots, first + index * DOT_PITCH]);
  };

  // One range for every measurement: a live Range costs each later change to the text
  // something until it is collected, and this is asked many times a second.
  let probe: Range | null = null;

  /** The boxes the browser reports for a group's text: of its span, or of all the text in its paragraph. */
  function rectsOf(target: Element): DOMRectList {
    if (target.tagName !== 'P') return target.getClientRects();
    probe ??= document.createRange();
    probe.selectNodeContents(target);

    return probe.getClientRects();
  }

  /** Where a group's text is: its lines, relative to `origin`, and how to read them. */
  function layoutOf(target: HTMLElement, model: VariantGroup, origin: DOMRect): Layout | null {
    const block = target.tagName === 'P';
    const lines = lineBoxes(rectsOf(target)).map((line) => ({ left: line.left - origin.left, right: line.right - origin.left, top: line.top - origin.top }));

    if (lines.length === 0) return null;
    const scope: MarkScope = block ? 'paragraph' : model.scope === 'sentence' ? 'sentence' : 'word';

    return { target, scope, lines, ascent: ascentOf(target) };
  }

  function mark(vid: string, model: VariantGroup, { scope, lines, ascent }: Layout, grid: Grid): SVGGElement {
    const group = el('g', { class: `mark ${scope}`, 'data-vid': vid, 'data-scope': scope });
    const count = dotsFor(vid, model);

    if (scope === 'paragraph') drawParagraph(group, model, vid, lines, ascent, grid, count);
    else if (scope === 'sentence') drawSentence(group, model, vid, lines, ascent, grid, count);
    else drawWord(group, model, vid, lines, ascent, grid, count);

    return group;
  }

  /** The boxes to tint for a group, relative to `origin`, each with the lengths its ends fade over. */
  function tintBoxes({ target, scope, lines, ascent }: Layout, origin: DOMRect): TintBox[] {
    if (scope === 'paragraph') {
      const box = target.getBoundingClientRect();

      return [{ name: 'paragraph', left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top, lead: 0, trail: 0 }];
    }

    // One piece per line; only the outer ends of the whole run fade.
    const reach = tint[scope];

    return lines.map((line, index): TintBox => {
      const first = index === 0;
      const last = index === lines.length - 1;
      const baseline = line.top + ascent;

      return {
        name: scope,
        left: line.left - (first ? reach.before : 0),
        right: line.right + (last ? reach.after : 0),
        top: baseline - reach.above,
        bottom: baseline + reach.below,
        lead: first ? reach.lead : 0,
        trail: last ? reach.trail : 0,
      };
    });
  }

  function tintPiece(box: TintBox): HTMLDivElement {
    const div = document.createElement('div');
    div.className = `tint ${box.name}`;
    Object.assign(div.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` });

    if (box.name !== 'paragraph') {
      div.style.setProperty('--lead', `${box.lead}px`);
      div.style.setProperty('--trail', `${box.trail}px`);
    }

    return div;
  }

  const fixed = (value: number): string => value.toFixed(2);
  const reducedMotion = (): boolean => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  /** Computes highlight boxes for a single anchored review item, relative to `origin`. */
  function reviewBoxes(item: ReviewItem, origin: DOMRect): ReviewBox[] {
    const anchor = item.anchor;

    if (!anchor || anchor.detached) return [];
    const block = editor.blocks[anchor.block];

    if (!block) return [];
    const target = editor.blockElement(anchor.block);

    if (!target) return [];

    if (item.scope === 'paragraph') {
      const lines = lineBoxes(rectsOf(target));
      const firstLine = lines[0];
      const lastLine = lines[lines.length - 1];

      if (!firstLine || !lastLine) return [];
      const blockRect = target.getBoundingClientRect();
      const top = firstLine.top - origin.top - 2;
      const bottom = lastLine.bottom - origin.top + 2;
      const height = Math.max(8, bottom - top);

      return [
        {
          role: 'hl',
          scope: 'paragraph',
          id: item.id,
          kind: item.kind,
          active: item.id === reviewActiveId,
          hovered: item.id === reviewHoveredId,
          resolved: item.status !== 'open',
          left: blockRect.left - origin.left - 4,
          top,
          width: blockRect.width + 8,
          height,
        },
        {
          role: 'bar',
          scope: 'paragraph',
          id: item.id,
          kind: item.kind,
          active: item.id === reviewActiveId,
          hovered: item.id === reviewHoveredId,
          resolved: item.status !== 'open',
          left: blockRect.right - origin.left + 14,
          top: top + 2,
          width: 3,
          height: Math.max(6, height - 4),
        },
      ];
    }

    if (anchor.end <= anchor.start) return [];
    const range = editor.rangeFor(anchor.block, anchor.start, anchor.end);
    const lines = lineBoxes(range.getClientRects());

    if (!lines.length) return [];

    return lines.map((line): ReviewBox => ({
      role: 'hl',
      scope: 'inline',
      id: item.id,
      kind: item.kind,
      active: item.id === reviewActiveId,
      hovered: item.id === reviewHoveredId,
      resolved: item.status !== 'open',
      left: line.left - origin.left - 2,
      top: line.top - origin.top - 1,
      width: Math.max(4, line.right - line.left + 4),
      height: Math.max(8, line.bottom - line.top + 3),
    }));
  }

  function reviewPiece(box: ReviewBox): HTMLDivElement {
    const div = document.createElement('div');

    const classes = [
      box.role === 'bar' ? 'review-bar' : `review-hl ${box.scope}`,
      box.kind === 'suggestion' ? 'is-suggestion' : 'is-comment',
    ];

    if (box.active) classes.push('is-active');

    if (box.hovered) classes.push('is-hovered');

    if (box.resolved) classes.push('is-resolved');
    div.className = classes.join(' ');
    div.dataset.reviewId = box.id;
    Object.assign(div.style, {
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });

    return div;
  }

  function drawReviews(origin: DOMRect): void {
    const items = editor.reviews ?? [];
    const boxes: ReviewBox[] = [];

    for (const item of items) {
      if (item.scope === 'document' || !item.anchor || item.anchor.detached) continue;

      if (item.status !== 'open' && item.id !== reviewActiveId) continue;
      boxes.push(...reviewBoxes(item, origin));
    }

    const nextKey = boxes
      .map(
        (b) =>
          `${b.role}|${b.scope}|${b.id}|${b.kind}|${b.active ? 1 : 0}|${b.hovered ? 1 : 0}|${b.resolved ? 1 : 0}|${fixed(b.left)}|${fixed(b.top)}|${fixed(b.width)}|${fixed(b.height)}`,
      )
      .join(';');

    if (nextKey !== reviewKey) {
      reviewKey = nextKey;
      reviewLayer.replaceChildren(...boxes.map(reviewPiece));
    }
  }

  function spawnOverlayRects(rects: readonly OverlayRect[], className: string, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
    for (const rect of rects) {
      const div = document.createElement('div');
      div.className = className;
      Object.assign(div.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      flashLayer.append(div);
      const anim = div.animate(keyframes, options);
      anim.onfinish = () => div.remove();
      anim.oncancel = () => div.remove();
    }
  }

  function draw(): void {
    queued = false;
    const origin = svg.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const grid = dotGrid(origin, ratio);

    if (svg.style.getPropertyValue('--ring-line') !== String(grid.line)) svg.style.setProperty('--ring-line', String(grid.line));
    // Where the dots are seated depends on where the page lies on the display's pixels.
    const part = (value: number): string => fixed((((value * ratio) % 1) + 1) % 1);
    const seating = `${ratio}|${part(origin.left)}|${part(origin.top)}`;

    // One pass over the page finds the element of every group.
    const targets = new Map<string, HTMLElement>();

    for (const element of editor.root.querySelectorAll<HTMLElement>('[data-vid]')) {
      const vid = element.dataset.vid;

      if (vid !== undefined && !targets.has(vid)) targets.set(vid, element);
    }

    const present = new Set<string>();
    const tinted: TintBox[] = [];

    for (const [vid, model] of Object.entries(editor.groups)) {
      const target = targets.get(vid);
      const layout = target && layoutOf(target, model, origin);

      if (!layout) continue;
      present.add(vid);
      const key = `${scale}|${layout.scope}|${dotsFor(vid, model)}|${model.active}|${fixed(layout.ascent)}|${seating}|${layout.lines.map((line) => `${fixed(line.left)},${fixed(line.right)},${fixed(line.top)}`).join(';')}`;
      const was = drawn.get(vid);

      if (!was || was.key !== key) {
        const node = mark(vid, model, layout, grid);

        if (was) was.node.replaceWith(node);
        else svg.append(node);
        drawn.set(vid, { key, node });
      }

      if (vid === hovered || vid === careted) tinted.push(...tintBoxes(layout, origin));
    }

    for (const [vid, was] of drawn) {
      if (present.has(vid)) continue;
      was.node.remove();
      drawn.delete(vid);
    }

    const key = tinted.map((box) => `${box.name}|${fixed(box.left)}|${fixed(box.right)}|${fixed(box.top)}|${fixed(box.bottom)}|${box.lead}|${box.trail}`).join(';');

    if (key !== tintKey) {
      tintKey = key;
      tintLayer.replaceChildren(...tinted.map(tintPiece));
    }

    drawReviews(origin);
    selectionPainter.paint();
  }

  /** Redraws before the next frame; any number of calls make one drawing. */
  function schedule(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  }

  editor.on('change', schedule);
  editor.on('selection', () => selectionPainter.paint());
  window.addEventListener('resize', schedule);
  // When the text is laid out afresh for any other reason, the marks follow in the same
  // frame: an observer hears of it after layout and before anything is painted.
  new ResizeObserver(draw).observe(editor.root);
  document.fonts.addEventListener('loadingdone', () => {
    ascents.clear();
    schedule();
  });
  // The window can be moved to a display with other pixels, and the dots must follow.
  (function watchPixels(): void {
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => { schedule(); watchPixels(); }, { once: true });
  })();

  schedule();

  return {
    draw,
    schedule,
    /**
     * The lines of a group's text in window coordinates, each { left, top, right, bottom,
     * font }, and for a group that sits on one line its `text`.
     */
    lines(vid: string): DecorLine[] {
      const target = editor.elementFor(vid);

      if (!target) return [];
      const style = getComputedStyle(target);
      const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const boxes = lineBoxes(rectsOf(target));

      return boxes.map((box): DecorLine => (boxes.length === 1 ? { ...box, font, text: target.textContent } : { ...box, font }));
    },

    /**
     * The panel's list for group `vid` has `rows` rows: the group is given as many dots.
     * Null when the panel has let go.
     */
    setRows(vid: string | null, rows = 0) {
      if (vid === listed.vid && rows === listed.rows) return;
      listed = { vid, rows };
      schedule();
    },

    /** The text is `next` times its usual size: the marks keep their place under it. */
    setScale(next: number) {
      if (next === scale) return;
      scale = next;
      word = scaled(WORD);
      sentence = scaled(SENTENCE);
      // A paragraph's bar and dots stand in the gutter left of the text, which is as wide
      // at any size: they keep their distance from the text, and only their height follows.
      paragraph = { ...scaled(PARAGRAPH), left: PARAGRAPH.left, dots: PARAGRAPH.dots };
      tint = { word: scaled(TINT.word), sentence: scaled(TINT.sentence) };
      ascents.clear();
      selectionPainter.setScale(next);
      schedule();
    },

    /** Tints the group with this id, as under the pointer; null for none. */
    setHover(vid: string | null) {
      if (vid === hovered) return;
      hovered = vid;
      schedule();
    },

    /** Tints the group the caret is on, in the same way; null for none. */
    setCaret(vid: string | null) {
      if (vid === careted) return;
      careted = vid;
      schedule();
    },

    /** Updates active/hovered review IDs for in-text highlight syncing. */
    setReviewState({ activeId = reviewActiveId, hoveredId = reviewHoveredId }: { activeId?: string | null; hoveredId?: string | null } = {}) {
      if (activeId === reviewActiveId && hoveredId === reviewHoveredId) return;
      reviewActiveId = activeId;
      reviewHoveredId = hoveredId;
      schedule();
    },

    /** Registers handlers for margin-bar clicks and hover. */
    onReviewInteract({ onClick, onHover }: ReviewInteractHandlers = {}) {
      reviewClickHandler = onClick ?? null;
      reviewHoverHandler = onHover ?? null;
    },

    /** Plays a crisp arrival or focus pulse on a review highlight. */
    pulseReview(id: string | null | undefined, mode: ReviewPulseMode = 'focus') {
      if (!id) return;
      draw();
      const item = (editor.reviews ?? []).find((entry) => entry.id === id);

      if (!item || item.scope === 'document' || !item.anchor || item.anchor.detached) return;
      const origin = svg.getBoundingClientRect();
      const boxes = reviewBoxes(item, origin).filter((box) => box.role === 'hl');

      if (!boxes.length) return;
      const reduce = reducedMotion();
      const duration = mode === 'arrive' ? (reduce ? 180 : 260) : reduce ? 180 : 280;
      const easing = reduce ? 'ease' : 'cubic-bezier(0.23, 1, 0.32, 1)';

      if (mode === 'arrive' && !reduce) {
        for (const node of reviewLayer.querySelectorAll(`[data-review-id="${CSS.escape(id)}"]`)) {
          node.animate([{ opacity: 0, transform: 'scaleY(0.92)' }, { opacity: 1, transform: 'scaleY(1)' }], {
            duration: 240,
            easing,
          });
        }
      }

      spawnOverlayRects(
        boxes,
        'review-pulse',
        reduce ? [{ opacity: 0.55 }, { opacity: 0 }] : [{ opacity: 0.9, transform: 'scale(1.01)' }, { opacity: 0, transform: 'scale(1)' }],
        { duration, easing },
      );
    },

    /** Plays a crisp 130ms arrival highlight over newly applied suggestion text. */
    flashAppliedRange({ block, start, end, scope = 'inline' }: AppliedRange = {}) {
      if (block === undefined || !Number.isInteger(block) || block < 0 || block >= editor.blocks.length) return;
      const target = editor.blockElement(block);

      if (!target) return;
      const origin = svg.getBoundingClientRect();
      let lines: Box[] = [];

      // As before: a missing end or start compares false, and the range then runs from NaN.
      if (scope === 'paragraph' || (end ?? NaN) <= (start ?? NaN)) {
        lines = lineBoxes(rectsOf(target));
      } else {
        const range = editor.rangeFor(block, start ?? NaN, end ?? NaN);
        lines = lineBoxes(range.getClientRects());
      }

      if (!lines.length) return;

      const rects = lines.map((line): OverlayRect => ({
        left: line.left - origin.left - 2,
        top: line.top - origin.top - 1,
        width: Math.max(6, line.right - line.left + 4),
        height: Math.max(8, line.bottom - line.top + 3),
      }));

      const reduce = reducedMotion();
      const easing = reduce ? 'ease' : 'cubic-bezier(0.23, 1, 0.32, 1)';
      spawnOverlayRects(
        rects,
        'review-applied-flash',
        reduce ? [{ opacity: 0.75 }, { opacity: 0 }] : [{ opacity: 1, transform: 'scaleY(0.94)' }, { opacity: 0.85, transform: 'scaleY(1)', offset: 0.35 }, { opacity: 0, transform: 'scaleY(1)' }],
        { duration: reduce ? 160 : 260, easing },
      );

      if (!reduce) {
        target.animate([{ opacity: 0.82 }, { opacity: 1 }], {
          duration: 130,
          easing,
        });
      }
    },
  };
}
