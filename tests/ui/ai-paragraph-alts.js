// Paragraph-scope AI alternatives send existing paragraph variants in the prompt (design spec 6.6).
const { editor, ui, panel } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const P_ORIG = 'First drafts are rarely right. Keep the other versions close so you can compare them.';
const P_ALT = 'Early drafts are messy. Hold onto alternate takes where you can see them.';

editor.setState({
  html: `<p><br></p><p data-vid="para001">${P_ORIG}</p>`,
  groups: {
    para001: { scope: 'paragraph', variants: [P_ORIG, P_ALT], active: 0 },
  },
  overflow: '',
});
await t.settle();

const provider = () => t.call('test.ai', {});
await t.call('test.ai', {
  set: {
    chunks: [
      'A first draft is just a starting point. Keeping other tries nearby makes choosing easier.\n',
      'No draft lands on the first try. Leave the other versions in place so you can weigh them.\n',
      'Drafts take a few passes. Keep each attempt right where it belongs.\n',
    ],
    firstMs: 40,
    everyMs: 20,
  },
});

editor.select({ block: 1, offset: 5 });
await t.settle();
await t.key('g', { ctrl: true, shift: true });

await t.until(async () => (await provider()).requests.length === 1, 3000, 'the paragraph AI request to reach the provider');
const [request] = (await provider()).requests;
const prompt = request.messages.map((m) => m.content).join('\n');
t.assert(prompt.includes(`- ${P_ORIG}`), 'the prompt includes the active paragraph version');
t.assert(prompt.includes(`- ${P_ALT}`), 'the prompt includes other existing paragraph versions');

await t.until(() => editor.groups.para001.variants.length === 5, 5000, 'the three AI paragraph alternatives to arrive');
t.equal(editor.groups.para001.ai.length, 3, 'all three are marked as AI variants');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'Esc closes the panel');
