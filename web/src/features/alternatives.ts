import { ToneSession } from '../doc/tone.ts';
import { newId } from '../doc/ids.ts';
import { makeGroup, addVariant, setActive, setVariantText, removeVariant } from '../doc/model.ts';
import { showVariant, clearGroup, wrapInline, setBlockGroup, locateGroup, lengthOf, carryCaret } from '../doc/blocks.ts';
import { resolveTarget, groupAtCaret, groupForSelection } from '../doc/target.ts';
import { byId } from './dom.ts';
import type { GroupPlace } from '../doc/blocks.ts';
import type { Target } from '../doc/target.ts';
import type { Commands } from '../commands.ts';
import type { Decor } from '../editor/decor.ts';
import type { Editor } from '../editor/editor.ts';
import type { Explosions } from '../fx/explosion.ts';
import type { SoundFX } from '../fx/sound.ts';
import type { UI } from '../state.ts';
import type { Pos, Range, Scope, VariantGroup } from '../types/doc.ts';
import type { Keys } from './shortcuts.ts';

type Motion = readonly [Keyframe[], KeyframeAnimationOptions];

type Session = ToneSession<string>;

export interface ModeSelection {
  cursor?: () => Pos | null;
  range?: () => Range | null;
  select(where: GroupPlace): void;
}

export interface AlternativesOptions {
  editor: Editor;
  ui: UI;
  decor: Decor;
  sound: SoundFX;
  explosions: Explosions;
  keys: Pick<Keys, 'typing' | 'on'>;
  commands: Commands;
}

export interface Alternatives {
  target(scope?: Scope | null): Target | null;
  targetAt(position: Pos, scope?: Scope | null): Target | null;
  pointed(): Target | null;
  adopt(target: Target): string;
  release(): void;
  activate(vid: string, index: number, options?: { session?: Session; focus?: boolean }): boolean;
  cycle(vid: string, direction: number, options?: { session?: Session; focus?: boolean }): number;
  add(vid: string, text: string, options?: { session?: Session | null; ai?: boolean; show?: boolean }): number;
  addMany(vid: string, texts: readonly string[], options?: { ai?: boolean }): number;
  edit(vid: string, index: number, text: string, options?: { session?: Session | null }): boolean;
  remove(vid: string, index: number, options?: { session?: Session | null; show?: string | null; explode?: boolean; record?: boolean }): string | null;
  blowUp(vid: string): boolean;
  dissolveIfSingle(vid: string): boolean;
  hovered(): string | null;
  armed(): boolean;
  careted(): string | null;
  rest(where: GroupPlace): void;
  typed(): void;
  selecting(mode: ModeSelection | null): void;
}

const HOVER_IDLE_MS = 1750;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const SWAP_IN: Motion = [
  [{ opacity: 0.45, filter: 'blur(1.5px)' }, { filter: 'blur(0)', offset: 0.6 }, { opacity: 1, filter: 'blur(0)' }],
  { duration: 130, easing: EASE_OUT },
];

const SWAP_IN_REDUCED: Motion = [[{ opacity: 0.55 }, { opacity: 1 }], { duration: 120, easing: 'ease' }];

const RISE_IN: Motion = [
  [{ opacity: 0 }, { opacity: 0, filter: 'blur(1.5px)', offset: 0.2 }, { opacity: 0.6, filter: 'blur(0)', offset: 0.6 }, { opacity: 1, filter: 'blur(0)' }],
  { duration: 420, easing: EASE_OUT },
];

// Undoing a blast: the word stays out of sight while the burst runs backward (280 ms),
// then arrives as any swap does.
const RETURN_IN: Motion = [
  [{ opacity: 0 }, { opacity: 0, offset: 0.65 }, { opacity: 0.45, filter: 'blur(1.5px)', offset: 0.65 }, { filter: 'blur(0)', offset: 0.86 }, { opacity: 1, filter: 'blur(0)' }],
  { duration: 430 },
];

const THUMP_AFTER_MS = 140; // the thump's own run-up is 140 ms; it lands as the burst closes

const STEP = new Map<string, number>([
  ['ArrowRight', 1],
  ['ArrowDown', 1],
  ['ArrowLeft', -1],
  ['ArrowUp', -1],
]);

