// launch: --setting font=Nosuchfontonthismac
// A font that is not on the Mac any more (it was removed, or the settings came from
// another Mac): the text is in the usual font, nothing is broken, and the choice is kept
// in case the font comes back.
const { editor, font, decor } = window.writeOn;
await document.fonts.ready;
const style = getComputedStyle(document.getElementById('editor'));
t.equal([font.chosen, font.shown], ['Nosuchfontonthismac', 'IBM Plex Mono'], 'the font that was kept is not here, so the text is in the usual one');
t.equal(style.fontFamily.split(',')[0].replace(/"/g, ''), 'IBM Plex Mono', 'the piece is set in it');
t.equal(document.documentElement.style.getPropertyValue('--write'), '', 'and the stylesheets are told of no other');
t.equal((await t.call('settings.get', {})).font, 'Nosuchfontonthismac', 'what was kept is left as it was');

const shown = await t.call('test.settings', { section: 'appearance', picture: 'settings-font-missing' });
t.equal(shown.font, 'Nosuchfontonthismac', 'Settings still shows the choice');
t.assert(shown.fonts.includes('Nosuchfontonthismac (missing)'), `and says the font is not here: ${shown.fonts.join(', ')}`);
t.equal(shown.fontNote, 'Nosuchfontonthismac is not on this Mac, so the text is in IBM Plex Mono. It comes back when the font does.', 'with a line about it');
t.equal(shown.clipped, [], 'none of it cut short');

// The page works as it does with any font.
editor.setState({ html: '<p>One <span data-vid="w1">plain</span> word here.</p>', groups: { w1: { scope: 'word', active: 0, variants: [{ text: 'plain' }, { text: 'simple' }] } }, overflow: '' });
editor.focus();
editor.select({ block: 0, offset: 20 });
await t.type(' More.');
await t.until(() => editor.root.textContent === 'One plain word here. More.', 2000, 'typing to land');
decor.draw();
t.assert(document.querySelector('#decor .mark[data-vid="w1"] .line'), 'and the marks are drawn');
await t.snap('font-missing');

// Another font can be chosen, and the one that is gone leaves the list.
const after = await t.call('test.settings', { font: 'Charter' });
await t.until(() => font.shown === 'Charter', 1500, 'the window to follow');
t.assert(!after.fonts.some((name) => name.startsWith('Nosuchfont')), 'a font chosen in its place takes its place');
