// launch: --setting read=false --setting alternates=false
// The mode the app was left in comes back at the next launch (design spec 6.1). The toggle of
// the marks does not: they are on in every window that opens, and an "off" that an earlier
// version stored is not read.
const { ui } = window.writeOn;
const $ = (selector) => document.querySelector(selector);
const style = (selector) => getComputedStyle($(selector));

t.assert(!ui.get('read'), 'it opens with the tools on, as it was left');
t.assert(ui.get('alternates'), 'and with the marks on, though "off" is what is stored');
t.equal(style('#save').visibility, 'visible', 'the chrome is there from the first frame');
t.equal(Number(style('#save').opacity), 1, 'without fading in');
t.equal(style('#decor').visibility, 'visible', 'the marks show');
t.equal($('#toggle-alternates').getAttribute('aria-pressed'), 'true', 'the toggle shows its state');
t.assert($('#toggle-alternates').classList.contains('is-on'), 'and is lit');

// Nothing is written back just for having started.
const saved = await t.call('settings.get', {});
t.equal([saved.read, saved.alternates], [false, false], 'the stored settings are as they were');
// With what is stored comes the look the window is in, which the shell works out and does not store.
const told = ['theme', 'translucency', 'translucent'];
t.equal(Object.keys(saved).filter((name) => !told.includes(name)).sort(), ['alternates', 'read', 'sound'], 'with nothing added (a scripted run is given sound: false)');
t.equal([saved.theme, saved.translucent], ['write-on', false], 'and the look is the one the app comes in');

// The toggle is for this window, while it is open: nothing of it is stored.
await t.click(...t.center($('#toggle-alternates')));
t.equal([ui.get('alternates'), style('#decor').visibility], [false, 'hidden'], 'the toggle still hides the marks');
await t.click(...t.center($('#toggle-alternates')));
t.assert(ui.get('alternates'), 'and shows them again');
t.equal((await t.call('settings.get', {})).alternates, false, 'and neither click is stored');
