// Blocks to DOM and back. In the page every block is a single flat <p>: headings carry
// data-h, code blocks carry data-code, blockquotes carry data-quote, lists carry
// data-list="ul" | "ol", paragraph groups carry data-vid, and runs are text with
// <span data-vid> and <span data-ghost> around them, nested as format.ts writes them, and
// <strong>, <em> and <code> for bold, italic and inline code.

import { runsToHtml } from '../doc/format.ts';
import { isId } from '../doc/ids.ts';
import type { Block, Run } from '../types/doc.ts';

const keyCache = new WeakMap<Block, string>();

/** A string that is equal for two blocks exactly when they render the same. */
export function blockKey(block: Block): string {
  // Blocks are never modified once made, so the key can be remembered per object.
  let key = keyCache.get(block);

  if (key === undefined) {
    key = `${block.kind}|${block.kind === 'h' ? block.level : ''}|${block.vid ?? ''}|${block.runs.length ? runsToHtml(block.runs) : ''}`;
    keyCache.set(block, key);
  }

  return key;
}

export function updateBlockElement(p: HTMLElement, block: Block): void {
  if (block.kind === 'h') p.dataset.h = String(block.level);
  else delete p.dataset.h;

  if (block.kind === 'code') p.dataset.code = '';
  else delete p.dataset.code;

  if (block.kind === 'quote') p.dataset.quote = '';
  else delete p.dataset.quote;

  if (block.kind === 'ul' || block.kind === 'ol') p.dataset.list = block.kind;
  else delete p.dataset.list;

  if (block.vid) p.dataset.vid = block.vid;
  else delete p.dataset.vid;
  p.removeAttribute('class');
  p.innerHTML = block.runs.length ? runsToHtml(block.runs) : '<br>';
}

export function createBlockElement(block: Block): HTMLParagraphElement {
  const p = document.createElement('p');
  updateBlockElement(p, block);

  return p;
}

// Spans the Lab adds while a proposal is showing. They are not part of the document.
const TRANSIENT = ['trim', 'mark'];
const isTransient = (el: HTMLElement): boolean => TRANSIENT.some((name) => name in el.dataset);

/** Reads a block back from its element, whatever the browser has done inside it. */
export function readBlock(p: HTMLElement): Block {
  const runs: Run[] = [];
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.data) continue;
    let vid: string | undefined;
    let ghost = false;
    let bold = false;
    let italic = false;
    let code = false;

    for (let el = node.parentElement; el && el !== p; el = el.parentElement) {
      if (!vid && isId(el.dataset.vid)) vid = el.dataset.vid;

      if ('ghost' in el.dataset) ghost = true;

      if (el.tagName === 'STRONG' || el.tagName === 'B') bold = true;

      if (el.tagName === 'EM' || el.tagName === 'I') italic = true;

      if (el.tagName === 'CODE') code = true;
    }

    const last = runs[runs.length - 1];

    if (
      last &&
      last.vid === vid &&
      Boolean(last.ghost) === ghost &&
      Boolean(last.bold) === bold &&
      Boolean(last.italic) === italic &&
      Boolean(last.code) === code
    ) {
      last.text += node.data;
    } else {
      const run: Run = { text: node.data };

      if (vid) run.vid = vid;

      if (ghost) run.ghost = true;

      if (bold) run.bold = true;

      if (italic) run.italic = true;

      if (code) run.code = true;
      runs.push(run);
    }
  }

  const level = Number(p.dataset?.h);
  const list = p.dataset?.list;
  let block: Block;

  if (level >= 1 && level <= 6) block = { kind: 'h', level, runs };
  else if (p.dataset && 'code' in p.dataset) block = { kind: 'code', runs };
  else if (p.dataset && 'quote' in p.dataset) block = { kind: 'quote', runs };
  else if (list === 'ul' || list === 'ol') block = { kind: list, runs };
  else block = runs.length ? { kind: 'p', runs } : { kind: 'blank', runs: [] };
  const blockVid = p.dataset?.vid;

  if (isId(blockVid) && runs.length) block.vid = blockVid;

  return block;
}

/**
 * Whether the element holds only what rendering would put there: text, the two kinds of
 * span, <strong>, <em> and <code> in canonical order, and a lone <br> when empty. Browsers
 * leave other things behind after some edits (empty spans, style attributes, stray <br>s);
 * such a block is rendered again.
 */
const isText = (node: Node | null | undefined): node is Text => node?.nodeType === Node.TEXT_NODE;

function isCleanInline(node: Element, rank: number): boolean {
  if (node.attributes.length || node.textContent === '') return false;
  const inner = [...node.childNodes];

  if (inner.every(isText)) return true;

  if (inner.length !== 1) return false;
  const only = inner[0];

  if (!(only instanceof Element)) return false;

  if (rank === 3 && (only.tagName === 'EM' || only.tagName === 'CODE')) {
    return isCleanInline(only, only.tagName === 'EM' ? 2 : 1);
  }

  if (rank === 2 && only.tagName === 'CODE') return isCleanInline(only, 1);

  return false;
}

export function isTidy(p: HTMLElement): boolean {
  if (p.tagName !== 'P') return false;
  let hasText = false;
  let breaks = 0;

  const check = (parent: Element): boolean => {
    for (const node of parent.childNodes) {
      if (isText(node)) {
        if (node.data) hasText = true;
        continue;
      }

      if (!(node instanceof HTMLElement)) return false;

      if (node.tagName === 'BR') {
        breaks += 1;

        if (parent !== p) return false;
        continue;
      }

      if (node.tagName === 'STRONG' || node.tagName === 'EM' || node.tagName === 'CODE') {
        const rank = node.tagName === 'STRONG' ? 3 : node.tagName === 'EM' ? 2 : 1;

        if (!isCleanInline(node, rank)) return false;
        hasText = true;
        continue;
      }

      if (node.tagName !== 'SPAN' || node.hasAttribute('style')) return false;
      const known = node.dataset.vid || 'ghost' in node.dataset || isTransient(node);

      if (!known || node.textContent === '') return false;

      if (!check(node)) return false;
    }

    return true;
  };

  if (!check(p)) return false;

  return hasText ? breaks === 0 : breaks === 1;
}
