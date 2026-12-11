// The Cmd+P Command Palette: a fast, keyboard-first launcher for triggering any command.
// Pulls commands dynamically from the live keymap catalog, snapshots command availability
// and focus/selection before moving focus to the search field, and restores focus/selection
// before executing so editor, Overflow and Vim visual commands act on the exact state.

import { buildCatalog } from '../keys/catalog.ts';
import { chordOf, hasModifier } from '../keys/chord.ts';
import { DEFAULTS } from '../keys/defaults.ts';
import { GLOBAL } from '../keys/keymap.ts';
import { LAB_WALK } from '../keys/lab.ts';
import { buildPaletteItems, filterPaletteItems, recordRecent } from '../keys/palette.ts';
import { byId, closestTo, within } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Overlays } from '../doc/overlays.ts';
import type { Editor, EditorSelection } from '../editor/editor.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { Pos } from '../types/doc.ts';
import type { Keys } from '../types/features.ts';
import type { PaletteItem, RankedPaletteItem } from '../types/keys.ts';

const NATIVE_PASS = new Set(['Cmd+Q', 'Cmd+W', 'Cmd+,', 'Cmd+M', 'Cmd+H', 'Cmd+Alt+H']);

const INPUT_EDIT_CHORDS = new Set([
  'Cmd+A', 'Cmd+C', 'Cmd+V', 'Cmd+X', 'Cmd+Z', 'Cmd+Shift+Z',
  'Cmd+Backspace', 'Cmd+Delete', 'Cmd+Left', 'Cmd+Right', 'Cmd+Shift+Left', 'Cmd+Shift+Right',
  'Alt+Backspace', 'Alt+Delete', 'Alt+Left', 'Alt+Right', 'Alt+Shift+Left', 'Alt+Shift+Right',
  'Ctrl+A', 'Ctrl+E', 'Ctrl+W', 'Ctrl+H', 'Ctrl+D', 'Ctrl+B', 'Ctrl+F',
]);

/** Where the keyboard was when the palette opened, to be given back when it closes. */
type SavedFocus =
  | { kind: 'input'; element: HTMLInputElement | HTMLTextAreaElement; start: number | null; end: number | null; direction: 'forward' | 'backward' | 'none' | null }
  | { kind: 'editable'; element: HTMLElement; anchorNode: Node | null; anchorOffset: number; focusNode: Node | null; focusOffset: number }
  | { kind: 'editor'; selection: EditorSelection | null };

/** One row as `items()` reports it, for UI scenarios. */
export interface PaletteRow {
  command: string;
  label: string;
  group: string;
  keys: string;
  enabled: boolean;
  indices: number[];
}

export interface PaletteOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  keys: Pick<Keys, 'keymap' | 'label' | 'perform' | 'on'>;
  native: Native;
  overlays: Overlays;
}

/** The palette handle. */
export interface Palette {
  open(): void;
  close(options?: { restore?: boolean }): void;
  toggle(): void;
  isOpen(): boolean;
  /** The rows showing, best match first. */
  items(): PaletteRow[];
}

