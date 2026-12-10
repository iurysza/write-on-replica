// The translucent window: off unless asked for, and then what is behind the window shows
// through the theme's ground, blurred, as strongly as Settings says.
const settings = (params = {}) => t.call('test.settings', params);
const { theme } = window.writeOn;
await theme.ready;
const bodyGround = () => getComputedStyle(document.body).backgroundColor;

const off = await settings({ section: 'appearance' });
t.equal([off.translucent, off.strengthEnabled], [false, false], 'it is off, and its strength is nothing to set');
t.assert(off.keyReachable.includes('Translucent background'), `Tab reaches its switch (${off.keyReachable.join(', ')})`);
const solid = await t.call('test.look', {});
t.equal([solid.opaque, solid.blur, solid.fullSize], [true, false, false], 'the window is opaque');
const before = [window.innerWidth, window.innerHeight];

const on = await settings({ translucent: true, picture: 'settings-translucent' });
t.equal([on.translucent, on.strengthEnabled, on.strength], [true, true, 50], 'on, at half strength');
t.equal(on.clipped, [], 'none of its words are cut short');
await t.until(() => theme.translucent, 3000, 'the page is told');
t.equal(bodyGround(), 'rgba(0, 0, 0, 0)', 'the page paints no ground of its own');
const through = await t.call('test.look', {});
t.equal([through.opaque, through.blur, through.ground], [false, true, ''], 'the window is clear, over the blur');
t.assert(through.solid > 0.5 && through.solid < 1, `the theme’s ground is over it, thinned (${through.solid})`);
t.equal([window.innerWidth, window.innerHeight], before, 'the page keeps its size');
t.equal((await t.call('settings.get', {})).translucent, true, 'it is kept');
await t.snap('translucent-50');

// Stronger shows more, and never so much that the text is hard to read (tests/unit/theme.test.js).
let last = through.solid;
for (const strength of [0, 100]) {
  await settings({ strength });
  const now = await t.call('test.look', {});
  if (strength === 0) t.equal(now.solid, 1, 'at no strength the ground is solid');
  else t.assert(now.solid < last && now.solid >= 0.5, `at full strength it is at its thinnest (${now.solid})`);
  last = strength === 0 ? through.solid : now.solid;
  await t.snap(`translucent-${strength}`);
}

// In a light theme too.
await settings({ themeMode: 'light' });
await t.until(() => theme.kind === 'light', 3000, 'the page is light');
const light = await t.call('test.look', {});
t.assert(!light.opaque && light.solid >= 0.5, 'a light theme is translucent the same way');
await t.snap('translucent-light');

await settings({ themeMode: 'dark', translucent: false });
await t.until(() => !theme.translucent, 3000, 'the page is told');
const back = await t.call('test.look', {});
t.equal([back.opaque, back.blur, back.fullSize, back.ground], [true, false, false, solid.ground], 'off again, the window is as it was');
t.equal([window.innerWidth, window.innerHeight], before, 'and the page the size it was');
