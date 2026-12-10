// Review sidebar, in-text highlights, paragraph annotations, general comments,
// in-place suggestions + Cmd+Z undo, click-to-sync, keyboard navigation, Overflow mutual
// exclusion, Command Palette visibility, and Dark (Tokyo Night) / Light (Write On Light) snapshots.
const { editor, ui, commands, review, theme } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const panel = $('#review');
const toggle = $('#toggle-review');
const overflowEl = $('#overflow');
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const settled = (el = panel) => t.until(() => el.getAnimations({ subtree: false }).length === 0, 1500, 'drawer animation to settle');

const DOC = [
  '<p># Field Notes on Clarity</p>',
  '<p><br></p>',
  '<p>Good writing starts when we cut the very good filler words that slow the reader down.</p>',
  '<p><br></p>',
  '<p data-vid="para001">This paragraph already has an alternative group on the left margin, so a review annotation must sit cleanly on the right without colliding.</p>',
  '<p><br></p>',
  '<p>A closing line keeps the momentum steady and leaves one clear thought behind.</p>',
].join('');

editor.setState({
  html: DOC,
  groups: {
    para001: {
      scope: 'paragraph',
      variants: [
        'This paragraph already has an alternative group on the left margin, so a review annotation must sit cleanly on the right without colliding.',
        'An alternative version of this paragraph.',
      ],
      active: 0,
    },
  },
  overflow: 'Spare note in overflow.',
});
await t.settle();

// --- initial state & chrome positioning --------------------------------------------------------

t.equal(ui.get('review'), false, 'Review starts closed');
t.equal(getComputedStyle(panel).visibility, 'hidden', 'and out of sight');
t.equal(toggle.getAttribute('aria-pressed'), 'false', 'Review button is not pressed');
t.equal(toggle.querySelector('.badge').textContent, '', 'no badge when no review notes exist');

// --- adding general comment, paragraph annotation, inline comment, and suggestion -------------

const gen = review.comment({ general: true, body: 'Strong structure overall; tighten the opening verb.', author: 'Claude' });
t.equal(gen.ok, true, 'added general comment');
t.equal([ui.get('review'), ui.get('read')], [true, false], 'adding a review opens the sidebar and leaves Read mode');
await settled();

const inlineSug = review.suggest({
  quote: 'very good filler words',
  replace: 'padded filler',
  body: 'Tighter phrasing removes the hedge.',
  author: 'Claude',
});
t.equal(inlineSug.ok, true, 'added inline suggestion');

const paraNote = review.comment({
  block: 4,
  body: 'Consider splitting this into two shorter sentences.',
  author: 'Editor',
});
t.equal(paraNote.ok, true, 'added paragraph annotation');

const inlineNote = review.comment({
  quote: 'keeps the momentum steady',
  body: 'Nice rhythm here.',
  author: 'Claude',
});
t.equal(inlineNote.ok, true, 'added inline comment');

await t.settle();

// DOM cleanliness: #editor must NEVER get review spans or mutated DOM!
t.equal(editor.root.querySelectorAll('[data-review-id]').length, 0, 'review highlights never mutate #editor DOM');
t.equal(Object.keys(editor.groups), ['para001'], 'review suggestions stay completely separate from Alternatives groups');

// Sidebar sections, badge, and ordering.
t.equal(toggle.querySelector('.badge').textContent, '4', 'chrome button badge shows 4 open notes');
t.equal(panel.querySelector('.review-count').textContent, '4', 'header count pill shows 4');
t.equal($$('#review [data-section="general"] .review-card').length, 1, 'general section pinned at top with 1 card');
const anchoredCards = $$('#review [data-section="anchored"] .review-card');
t.equal(anchoredCards.map((c) => c.dataset.id), [inlineSug.review.id, paraNote.review.id, inlineNote.review.id], 'anchored cards sorted in document order');

