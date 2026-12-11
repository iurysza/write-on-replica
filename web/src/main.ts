import { native } from './native.ts';
import { ui } from './state.ts';
import { commands } from './commands.ts';
import { createEditor } from './editor/editor.ts';
import { createDecor } from './editor/decor.ts';
import { initReadMode } from './features/readmode.ts';
import { initVim } from './features/vim.ts';
import { initTooltips } from './features/tooltips.ts';
import { createAlternatives } from './features/alternatives.ts';
import { createPanel } from './features/panel.ts';
import { createContextMenu } from './features/contextmenu.ts';
import { initShortcuts } from './features/shortcuts.ts';
import { createCards } from './features/cards.ts';
import { createPalette } from './features/palette.ts';
import { initAIAlternatives } from './features/ai-alternatives.ts';
import { initGhost } from './features/ghost.ts';
import { initEmphasis } from './features/emphasis.ts';
import { initFormat } from './features/format.ts';
import { createOverflow } from './features/overflow.ts';
import { createReview } from './features/review.ts';
import { createSourceView } from './features/sourceview.ts';
import { createLab } from './features/lab.ts';
import { initSharing } from './features/share.ts';
import { initReach } from './features/reach.ts';
import { createFiles } from './features/files.ts';
import { initTextSize } from './features/textsize.ts';
import { initTextWidth } from './features/textwidth.ts';
import { initUISize } from './features/uisize.ts';
import { initFont } from './features/font.ts';
import { initTheme } from './features/theme.ts';
import { initTab } from './features/tab.ts';
import { createOverlays } from './doc/overlays.ts';
import { createAIClient } from './ai/client.ts';
import { createSound } from './fx/sound.ts';
import { createExplosions } from './fx/explosion.ts';
import { byId } from './features/dom.ts';
import type { InterfaceSettings } from './types/bridge.ts';
import type { UIPatch } from './state.ts';
import { isBoolean } from './types/json.ts';

// What the shell keeps between launches. The alternates toggle is not among them: the marks
// of alternatives are on in every window that opens, and the toggle hides them in that
// window until it closes. Left off and remembered, text with alternatives looked like plain
// text at the next launch, with nothing to say why. A value stored by an earlier version is
// not read.
const REMEMBERED = ['read', 'sound', 'vim', 'vimVisualLines'] as const;

/** The remembered flags `from` holds as booleans, and nothing else. */
function rememberedIn(from: InterfaceSettings | null | undefined): UIPatch {
  const patch: UIPatch = {};

  for (const name of REMEMBERED) {
    const value = from?.[name];

    if (isBoolean(value)) patch[name] = value;
  }

  return patch;
}

const editor = createEditor(byId('editor', HTMLElement));

// A browser checks spelling unless told not to. In the app that is the Edit menu's to say.
if (!native.inApp) document.documentElement.spellcheck = false;

// Start as the app was left, with the document the shell has for this window. The controls
// stay out of sight until this is known, so that none of them flashes by on the way into
// read mode. Catch any settings pushed while startup waits so none are dropped.
const startupSettings: InterfaceSettings = {};

const stopStartupSettings = native.on('settings.changed', (changed) => {
  if (Object(changed) === changed) Object.assign(startupSettings, changed);
});

const [fetchedSaved, own, start] = await Promise.all([
  native.call('settings.get').catch((): InterfaceSettings => ({})),
  native.call('keys.get').catch(() => ({ text: null })),
  native.call('doc.start').catch(() => ({ kind: 'welcome' as const })),
]);

stopStartupSettings();

const saved: InterfaceSettings = { ...fetchedSaved, ...startupSettings };

// The colors first: nothing is shown in any others on the way.
const theme = initTheme({ native, saved });

ui.set(rememberedIn(saved));

ui.paint();

document.body.classList.remove('is-booting');

// A setting that came from another window (or Settings) is applied here and not sent back,
// so two windows never echo one change between them (C5).
let remoteSetting = false;

ui.on((flags, patch) => {
  if (remoteSetting) return;
  const changed: Partial<InterfaceSettings> = {};

  for (const name of REMEMBERED) if (name in patch) changed[name] = flags[name];

  if (Object.keys(changed).length) native.call('settings.set', changed).catch(() => {});
});

// The keyboard: which keys ask for which command. The features below say what the commands do.
const keys = initShortcuts({ editor, ui, commands, native });

// Keys that are commands (Vim normal or visual) write nothing, even through an input method.
editor.setCanType(() => keys.typing);

