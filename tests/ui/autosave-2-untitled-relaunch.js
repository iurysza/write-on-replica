// launch: --setting welcomed=true --state build/results/ui/autosave-1-untitled/state
const { editor } = window.writeOn;
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const shell = () => t.call('test.shell');
const menu = async (...path) => (await t.call('test.menu', { path })).items;

const s = await shell();
t.equal([s.file, s.dirty, s.edited, s.title], [null, false, false, 'Open At Quit'], 'open untitled doc comes back cleanly');
t.assert(editor.getState().html.includes('Comes right back.'), 'with its text intact');
t.equal($('#save').classList.contains('is-on'), false, 'Save icon is dim');
await t.wait(200);
t.assert(Number(getComputedStyle($('#tooltip')).opacity) < 0.01, 'no crash banner on clean untitled restore');

t.assert(!s.windows.some((w) => w.name === 'Closed Thought'), 'closed draft did not auto-reopen');
const recentItems = await menu('File', 'Open Recent');
t.assert(recentItems.some((i) => i.title === 'Closed Thought' && i.enabled), 'Closed Thought is enabled in Open Recent ▸ Drafts');

t.equal(await t.pick('File', 'Open Recent', 'Closed Thought'), true, 'can pick Closed Thought from Open Recent');
await t.until(async () => (await shell()).windows.some((w) => w.kind === 'draft' && w.name === 'Closed Thought'), 2000, 'Closed Thought to open from Open Recent');