export function createAlternatives({ editor, ui, decor, sound, explosions, keys, commands }: AlternativesOptions): Alternatives {
  const hoverSession: Session = new ToneSession<string>({ idleMs: HOVER_IDLE_MS });
  let hovered: string | null = null;
  let pointer: { x: number; y: number } | null = null;
  // The arrows are the hovered group's while the pointer is what the writer last used: it
  // has moved or pressed since the last character was typed. The group is tinted for as long.
  let live = false;
  // Delete is more careful. It removes a variant only while the writer is looking through
  // them: the pointer has come onto the group, or an arrow has just flipped it, and there
  // has been no press and no typing since.
  let browsing = false;
  // A group needs two variants, except the one the panel is looking at, which starts with
  // only the text that was there. This is its id.
  let held: string | null = null;

  const agrees = (group: VariantGroup): boolean => group.scope === 'word';

  function blurIn(vid: string, how: Motion = SWAP_IN): void {
    const node = editor.elementFor(vid);

    if (!node) return;

    for (const anim of node.getAnimations()) anim.cancel();
    node.animate(...(reducedMotion() ? SWAP_IN_REDUCED : how));
  }

  /**
   * Shows variant `index` of group `vid`: the text swaps and blurs in, and a tick plays.
   *
   * Which variant shows is the state of the document, not an edit to it, so this is not a
   * step to undo: in the clip three versions are tried after a batch of suggestions, and
   * one undo then takes the batch away. (It is a step in the one case where it loses
   * something: see `loses` below.)
   *
   * @param session the tone session the change belongs to; hovering's own by default
   * @param focus   the keyboard is the text's: a caret in the group, or none at all, goes to
   *   the end of the new text, and one elsewhere stays among the words it was in (not
   *   wanted while the panel has the keyboard)
   * @returns {boolean} whether anything changed
   */
  function activate(vid: string, index: number, { session = hoverSession, focus = true }: { session?: Session; focus?: boolean } = {}): boolean {
    const group = editor.groups[vid];

    if (!group || !Number.isInteger(index) || index < 0 || index >= group.variants.length || index === group.active) return false;
    const from = group.variants[group.active];
    const to = group.variants[index];
    const caret = focus ? editor.selection() : null;
    const was = locateGroup(editor.blocks, vid);
    const length = was ? lengthOf(editor.blocks[was.block]) : 0;
    const loses = was !== null && editor.blocks[was.block].runs.some((piece) => piece.ghost && (was.whole || piece.vid === vid));

    if (focus) editor.focus();
    editor.change(
      'alternative',
      (draft) => {
        setActive(draft.groups[vid], index);
        const shown = showVariant(draft.blocks, vid, to, { agreeArticle: agrees(group) });
        draft.blocks = shown.blocks;

        if (!focus || !shown.end || !was) return;

        if (!caret) {
          draft.selection = { start: shown.end };

          return;
        }

        const grew = lengthOf(shown.blocks[was.block]) - length;
        draft.selection = { start: carryCaret(caret.start, was, shown.end, grew), end: carryCaret(caret.end, was, shown.end, grew) };
      },
      { record: loses },
    );
    blurIn(vid);
    sound.tick(session.change(from, to));

    return true;
  }

  function cycle(vid: string, direction: number, options?: { session?: Session; focus?: boolean }): number {
    const group = editor.groups[vid];

    if (!group || group.variants.length < 2) return -1;
    const count = group.variants.length;
    const index = (group.active + direction + count) % count;
    activate(vid, index, options);

    return index;
  }

  function add(vid: string, text: string, { session = null, ai = false, show = true }: { session?: Session | null; ai?: boolean; show?: boolean } = {}): number {
    const group = editor.groups[vid];

    if (!group) return -1;
    const from = group.variants[group.active];
    // The step says which variant of which group it made, and from what text, so that the
    // panel can forget exactly this one (panel.ts beginAsk, B5). The index is where the
    // new variant will go: addVariant appends.
    const meta = { label: 'add alternative', vid, index: group.variants.length, text: text.trim() };
    let index = -1;
    editor.change(
      'add alternative',
      (draft) => {
        const grown = draft.groups[vid];
        index = addVariant(grown, text, { ai });

        if (index < 0 || !show) return;
        setActive(grown, index);
        draft.blocks = showVariant(draft.blocks, vid, grown.variants[index], { agreeArticle: agrees(grown) }).blocks;
      },
      { coalesceKey: `edit:${vid}:${group.variants.length}`, meta },
    );

    if (index >= 0 && show) {
      blurIn(vid);

      if (session) sound.tick(session.change(from, editor.groups[vid].variants[index]));
    }

    return index;
  }

  function addMany(vid: string, texts: readonly string[], { ai = false }: { ai?: boolean } = {}): number {
    if (!editor.groups[vid]) return 0;
    let added = 0;
    editor.change('add alternatives', (draft) => {
      for (const text of texts) {
        if (addVariant(draft.groups[vid], text, { ai }) >= 0) added += 1;
      }
    });

    return added;
  }

  function edit(vid: string, index: number, text: string, { session = null }: { session?: Session | null } = {}): boolean {
    const group = editor.groups[vid];

    if (!group || !Number.isInteger(index) || index < 0 || index >= group.variants.length) return false;
    const old = group.variants[index];

    if (!text || text === old) return false;
    editor.change(
      'edit alternative',
      (draft) => {
        const edited = draft.groups[vid];
        setVariantText(edited, index, text);

        if (index === edited.active) draft.blocks = showVariant(draft.blocks, vid, text, { agreeArticle: agrees(edited) }).blocks;
      },
      { coalesceKey: `edit:${vid}:${index}` },
    );
    session?.rename(old, text);

    return true;
  }

  /**
   * Takes variant `index` out of group `vid`. If it was showing, another shows: the one
   * with text `show` if there is one, otherwise the next. The last variant cannot be removed.
   * @param session if given, a change of what shows ticks through it
   * @param explode it is being blown up (see blowUp); undo and redo then come with their bursts
   * @param record  false when the variant was never the writer's alternative (see the panel's `??`)
   * @returns the removed text, or null if nothing was removed
   */
  function remove(
    vid: string,
    index: number,
    { session = null, show = null, explode = false, record = true }: { session?: Session | null; show?: string | null; explode?: boolean; record?: boolean } = {},
  ): string | null {
    const group = editor.groups[vid];

    if (!group || group.variants.length < 2 || !Number.isInteger(index) || index < 0 || index >= group.variants.length) return null;
    const removed = group.variants[index];
    const wasShowing = index === group.active;
    editor.change(
      'remove alternative',
      (draft) => {
        const kept = draft.groups[vid];
        removeVariant(kept, index);

        if (!wasShowing) return;

        if (show !== null && kept.variants.includes(show)) setActive(kept, kept.variants.indexOf(show));
        draft.blocks = showVariant(draft.blocks, vid, kept.variants[kept.active], { agreeArticle: agrees(kept) }).blocks;
      },
      { meta: { label: 'remove alternative', vid, removed, explode }, record },
    );

    if (wasShowing) {
      blurIn(vid, explode ? RISE_IN : SWAP_IN);
      const shown = editor.groups[vid];

      if (session && shown) sound.tick(session.change(removed, shown.variants[shown.active]));
    }

    return removed;
  }

  function dissolveIfSingle(vid: string): boolean {
    const group = editor.groups[vid];

    if (!group || group.variants.length !== 1) return false;

    return editor.change(
      'dissolve',
      (draft) => {
        draft.blocks = clearGroup(draft.blocks, vid);
        delete draft.groups[vid];
      },
      { record: false },
    );
  }

  /**
   * Makes a target (from target()) the group the panel works on and returns its id. A
   * target that is not a group yet becomes one with a single variant, the text that is
   * there. Looking at a word is not an edit, so this is not an undo step, unless the new
   * group takes in smaller groups, whose alternatives would otherwise be lost for good.
   */
  function adopt(target: Target): string {
    release();
    let vid = target.vid;

    if (!vid) {
      const made = newId();
      vid = made;
      const block = editor.blocks[target.block];
      let at = 0;
      let swallows = false;

      for (const piece of block.runs) {
        const end = at + piece.text.length;

        if (piece.vid && (target.scope === 'paragraph' || (end > target.start && at < target.end))) swallows = true;
        at = end;
      }

      editor.change(
        'target',
        (draft) => {
          draft.groups[made] = makeGroup(target.scope, target.text);
          draft.blocks = target.scope === 'paragraph' ? setBlockGroup(draft.blocks, target.block, made) : wrapInline(draft.blocks, target.block, target.start, target.end, made);
        },
        { record: swallows },
      );
    }

    held = vid;

    return vid;
  }

  function release(): void {
    const vid = held;
    held = null;

    if (vid) dissolveIfSingle(vid);
  }

  function sweep(): void {
    for (const [vid, group] of Object.entries(editor.groups)) {
      if (group.variants.length === 1 && vid !== held) dissolveIfSingle(vid);
    }
  }

  editor.on('history', sweep);
  editor.on('change', ({ label }) => {
    if (label === 'load') sweep();
  });

  function target(scope: Scope | null = null): Target | null {
    return resolveTarget(editor.blocks, editor.groups, editor.selection(), scope);
  }

  function targetAt(position: Pos, scope: Scope | null = null): Target | null {
    return resolveTarget(editor.blocks, editor.groups, { start: position, end: position, collapsed: true }, scope);
  }

  function pointed(): Target | null {
    const at = pointer;

    if (!at) return null;
    const under = document.elementFromPoint(at.x, at.y);

    if (!under || !editor.root.contains(under)) return null;
    const position = editor.positionFromPoint(at.x, at.y);
    const found = position && targetAt(position);

    if (!found) return null;
    const boxes = [...editor.rangeFor(found.block, found.start, found.end).getClientRects()];
    const on = (box: DOMRect): boolean => at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom;

    return boxes.some(on) ? found : null;
  }

  function blowUp(vid: string): boolean {
    const group = editor.groups[vid];

    if (!group || group.variants.length < 2) return false;
    const lines = decor.lines(vid);
    remove(vid, group.active, { explode: true });
    dissolveIfSingle(vid);
    explosions.burst(lines);
    sound.boom();

    return true;
  }

  // Undo puts a blown-up variant back with the burst run backward and a thump; redo blows
  // it up again. The burst needs the place of the text as it was before the page changed.
  let doomed: ReturnType<Decor['lines']> | null = null;
  editor.on('travel', ({ direction, meta }) => {
    doomed = direction === 'redo' && meta?.explode && meta.vid ? decor.lines(meta.vid) : null;
  });
  editor.on('history', ({ direction, meta }) => {
    if (!meta?.explode || !meta.vid) return;

    if (direction === 'redo') {
      explosions.burst(doomed);
      sound.boom();
      blurIn(meta.vid, RISE_IN);
    } else {
      explosions.burst(decor.lines(meta.vid), { reverse: true });
      blurIn(meta.vid, RETURN_IN);
      setTimeout(() => sound.thump(), THUMP_AFTER_MS);
    }

    doomed = null;
  });

  function point(vid: string | null): void {
    if (vid !== hovered) {
      hovered = vid;
      hoverSession.end();
      browsing = vid !== null;

      if (vid) sound.prepare();
    }

    live = vid !== null;
    decor.setHover(live ? hovered : null);
  }

  function yieldKeys(): void {
    live = false;
    browsing = false;
    decor.setHover(null);
  }

  function groupUnder(node: EventTarget | null): string | null {
    const element = node instanceof HTMLElement ? node.closest<HTMLElement>('[data-vid]') : null;

    if (!element || !editor.root.contains(element)) return null;
    const vid = element.dataset.vid;

    return vid && editor.groups[vid] ? vid : null;
  }

  const groupAt = (event: MouseEvent): string | null => (ui.get('read') ? null : groupUnder(event.target));

  document.addEventListener('mousemove', (event) => {
    // WebKit repeats the last move when the page changes under a pointer at rest. Only a
    // move that goes somewhere is the pointer at work; a shorter variant can leave the
    // pointer beside its word, and the keys are still the word's.
    if (pointer && pointer.x === event.clientX && pointer.y === event.clientY) return;
    pointer = { x: event.clientX, y: event.clientY };
    point(groupAt(event));

    if (led) {
      led = false;
      follow();
    }
  });

  // The page can also scroll under a pointer at rest. What was under it is no longer. What
  // has come under it was not pointed at, so the keys are not its own until the pointer
  // moves: walking the caret down a long piece must not start flipping whatever passes
  // under a pointer left on the page. Scrolling with the pointer's own wheel is different:
  // that is the pointer at work, and what it brings under itself is pointed at.
  const WHEEL_MS = 250; // a scroll this soon after the wheel turned is the wheel's
  let wheeled = -Infinity;
  let looking = false;
  document.addEventListener('wheel', () => { wheeled = performance.now(); }, { passive: true });
  byId('scroll', HTMLElement).addEventListener(
    'scroll',
    () => {
      if (!pointer || looking) return;
      looking = true;
      requestAnimationFrame(() => {
        looking = false;
        const at = pointer;

        if (!at) return;
        const under = ui.get('read') ? null : groupUnder(document.elementFromPoint(at.x, at.y));

        if (performance.now() - wheeled < WHEEL_MS) {
          point(under);
        } else if (under !== hovered) {
          hovered = under;
          hoverSession.end();
          yieldKeys();
        }
      });
    },
    { passive: true },
  );
  document.documentElement.addEventListener('mouseleave', () => {
    pointer = null;
    point(null);
  });
  document.addEventListener('mousedown', (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    point(groupAt(event));
    browsing = false;
  });
  editor.root.addEventListener('beforeinput', yieldKeys);
  ui.on((flags) => {
    if (flags.read) point(null);
  });
  editor.on('change', () => {
    if (hovered && !editor.groups[hovered]) point(null);
  });

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing) return;
      const direction = STEP.get(event.key);
      const destroys = event.key === 'Delete' || event.key === 'Backspace';

      if ((!direction && !destroys) || !hovered || ui.get('read')) return;

      if (direction ? !live : !browsing) return;
      const focus = document.activeElement;

      if (focus && focus !== document.body && focus !== editor.root) return;

      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        yieldKeys();

        return;
      }

      const selection = editor.selection();

      if (selection && !selection.collapsed) {
        browsing = false;

        return;
      }

      event.preventDefault();

      if (direction) {
        if (cycle(hovered, direction) >= 0) browsing = true;
      } else {
        blowUp(hovered);
      }
    },
    true,
  );

  // The group the caret is on is tinted as the one under the pointer is, and two commands
  // show its other variants: `alternatives.next` (Ctrl+N) and `alternatives.previous`
  // (Ctrl+P). They act on the group the caret is on, however it came there.
  //
  // The tint is more careful. Where the caret is a block on a character (a mode in which
  // typing is not writing: Vim's normal mode) the group it is on is always tinted. Where it
  // is a line in the text, the group is tinted while the keyboard is what moved it there: a
  // key that writes nothing has been pressed since the last character was typed and since
  // the pointer last moved or pressed. So a word being typed in is not tinted, and what the
  // pointer does looks as it always has.
  let led = false;
  const onCharacter = () => !keys.typing;
  let selection: ModeSelection | null = null;

  function activeSelection(): { span: Range | null; cursor: Pos | null } | null {
    if (!selection || ui.get('read') || document.activeElement !== editor.root) return null;
    const at = selection.cursor?.() ?? null;
    const span = selection.range?.() ?? null;

    if (!at && !span) return null;

    return { span, cursor: at };
  }

  function careted(): string | null {
    if (ui.get('read') || document.activeElement !== editor.root) return null;
    const selection = editor.selection();

    if (!selection || !selection.collapsed) return null;

    return groupAtCaret(editor.blocks, editor.groups, selection.start, { onCharacter: onCharacter() });
  }

  function stepped(): string | null {
    const active = activeSelection();

    if (active) {
      return active.span
        ? groupForSelection(editor.blocks, editor.groups, active.span, active.cursor)
        : groupAtCaret(editor.blocks, editor.groups, active.cursor, { onCharacter: true });
    }

    return careted();
  }

  function marked(): string | null {
    if (activeSelection()) return stepped();
    const vid = careted();

    return vid && (onCharacter() || led) ? vid : null;
  }

  function follow(): void {
    decor.setCaret(marked());
  }

  function rest(where: GroupPlace): void {
    led = true;
    editor.select({ block: where.block, offset: onCharacter() ? where.start : where.end });
    follow();
  }

  function step(direction: number): void {
    const selected = Boolean(activeSelection());
    const vid = stepped();

    if (!vid || cycle(vid, direction) < 0) return;
    yieldKeys();
    led = true;
    const where = locateGroup(editor.blocks, vid);

    if (selected && where && selection) selection.select(where);
    // The swap leaves the caret at the end of the new text. A block there would stand on
    // the character after the group, and the next press would find no group under it.
    else if (where && onCharacter()) rest(where);
    follow();
  }

  const canStep = () => {
    if (ui.get('source') || ui.get('lab') || document.body.classList.contains('is-card')) return false;
    const vid = stepped();

    return vid !== null && (editor.groups[vid]?.variants.length ?? 0) > 1;
  };

  commands.register('alternatives.next', () => step(1), { enabled: canStep, yields: true });
  commands.register('alternatives.previous', () => step(-1), { enabled: canStep, yields: true });

  editor.root.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || event.defaultPrevented) return;

      if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) led = true;
    },
    true,
  );
  editor.root.addEventListener('beforeinput', () => {
    led = false;
    follow();
  });
  document.addEventListener('mousedown', () => {
    led = false;
    follow();
  });
  editor.root.addEventListener('focus', follow);
  editor.root.addEventListener('blur', follow);
  editor.on('selection', follow);
  editor.on('change', follow);
  keys.on(follow);
  ui.on(follow);

  return {
    target,
    targetAt,
    pointed,
    adopt,
    release,
    activate,
    cycle,
    add,
    addMany,
    edit,
    remove,
    blowUp,
    dissolveIfSingle,
    hovered: () => hovered,
    armed: () => live && hovered !== null,
    careted,
    rest,
    typed() {
      led = false;
      yieldKeys();
      follow();
    },
    selecting(mode: ModeSelection | null) {
      selection = mode;
      follow();
    },
  };
}
