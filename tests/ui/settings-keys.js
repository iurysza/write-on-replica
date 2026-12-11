const settings = (params) => t.call('test.settings', params);

const file = await t.call('test.keys');
t.equal(file.text, null, 'there is no keybindings.json to begin with');

const shown = await settings({ section: 'shortcuts' });
t.equal(shown.section, 'shortcuts', 'Shortcuts shows');
t.assert(shown.keysPath.endsWith('/keybindings.json'), `the path of the file is there at once: "${shown.keysPath}"`);
const home = (path) => path.replace(/^~/, '');
t.assert(file.path.endsWith(home(shown.keysPath)), `and it is the file the app reads: ${file.path}`);
t.equal(shown.clipped, [], 'none of it cut short');
t.equal((await t.call('test.keys')).text, null, 'looking at it makes no file');

const after = await settings({ revealKeys: true, picture: 'settings-keys-revealed' });
const made = await t.call('test.keys');
t.assert(/^\/\/ Write On: your own keys\./.test(made.text ?? ''), 'Reveal in Finder makes the file to start from');
t.equal(made.problems, [], 'with nothing wrong in it');
t.equal([after.keysPath, after.section], [shown.keysPath, 'shortcuts'], 'and the path shown is still the same one');

await settings({ revealKeys: true });
t.equal((await t.call('test.keys')).text, made.text, 'asked again, the file is left as it is');
t.equal(after.shown, false, 'all of it without a window on the screen');
