// The Settings window, section by section, in the system's light look and its dark one:
// pictures to look at, and the checks a picture cannot make for itself. Nothing in it is
// anyone's: the key is a made-up one, kept in memory.
const settings = (params = {}) => t.call('test.settings', params);

const first = await settings();
t.equal(first.sections, ['General', 'Appearance', 'AI', 'Shortcuts'], 'the list has the four sections');
t.equal([first.section, first.shown], ['general', false], 'it opens on General, and is never put on the screen');

await settings({ key: 'fake-key-saved-in-settings', address: 'http://127.0.0.1:9/v1', model: 'a-model-with-quite-a-long-name-to-it' });

for (const section of ['general', 'appearance', 'ai', 'shortcuts']) {
  for (const dark of [false, true]) {
    const shown = await settings({ section, dark, picture: `settings-${section}-${dark ? 'dark' : 'light'}` });
    t.equal(shown.section, section, `${section} shows`);
    t.equal(shown.clipped, [], `none of its words are cut short (${dark ? 'dark' : 'light'})`);
    t.equal(shown.keyField, '', 'and the key is not left on show');
  }
  // At the smallest size the window can have, everything still fits.
  const small = await settings({ section, size: [680, 400], picture: `settings-${section}-smallest` });
  t.equal(small.clipped, [], `nor at the smallest size (${section})`);
}

// The chooser behind "Other…".
await settings({ section: 'appearance', otherFont: true });
for (const dark of [false, true]) await settings({ chooserPicture: `font-chooser-${dark ? 'dark' : 'light'}`, dark });
await settings({ fontCancel: true });
