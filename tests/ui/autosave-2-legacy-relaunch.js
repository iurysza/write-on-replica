// launch: --multi-window --setting welcomed=true --state build/results/ui/autosave-1-legacy/state
// Old-format (v1) drafts at launch:
// - old untitled draft opens
// - old draft whose file already matches disk is discarded and NOT offered back
// - old draft whose file differs recovers with its text while leaving the file on disk intact
await document.fonts.ready;

const shell = () => t.call('test.shell');

await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows.every((w) => w.ready);
}, 4000, 'the two genuinely unrecovered old drafts to open');

const s = await shell();
t.equal(s.openWindows.length, 2, 'only 2 windows opened (already-saved draft was not offered back)');
t.equal(s.drafts.map((d) => d.id).sort(), ['legacy-1-untitled', 'legacy-3-diverged'], 'already-saved draft was discarded');

const htmls = [];
for (let i = 0; i < s.openWindows.length; i++) {
  htmls.push((await t.call('test.window', { index: i, action: 'eval', js: 'return window.writeOn.editor.getState().html;' })).value);
}
t.assert(htmls.some((h) => h.includes('From before autosave.')), 'old untitled draft opened with its text');
t.assert(htmls.some((h) => h.includes('Newer crashed edits.')), 'old diverged draft opened with its crashed edits');
t.assert(!htmls.some((h) => h.includes('Matches disk exactly.')), 'already-saved draft was NOT offered back');