function renderLabel(label: string, indices: readonly number[] | undefined): Node[] {
  if (!indices?.length) return [document.createTextNode(label)];
  const nodes: Node[] = [];
  let cursor = 0;
  let i = 0;

  while (i < indices.length) {
    const start = indices[i];
    let end = start + 1;

    while (i + 1 < indices.length && indices[i + 1] === end) {
      i += 1;
      end += 1;
    }

    if (start > cursor) nodes.push(document.createTextNode(label.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.textContent = label.slice(start, end);
    nodes.push(mark);
    cursor = end;
    i += 1;
  }

  if (cursor < label.length) nodes.push(document.createTextNode(label.slice(cursor)));

  return nodes;
}

export function createPalette({ editor, ui, commands, keys, native, overlays }: PaletteOptions): Palette {
  const root = byId('palette', HTMLElement);
  const input = within(root, '.query', HTMLInputElement);
  const list = within(root, '.list', HTMLElement);
  const scrim = byId('scrim', HTMLElement);

  let allItems: PaletteItem[] = [];
  let filtered: RankedPaletteItem[] = [];
  let activeIndex = -1;
  let savedFocus: SavedFocus | null = null;
  let recent: string[] = [];
  let lastPointer: { x: number; y: number } | null = null;

  const isOpen = (): boolean => Boolean(ui.get('palette'));

  // --- focus & selection capture/restore -----------------------------------------------------

  function captureFocus(): SavedFocus {
    const active = document.activeElement;

    if (active && active !== editor.root && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) && !root.contains(active)) {
      return {
        kind: 'input',
        element: active,
        start: active.selectionStart,
        end: active.selectionEnd,
        direction: active.selectionDirection,
      };
    }

    if (active && active !== editor.root && active instanceof HTMLElement && active.isContentEditable && !root.contains(active)) {
      const sel = getSelection();
      const anchor = sel?.anchorNode ?? null;
      const focus = sel?.focusNode ?? null;
      const inside = Boolean(sel && sel.rangeCount > 0 && anchor && focus && active.contains(anchor) && active.contains(focus));

      return {
        kind: 'editable',
        element: active,
        anchorNode: inside ? anchor : null,
        anchorOffset: inside && sel ? sel.anchorOffset : 0,
        focusNode: inside ? focus : null,
        focusOffset: inside && sel ? sel.focusOffset : 0,
      };
    }

    return { kind: 'editor', selection: editor.selection() };
  }

  function restoreFocus(target: SavedFocus | null): void {
    if (target?.kind === 'input') {
      const { element, start, end, direction } = target;

      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });

        if (start !== null && end !== null) {
          element.setSelectionRange(start, end, direction ?? 'none');
        }

        return;
      }
    } else if (target?.kind === 'editable') {
      const { element, anchorNode, anchorOffset, focusNode, focusOffset } = target;

      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });

        if (anchorNode?.isConnected && focusNode?.isConnected && element.contains(anchorNode) && element.contains(focusNode)) {
          getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
        }

        return;
      }
    }

    editor.focus();
    const selection = target?.kind === 'editor' ? target.selection : null;

    if (!selection) return;
    const now = editor.selection();
    const same = (a: Pos, b: Pos): boolean => a.block === b.block && a.offset === b.offset;

    if (now && same(now.start, selection.start) && same(now.end, selection.end) && Boolean(now.backward) === Boolean(selection.backward)) return;

    if (selection.backward) editor.select(selection.end, selection.start);
    else editor.select(selection.start, selection.end);
  }

  // --- snapshot & rendering ------------------------------------------------------------------

  function snapshotItems(): PaletteItem[] {
    const catalog = buildCatalog({ defaults: DEFAULTS, keymap: keys.keymap, yields: commands.yields });

    const extra = keys.keymap.defaultCommands(LAB_WALK).map((command) => ({
      command,
      keys: keys.keymap.keysIn(LAB_WALK, command),
      group: 'Overflow & Lab',
    }));

    return buildPaletteItems({
      catalog,
      can: (cmd) => commands.can(cmd),
      keyLabel: (cmd) => keys.label(cmd),
      extra,
    });
  }

  function firstEnabledIndex(): number {
    return filtered.findIndex((item) => item.enabled);
  }

  function setActive(index: number, { scroll = true }: { scroll?: boolean } = {}): void {
    activeIndex = index;
    const rows = list.children;
    let activeId = '';

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];

      if (!(row instanceof HTMLElement)) continue;
      const current = i === activeIndex;
      row.classList.toggle('is-current', current);
      row.setAttribute('aria-selected', current ? 'true' : 'false');

      if (current) {
        activeId = row.id;

        if (scroll) row.scrollIntoView({ block: 'nearest' });
      }
    }

    if (activeId) input.setAttribute('aria-activedescendant', activeId);
    else input.removeAttribute('aria-activedescendant');
  }

  function render(): void {
    filtered = filterPaletteItems(allItems, input.value, { recent });
    activeIndex = firstEnabledIndex();

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No matching commands';
      list.replaceChildren(empty);
      input.removeAttribute('aria-activedescendant');

      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.id = `palette-opt-${index}`;
      row.setAttribute('role', 'option');
      row.dataset.index = String(index);
      row.dataset.command = item.command;
      const current = index === activeIndex;

      if (current) row.classList.add('is-current');
      row.setAttribute('aria-selected', current ? 'true' : 'false');

      if (!item.enabled) row.setAttribute('aria-disabled', 'true');

      const label = document.createElement('span');
      label.className = 'label';
      label.append(...renderLabel(item.label, item.indices));

      const group = document.createElement('span');
      group.className = 'group';
      group.textContent = item.group;

      row.append(label, group);

      if (item.keys) {
        const shortcut = document.createElement('span');
        shortcut.className = 'keys';
        shortcut.textContent = item.keys;
        row.append(shortcut);
      }

      fragment.append(row);
    });

    list.replaceChildren(fragment);
    list.scrollTop = 0;

    if (activeIndex >= 0) input.setAttribute('aria-activedescendant', `palette-opt-${activeIndex}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function move(delta: number): void {
    const enabledIndices: number[] = [];

    for (let i = 0; i < filtered.length; i += 1) if (filtered[i].enabled) enabledIndices.push(i);

    if (!enabledIndices.length) return;
    const pos = enabledIndices.indexOf(activeIndex);
    const nextPos = pos < 0 ? (delta > 0 ? 0 : enabledIndices.length - 1) : (pos + delta + enabledIndices.length) % enabledIndices.length;
    setActive(enabledIndices[nextPos], { scroll: true });
  }

  // --- lifecycle -----------------------------------------------------------------------------

  function open(): void {
    if (isOpen()) return;
    // Cards, the context menu, the Lab's menu and the source view close first.
    overlays.opening({ kind: 'palette' });

    // Snapshot focus, selection, and command availability BEFORE moving focus or setting ui.palette.
    savedFocus = captureFocus();
    allItems = snapshotItems();
    lastPointer = null;

    input.value = '';
    render();
    ui.set({ palette: true });
    input.focus({ preventScroll: true });
  }

  function close({ restore = true }: { restore?: boolean } = {}): void {
    if (!isOpen()) return;
    const target = savedFocus;
    savedFocus = null;
    ui.set({ palette: false });
    overlays.closed('palette');

    if (restore) restoreFocus(target);
    // Put away for another overlay: the keyboard leaves the hidden search field (C2).
    else if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur();
  }

  // Another overlay opening (a card, the source view, the Lab's menu, from the menu bar)
  // closes the palette without handing the keyboard back to the text behind it (C2).
  overlays.register('palette', () => close({ restore: false }));

  function toggle(): void {
    if (isOpen()) close({ restore: true });
    else open();
  }

  function execute(item: PaletteItem | undefined): void {
    if (!item || !item.enabled) return;
    recent = recordRecent(recent, item.command);
    close({ restore: true });

    if (item.native) native.call('app.command', { name: item.command }).catch(() => {});
    else keys.perform(item.command);
  }

  function runActive(): void {
    if (activeIndex < 0 || activeIndex >= filtered.length) return;
    execute(filtered[activeIndex]);
  }

  // --- events --------------------------------------------------------------------------------

  const stop = (event: Event): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  input.addEventListener('input', () => {
    render();
  });

  // Keep focus in the search input when clicking rows, header, or scrollbar.
  root.addEventListener('mousedown', (event) => {
    if (event.target !== input) event.preventDefault();
  });

  list.addEventListener('mousemove', (event) => {
    if (!isOpen()) return;

    if (lastPointer && event.clientX === lastPointer.x && event.clientY === lastPointer.y) return;
    lastPointer = { x: event.clientX, y: event.clientY };
    const row = closestTo(event.target, '.row');

    if (!row || row.getAttribute('aria-disabled') === 'true') return;
    const index = Number(row.dataset.index);

    if (Number.isInteger(index) && index >= 0 && index < filtered.length && index !== activeIndex) {
      setActive(index, { scroll: false });
    }
  });

  list.addEventListener('click', (event) => {
    const row = closestTo(event.target, '.row');

    if (!row || row.getAttribute('aria-disabled') === 'true') return;
    const index = Number(row.dataset.index);

    if (Number.isInteger(index) && index >= 0 && index < filtered.length) {
      execute(filtered[index]);
    }
  });

  scrim.addEventListener('mousedown', (event) => {
    if (!isOpen()) return;
    event.preventDefault();
    close({ restore: true });
  });

  // Registered in capture phase BEFORE keys.listen() so navigation, Escape, Enter, and Cmd+P
  // toggle-off run ahead of Vim and global shortcuts.
  window.addEventListener(
    'keydown',
    (event) => {
      if (!isOpen()) return;

      if (event.isComposing) return;
      const chord = chordOf(event);

      if (!chord) return;

      if (keys.keymap.keysFor('palette', GLOBAL).includes(chord)) {
        stop(event);
        close({ restore: true });

        return;
      }

      if (chord === 'Escape') {
        stop(event);
        close({ restore: true });

        return;
      }

      if (chord === 'Down' || chord === 'Ctrl+N' || chord === 'Ctrl+J') {
        stop(event);
        move(1);

        return;
      }

      if (chord === 'Up' || chord === 'Ctrl+P' || chord === 'Ctrl+K') {
        stop(event);
        move(-1);

        return;
      }

      if (chord === 'Return') {
        stop(event);
        runActive();

        return;
      }

      if (chord === 'Tab' || chord === 'Shift+Tab') {
        stop(event);

        return;
      }

      if (NATIVE_PASS.has(chord)) return;

      if (!hasModifier(chord) || INPUT_EDIT_CHORDS.has(chord)) return;
      stop(event);
    },
    true,
  );

  // Refresh live shortcut badges if keybindings.json reloads while the palette is open.
  keys.on(() => {
    if (!isOpen()) return;
    allItems = allItems.map((item) => {
      const globalKeys = keys.keymap.keysIn(GLOBAL, item.command);
      const walkKeys = globalKeys.length ? [] : keys.keymap.keysIn(LAB_WALK, item.command);
      const allKeys = globalKeys.length ? globalKeys : walkKeys;

      return {
        ...item,
        keys: keys.label(item.command) || walkKeys[0] || '',
        allKeys,
      };
    });
    render();
  });

  commands.register('palette', toggle);

  return {
    open,
    close,
    toggle,
    isOpen,
    items: () => filtered.map(({ command, label, group, keys: shortcut, enabled, indices }) => ({ command, label, group, keys: shortcut, enabled, indices })),
  };
}
