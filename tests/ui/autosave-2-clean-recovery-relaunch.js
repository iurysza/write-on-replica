// launch: --multi-window --setting welcomed=true --state build/results/ui/autosave-1-clean-recovery/state
// Clean recovery, part two: the launch after autosave-1-clean-recovery.js quit cleanly with a
// conflict draft. The draft comes back without saying Write On quit unexpectedly (Finding 13),
// and the draft closed with Discard stays closed (Finding 12).
const { editor } = window.writeOn;
await document.fonts.ready;

const shell = () => t.call('test.shell');
const tip = document.querySelector('#tooltip');

const s = await shell();
t.equal(s.openWindows.length, 1, `one window comes back (${JSON.stringify(s.openWindows.map((w) => w.title))})`);
t.equal(s.openWindows.map((w) => [w.file, w.title, w.hasDraft]), [[null, 'Target', true]], 'the conflict draft is recovered, not target.md as it is on disk');
t.assert(editor.getState().html.includes('Local edit.'), 'with the local edits in it');
t.assert(!s.openWindows.some((w) => w.title === 'Stuck'), 'the discarded window does not come back');
const stuck = s.drafts.find((d) => d.name === 'Stuck');
t.equal(stuck?.closed, true, 'its draft stays closed');
t.assert(!stuck?.text.includes('Never flushed.'), 'and holds only what was on disk before Discard');
await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'the recovery note to show');
t.assert(!tip.textContent.includes('quit unexpectedly'), `after a clean quit the note does not blame a crash: ${tip.textContent}`);