// Suggestion card renders crisp inline word diff (<del> and <ins>).
const sugCard = panel.querySelector(`.review-card[data-id="${inlineSug.review.id}"]`);
t.assert(sugCard.querySelector('.review-diff .diff-del')?.textContent.includes('very good'), 'suggestion diff shows deleted text');
t.assert(sugCard.querySelector('.review-diff .diff-ins')?.textContent.includes('padded'), 'suggestion diff shows inserted text');

// In-text highlights exist in #underlay .review-layer and paragraph bar sits on the RIGHT (clear of Alternatives left bar!).
const inlineHl = $(`#underlay .review-hl.inline[data-review-id="${inlineSug.review.id}"]`);
const paraBar = $(`#underlay .review-bar[data-review-id="${paraNote.review.id}"]`);
const altLeftBar = $('#decor .mark.paragraph path.line');
t.assert(Boolean(inlineHl), 'inline suggestion highlight drawn in #underlay');
t.assert(Boolean(paraBar), 'paragraph review bar drawn in #underlay');
if (paraBar && altLeftBar) {
  const rb = paraBar.getBoundingClientRect();
  const lb = altLeftBar.getBoundingClientRect();
  const pageBox = $('#page').getBoundingClientRect();
  t.assert(lb.right < pageBox.left, 'Alternatives paragraph bar stays in left gutter');
  t.assert(rb.left > pageBox.right, 'Review paragraph bar sits cleanly in right gutter without colliding');
}

// --- Dark theme (Tokyo Night) visual snapshot --------------------------------------------------

await t.call('test.settings', { section: 'appearance', themeMode: 'dark', theme: 'tokyo-night' });
await t.until(() => theme.shown === 'tokyo-night', 3000, 'Tokyo Night theme to apply');
review.focus(inlineSug.review.id);
await t.settle();
await t.snap('review-tokyo-night');

// --- Light theme (Write On Light / Paper) visual snapshot --------------------------------------

await t.call('test.settings', { section: 'appearance', themeMode: 'light', theme: 'write-on-light' });
await t.until(() => theme.shown === 'write-on-light', 3000, 'Write On Light theme to apply');
review.focus(inlineSug.review.id);
await t.settle();
await t.snap('review-light');

// Switch back to default dark theme for functional checks.
await t.call('test.settings', { section: 'appearance', themeMode: 'dark', theme: 'write-on' });
await t.until(() => theme.shown === 'write-on', 3000, 'Write On dark theme to apply');
await t.settle();

// --- Click-to-sync: clicking in-text highlight & margin bar focuses card -----------------------

{
  // Click inline comment text in the page -> activates its card without blocking editing caret!
  const pt = t.pointOfText('momentum steady');
  await t.click(...pt);
  await t.settle();
  t.equal(review.activeId(), inlineNote.review.id, 'clicking in-text highlight focuses its card in the Review sidebar');
  t.equal(document.activeElement, editor.root, 'clicking highlight keeps focus in editor for normal editing');

  // Click paragraph review bar -> focuses paragraph annotation card.
  const barBox = $(`#underlay .review-bar[data-review-id="${paraNote.review.id}"]`).getBoundingClientRect();
  await t.click(barBox.left + barBox.width / 2, barBox.top + barBox.height / 2);
  await t.settle();
  t.equal(review.activeId(), paraNote.review.id, 'clicking paragraph margin bar focuses its card');
}

// --- Keyboard navigation & commands ------------------------------------------------------------

