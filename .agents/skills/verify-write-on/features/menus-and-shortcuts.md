# Menu bar, context menu and shortcuts

The native menu bar, the page's right-click menu, the Control shortcuts of the page, the
Command keys of the menu bar, and the card that lists them.

## Sub-features

- The menus, their items, keys, ticks and enabled state (`menubar`)
- Choosing an item does what its shortcut does (`menubar`)
- The context menu `#menu` and the shortcuts card `#card` (`menu`)
- Chords reach the page or the menu bar as they do from a keyboard (`verify-harness`)

## How to get to it (user POV)

The menu bar at the top of the screen; right-click in the text; Help ▸ Keyboard Shortcuts
or the `#open-shortcuts` button.

## Driving it with the --ui-test harness

```js
t.equal((await t.menu()).map((i) => i.title), ['Write On', 'File', 'Edit', 'Format', 'View', 'Tools', 'Window', 'Help'], 'the menus');
const item = await t.item('View', 'Overflow');      // { title, key: '⌃⇧D', enabled, on, … }
await t.pick('View', 'Overflow');
await t.until(async () => (await t.item('View', 'Overflow')).on, 1500, 'its tick');
await t.chord('Ctrl+Shift+D');                        // the same, from the keyboard
const [x, y] = t.pointOfText('corner');
await t.rightClick(x, y);                             // the page's own menu
```

Proof: the item's `on` and `enabled` before and after, the page's state
(`window.writeOn.ui.get('overflow')`), and a snapshot. `scripts/verify.sh menus --evidence DIR`.

## Gotchas

- The menu bar is never on screen in a run, so it is in no snapshot. Its state is proved
  by `t.menu` / `t.item`, logged with `t.log` if it should be in result.json.
- A Command chord is offered to the page first and then to the menu bar, as AppKit does.
  A Control chord goes to the page only.
- `menubar` fails on macOS 26 on the baseline: the system adds `Writing Tools` to Edit.
- A new shortcut needs its key in `KeyMap` (`UITestHarness.swift`) if it is not there.
