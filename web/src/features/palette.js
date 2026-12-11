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

const NATIVE_PASS = new Set(['Cmd+Q', 'Cmd+W', 'Cmd+,', 'Cmd+M', 'Cmd+H', 'Cmd+Alt+H']);
const INPUT_EDIT_CHORDS = new Set([
  'Cmd+A', 'Cmd+C', 'Cmd+V', 'Cmd+X', 'Cmd+Z', 'Cmd+Shift+Z',
  'Cmd+Backspace', 'Cmd+Delete', 'Cmd+Left', 'Cmd+Right', 'Cmd+Shift+Left', 'Cmd+Shift+Right',
  'Alt+Backspace', 'Alt+Delete', 'Alt+Left', 'Alt+Right', 'Alt+Shift+Left', 'Alt+Shift+Right',
  'Ctrl+A', 'Ctrl+E', 'Ctrl+W', 'Ctrl+H', 'Ctrl+D', 'Ctrl+B', 'Ctrl+F',
]);

function renderLabel(label, indices) {
  if (!indices?.length) return [document.createTextNode(label)];
  const nodes = [];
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

export function createPalette({ editor, ui, commands, keys, native, overlays }) {
  const root = document.getElementById('palette');
  const input = root.querySelector('.query');
  const list = root.querySelector('.list');
  const scrim = document.getElementById('scrim');

  let allItems = [];
  let filtered = [];
  let activeIndex = -1;
  let savedFocus = null;
  let recent = [];
  let lastPointer = null;

  const isOpen = () => Boolean(ui.get('palette'));

  // --- focus & selection capture/restore -----------------------------------------------------

  function captureFocus() {
    const active = document.activeElement;
    if (active && active !== editor.root && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && !root.contains(active)) {
      return {
        kind: 'input',
        element: active,
        start: active.selectionStart,
        end: active.selectionEnd,
        direction: active.selectionDirection,
      };
    }
    if (active && active !== editor.root && active.isContentEditable && !root.contains(active)) {
      const sel = getSelection();
      const inside = sel && sel.rangeCount > 0 && active.contains(sel.anchorNode) && active.contains(sel.focusNode);
      return {
        kind: 'editable',
        element: active,
        anchorNode: inside ? sel.anchorNode : null,
        anchorOffset: inside ? sel.anchorOffset : 0,
        focusNode: inside ? sel.focusNode : null,
        focusOffset: inside ? sel.focusOffset : 0,
      };
    }
    return { kind: 'editor', selection: editor.selection() };
  }

  function restoreFocus(target) {
    if (target?.kind === 'input') {
      const { element, start, end, direction } = target;
      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });
        if (start !== null && end !== null && typeof element.setSelectionRange === 'function') {
          element.setSelectionRange(start, end, direction ?? 'none');
        }
        return;
      }
    } else if (target?.kind === 'editable') {
      const { element, anchorNode, anchorOffset, focusNode, focusOffset } = target;
      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });
        if (anchorNode?.isConnected && focusNode?.isConnected && element.contains(anchorNode) && element.contains(focusNode)) {
          getSelection().setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
        }
        return;
      }
    }
    editor.focus();
    const selection = target?.kind === 'editor' ? target.selection : null;
    if (!selection) return;
    const now = editor.selection();
    const same = (a, b) => a.block === b.block && a.offset === b.offset;
    if (now && same(now.start, selection.start) && same(now.end, selection.end) && Boolean(now.backward) === Boolean(selection.backward)) return;
    if (selection.backward) editor.select(selection.end, selection.start);
    else editor.select(selection.start, selection.end);
  }

  // --- snapshot & rendering ------------------------------------------------------------------

  function snapshotItems() {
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

  function firstEnabledIndex() {
    return filtered.findIndex((item) => item.enabled);
  }

  function setActive(index, { scroll = true } = {}) {
    activeIndex = index;
    const rows = list.children;
    let activeId = '';
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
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

  function render() {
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

  function move(delta) {
    const enabledIndices = [];
    for (let i = 0; i < filtered.length; i += 1) if (filtered[i].enabled) enabledIndices.push(i);
    if (!enabledIndices.length) return;
    const pos = enabledIndices.indexOf(activeIndex);
    const nextPos = pos < 0 ? (delta > 0 ? 0 : enabledIndices.length - 1) : (pos + delta + enabledIndices.length) % enabledIndices.length;
    setActive(enabledIndices[nextPos], { scroll: true });
  }

  // --- lifecycle -----------------------------------------------------------------------------

  function open() {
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

  function close({ restore = true } = {}) {
    if (!isOpen()) return;
    const target = savedFocus;
    savedFocus = null;
    ui.set({ palette: false });
    overlays.closed('palette');
    if (restore) restoreFocus(target);
    // Put away for another overlay: the keyboard leaves the hidden search field (C2).
    else if (root.contains(document.activeElement)) document.activeElement.blur();
  }
  // Another overlay opening (a card, the source view, the Lab's menu, from the menu bar)
  // closes the palette without handing the keyboard back to the text behind it (C2).
  overlays.register('palette', () => close({ restore: false }));

  function toggle() {
    if (isOpen()) close({ restore: true });
    else open();
  }

  function execute(item) {
    if (!item || !item.enabled) return;
    recent = recordRecent(recent, item.command);
    close({ restore: true });
    if (item.native) native.call('app.command', { name: item.command }).catch(() => {});
    else keys.perform(item.command);
  }

  function runActive() {
    if (activeIndex < 0 || activeIndex >= filtered.length) return;
    execute(filtered[activeIndex]);
  }

  // --- events --------------------------------------------------------------------------------

  const stop = (event) => {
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
    const row = event.target.closest?.('.row');
    if (!row || row.getAttribute('aria-disabled') === 'true') return;
    const index = Number(row.dataset.index);
    if (Number.isInteger(index) && index >= 0 && index < filtered.length && index !== activeIndex) {
      setActive(index, { scroll: false });
    }
  });

  list.addEventListener('click', (event) => {
    const row = event.target.closest?.('.row');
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
