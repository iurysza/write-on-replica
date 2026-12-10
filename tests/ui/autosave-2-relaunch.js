// launch: --setting welcomed=true --state build/results/ui/autosave-1-quit/state
// Auto Save, part two: relaunch after clean quit restores the open file cleanly with all text.
const { editor } = window.writeOn;
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const shell = () => t.call('test.shell');

const s = await shell();
t.equal([s.file, s.dirty, s.edited, s.title], ['essay.md', false, false, 'essay'], 'relaunch restores essay.md cleanly');
t.equal($('#save').classList.contains('is-on'), false, 'Save icon is dim');
t.equal(s.drafts.length, 0, 'no stray drafts');
t.assert(editor.getState().html.includes('Autosaved quietly. Focus. Sleep. Final!'), 'last keystroke before quit is intact');
await t.wait(200);
t.assert(Number(getComputedStyle($('#tooltip')).opacity) < 0.01, 'no crash-recovery banner on clean relaunch');