{
  await t.chord('Ctrl+Shift+]');
  await t.settle();
  t.equal(review.activeId(), inlineNote.review.id, 'Ctrl+Shift+] steps to next review note');
  await t.chord('Ctrl+Shift+[');
  await t.settle();
  t.equal(review.activeId(), paraNote.review.id, 'Ctrl+Shift+[ steps back to previous review note');
  await t.chord('Ctrl+Shift+[');
  await t.settle();
  t.equal(review.activeId(), inlineSug.review.id, 'Ctrl+Shift+[ reaches suggestion card');

  // Apply active suggestion via keyboard shortcut (Ctrl+Shift+Return) -> edits text in place + Cmd+Z undoes cleanly!
  const beforeApply = textOf(2);
  await t.key('Enter', { ctrl: true, shift: true });
  await t.settle();
  t.equal(textOf(2), 'Good writing starts when we cut the padded filler that slow the reader down.', 'applying suggestion updates document text in place');
  t.equal(Object.keys(editor.groups), ['para001'], 'applying suggestion NEVER creates an Alternatives group');
  t.equal(review.list({ status: 'all' }).find((r) => r.id === inlineSug.review.id)?.status, 'applied', 'suggestion status marked applied');
  t.equal(panel.querySelector('.review-filter').hidden, false, 'Open/All filter appears once an item is applied/resolved');

  // Cmd+Z cleanly reverts both text AND suggestion status!
  await t.key('z', { meta: true });
  await t.settle();
  t.equal(textOf(2), beforeApply, 'Cmd+Z cleanly reverts applied suggestion text');
  t.equal(review.list({ status: 'all' }).find((r) => r.id === inlineSug.review.id)?.status, 'open', 'Cmd+Z restores suggestion back to open');

  // Apply via sidebar Apply button, then resolve next item via Ctrl+Shift+E!
  const applyBtn = panel.querySelector(`.review-card[data-id="${inlineSug.review.id}"] button[data-action="apply"]`);
  await t.click(...t.center(applyBtn));
  await t.settle();
  t.equal(textOf(2), 'Good writing starts when we cut the padded filler that slow the reader down.', 'clicking Apply button applies suggestion in place');

  // Resolve active note via Ctrl+Shift+E.
  const activeBeforeResolve = review.activeId();
  t.assert(Boolean(activeBeforeResolve), 'next open note became active after Apply');
  await t.chord('Ctrl+Shift+E');
  await t.settle();
  t.equal(review.list({ status: 'all' }).find((r) => r.id === activeBeforeResolve)?.status, 'resolved', 'Ctrl+Shift+E resolves active review note');
}

// --- Mutual exclusion with Overflow ------------------------------------------------------------

{
  t.equal([ui.get('review'), ui.get('overflow')], [true, false], 'Review is open, Overflow is closed');
  await t.click(...t.center('#toggle-overflow'));
  await settled(overflowEl);
  t.equal([ui.get('overflow'), ui.get('review')], [true, false], 'opening Overflow automatically closes Review');
  await t.click(...t.center(toggle));
  await settled(panel);
  t.equal([ui.get('review'), ui.get('overflow')], [true, false], 'opening Review automatically closes Overflow');
}

// --- Command Palette & View menu integration ---------------------------------------------------

{
  const viewMenu = (await t.call('test.menu', { path: ['View'] })).items;
  const reviewItem = viewMenu.find((entry) => entry.title === 'Review');
  t.equal([reviewItem?.key, reviewItem?.on], ['⌃⇧C', true], 'View ▸ Review shows ⌃⇧C and checkmark when open');

  await t.chord('Cmd+P');
  await t.until(() => ui.get('palette'), 1500, 'palette to open');
  await t.type('review');
  await t.settle();
  const cmds = $$('#palette .row').map((r) => r.dataset.command);
  t.assert(cmds.includes('review'), 'Command Palette lists review toggle');
  t.assert(cmds.includes('review.next'), 'Command Palette lists review.next');
  t.assert(cmds.includes('review.resolve'), 'Command Palette lists review.resolve');
  await t.key('Escape');
  await t.until(() => !ui.get('palette'), 1500, 'palette to close');
}

// --- Clear button & toggle close ---------------------------------------------------------------

await t.click(...t.center(panel.querySelector('.review-clear')));
await t.settle();
t.equal(review.list({ status: 'all' }).length, 0, 'Clear removes all review items');
t.equal(panel.querySelector('.review-empty').hidden, false, 'empty state shows "No review notes yet"');
t.equal('reviews' in editor.getState(), false, 'getState() omits reviews when cleared');

await t.chord('Ctrl+Shift+C');
await settled();
t.equal(ui.get('review'), false, 'Ctrl+Shift+C closes Review sidebar');
