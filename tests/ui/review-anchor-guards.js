// Review anchor guards (M12): applying a suggestion never overwrites text that changed since
// it was made, for every scope (Finding 4 / B2), and an inline anchor whose words were deleted
// detaches instead of jumping to another copy of its quote elsewhere (Finding 10 / B7).
const { editor, ui, review } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const itemOf = (id) => review.list({ status: 'all' }).find((r) => r.id === id);
const applyButton = (id) => document.querySelector(`#review .review-card[data-id="${id}"] button[data-action="apply"]`);

const PARA = 'The draft paragraph says too much and wanders.';
editor.setState({
  html: ['<p># Anchor guards</p>', '<p><br></p>', `<p>${PARA}</p>`, '<p><br></p>', '<p>Closing words.</p>'].join(''),
  groups: {},
  overflow: '',
});
await t.settle();

// --- Finding 4: an edited paragraph-scope suggestion is refused, then undo re-attaches --------

{
  const sug = review.suggest({ block: 2, replace: 'The draft says less.', body: 'Cut it down.' });
  t.equal([sug.ok, sug.review.scope], [true, 'paragraph'], 'paragraph-scope suggestion added');
  const id = sug.review.id;
  await t.settle();
  t.equal(applyButton(id)?.disabled, false, 'Apply is enabled while the paragraph is unchanged');

  editor.select({ block: 2, offset: PARA.length });
  editor.root.focus();
  await t.type(' Mine.');
  await t.settle();
  const edited = `${PARA} Mine.`;
  t.equal(textOf(2), edited, 'the user edited the paragraph');
  t.equal(itemOf(id).anchor.detached, true, 'the suggestion detaches from the edited paragraph');
  t.equal(applyButton(id)?.disabled, true, 'Apply is disabled on the card');

  const refused = review.apply(id);
  t.equal([refused.ok, refused.code], [false, 'detached'], 'applying is refused');
  t.equal(textOf(2), edited, 'the user edit is NOT overwritten');
  t.equal(itemOf(id).status, 'open', 'the suggestion stays open');

  // Undo the typing until the paragraph is back to the exact text the suggestion was made for.
  for (let i = 0; i < 10 && textOf(2) !== PARA; i += 1) {
    await t.key('z', { meta: true });
    await t.settle();
  }
  t.equal(textOf(2), PARA, 'undo restores the original paragraph');
  t.equal(itemOf(id).anchor.detached, undefined, 'the suggestion re-attaches');
  t.equal(applyButton(id)?.disabled, false, 'Apply is enabled again');

  const applied = review.apply(id);
  t.equal(applied.ok, true, 'the suggestion applies cleanly after undo');
  t.equal(textOf(2), 'The draft says less.', 'the paragraph is replaced');
  t.equal(itemOf(id).status, 'applied', 'marked applied');
  review.clear();
  await t.settle();
}

// --- Finding 10: deleting an anchored "the" detaches, it does not jump to block 4 -----------

{
  editor.setState({
    html: ['<p>Read the opening line.</p>', '<p><br></p>', '<p>A middle line.</p>', '<p><br></p>', '<p>Keep the closing bright.</p>'].join(''),
    groups: {},
    overflow: '',
  });
  await t.settle();
  const sug = review.suggest({ block: 0, quote: 'the', replace: 'this', body: 'More specific.' });
  t.equal([sug.ok, sug.review.anchor.block, sug.review.anchor.start], [true, 0, 5], 'inline suggestion on "the" in block 0');
  const id = sug.review.id;

  // Delete "the " in block 0 with the keyboard.
  editor.select({ block: 0, offset: 9 });
  editor.root.focus();
  for (let i = 0; i < 4; i += 1) await t.key('Backspace');
  await t.settle();
  t.equal(textOf(0), 'Read opening line.', 'the anchored words are gone');

  const after = itemOf(id);
  t.equal(after.anchor.detached, true, 'the anchor detaches');
  t.equal(after.anchor.block, 0, 'it did not jump to "the" in block 4');
  t.equal(document.querySelector(`#underlay .review-hl[data-review-id="${id}"]`), null, 'no highlight is drawn on block 4');

  const refused = review.apply(id);
  t.equal([refused.ok, refused.code], [false, 'detached'], 'applying is refused');
  t.equal(textOf(4), 'Keep the closing bright.', 'block 4 is NOT rewritten');

  for (let i = 0; i < 10 && textOf(0) !== 'Read the opening line.'; i += 1) {
    await t.key('z', { meta: true });
    await t.settle();
  }
  t.equal(textOf(0), 'Read the opening line.', 'undo restores the words');
  t.equal([itemOf(id).anchor.detached, itemOf(id).anchor.block], [undefined, 0], 're-attaches in block 0');
  review.clear();
}
