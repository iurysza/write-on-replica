const settings = (params = {}) => t.call('test.settings', params);

{
  const s = await settings({ key: 'fake-key-the-first' });
  t.equal([s.keyNote, s.keyField, s.forgettable], ['Using the key saved here.', '', true], 'a key typed into Settings is saved');
}
{
  const s = await settings({ keychainFails: true, key: 'fake-key-the-second' });
  t.assert(/^Could not save key to Keychain: /.test(s.keyNote), `a failed save says so: ${s.keyNote}`);
  t.equal(s.keyField, 'fake-key-the-second', 'and the key typed stays in the field to try again');
}
{
  const s = await settings({ forget: true });
  t.assert(/^Could not remove key from Keychain: /.test(s.keyNote), `a failed removal says so: ${s.keyNote}`);
}
{
  const s = await settings({ keychainFails: false, environment: {} });
  t.equal([s.keyNote, s.forgettable], ['Using the key saved here.', true], 'the first key was never lost');
}
{
  const s = await settings({ key: 'fake-key-the-second' });
  t.equal([s.keyNote, s.keyField], ['Using the key saved here.', ''], 'saving again works once the keychain does');
  t.assert((await settings({ forget: true })).keyNote.startsWith('No key yet.'), 'and removing it works');
  t.equal((await settings()).forgettable, false, 'with nothing left to remove');
}