const decor = createDecor({ svg: byId('decor', SVGSVGElement), underlay: byId('underlay', HTMLElement), editor });
const sound = createSound({ enabled: () => ui.get('sound') });
const explosions = createExplosions({ canvas: byId('fx', HTMLCanvasElement) });
const alternatives = createAlternatives({ editor, ui, decor, sound, explosions, keys, commands });
const panel = createPanel({ editor, ui, alternatives, commands, decor });

// One modal overlay at a time (doc/overlays.ts): the palette, a card, the source view or the Lab's menu.
const overlays = createOverlays();
const menu = createContextMenu({ editor, ui, alternatives, commands, keys, overlays });
const cards = createCards({ editor, keys, ui, overlays });
const ai = createAIClient(native);
const aiAlternatives = initAIAlternatives({ editor, panel, alternatives, ai, commands, keys });

initTab({ editor, ui, keys, commands, alternatives });

initGhost({ editor, commands });

initEmphasis({ editor, commands });

initFormat({ editor, commands });

const overflow = createOverflow({ editor, ui, commands });
const review = createReview({ editor, ui, decor, commands, native });

// While a trim is out, the Markdown tab and Post to X use the piece with the trim's cuts made.
const trimmed = () => lab.trimmed();
const source = createSourceView({ editor, ui, commands, native, trimmed, overlays });
const lab = createLab({ editor, ui, ai, commands, cards, source, keys, native, overlays, savedScanStrength: saved.scanStrength, savedScanSpeed: saved.scanSpeed, savedScanStyle: saved.scanStyle });

initReadMode({ editor, ui, commands });

const tooltips = initTooltips();

initReach({ editor });

initSharing({ editor, ui, commands, native, tooltips, sound, explosions, trimmed });

// When a closing window hands over its last text, every AI request stops first, so that no
// suggestion lands in the document after that text was taken.
const files = createFiles({
  editor,
  ui,
  commands,
  native,
  tooltips,
  onSeal: () => {
    aiAlternatives.seal();
    ai.cancelAll();
  },
});

// The menu bar's items run the same commands as the keys.
native.on('menu.command', ({ name }) => keys.perform(name));

// Settings changed in the Settings window apply to every open window at once.
native.on('settings.changed', (changed) => {
  const patch = rememberedIn(changed);

  if (!Object.keys(patch).length) return;
  remoteSetting = true;

  try {
    ui.set(patch);
  } finally {
    remoteSetting = false;
  }
});

// The size and width of the text, as they were left.
const textSize = initTextSize({ commands, native, decor, saved: saved.textSize });

const textWidth = initTextWidth({
  native,
  saved: saved.textWidth,
  laidOut: () => {
    decor.draw();
    window.dispatchEvent(new Event('resize'));
  },
});

const uiSize = initUISize({
  native,
  saved: saved.uiSize,
  laidOut: () => {
    window.dispatchEvent(new Event('resize'));
  },
});

// And its font. The marks, the block caret and the source view are measured from the text:
// they hear that it has been laid out afresh the way they hear of everything else that
// does that, a font arriving and the window changing.
const font = initFont({
  native,
  saved: saved.font,
  laidOut: () => {
    document.fonts.dispatchEvent(new Event('loadingdone'));
    window.dispatchEvent(new Event('resize'));
  },
});

// Undo is the document's own: the browser's history knows nothing of groups.
commands.register('undo', () => editor.undo());

commands.register('redo', () => editor.redo());

commands.register('shortcuts', () => cards.toggle('shortcuts'));

byId('open-shortcuts', HTMLElement).addEventListener('click', () => commands.run('shortcuts'));

// Optional Vim mode: registered before keys.load so keybindings.json can rebind its commands.
const vim = initVim({ editor, ui, keys, commands, cards, alternatives, lab });

// Command palette: registered before keys.listen() so its capture-phase listener runs ahead of
// global shortcuts and Vim while open.
const palette = createPalette({ editor, ui, commands, keys, native, overlays });

// Every command is registered: now the person's own keys for them (keybindings.json), and
// again whenever the shell finds the file changed.
keys.listen();

keys.load(own.text ?? null);

native.on('keys.changed', ({ text }) => keys.load(text ?? null));

// One handle on the running app, for the console and for UI scenarios.
const writeOn = { editor, ui, native, overlays, commands, keys, textSize, textWidth, uiSize, font, theme, ai, decor, sound, explosions, alternatives, panel, menu, cards, overflow, review, source, lab, tooltips, files, vim, palette };

export type WriteOnHandle = typeof writeOn;

window.writeOn = writeOn;

// Everything is listening: now the document.
files.show(start);

Promise.all([document.fonts.ready, theme.ready]).then(() => native.call('app.ready'));

declare global {
  interface Window {
    /** One handle on the running app, for the console and for UI scenarios. */
    writeOn?: WriteOnHandle;
  }
}
