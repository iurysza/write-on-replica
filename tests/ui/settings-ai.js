// Settings ▸ AI, saving and removing the key when the keychain will not (Finding 17 / B9). The
// run's keychain is one in memory; `keychainFails` has it refuse, as a locked one would. The
// key saved before stays, the one typed stays in the field, and Settings says what went wrong
// instead of "No key yet". Nothing in it is anyone's: the keys are made up.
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
  // The keychain works again: the key saved before is still the one in use.
  // A refresh looks the key up again.
  const s = await settings({ keychainFails: false, environment: {} });
  t.equal([s.keyNote, s.forgettable], ['Using the key saved here.', true], 'the first key was never lost');
}
{
  const s = await settings({ key: 'fake-key-the-second' });
  t.equal([s.keyNote, s.keyField], ['Using the key saved here.', ''], 'saving again works once the keychain does');
  t.assert((await settings({ forget: true })).keyNote.startsWith('No key yet.'), 'and removing it works');
  t.equal((await settings()).forgettable, false, 'with nothing left to remove');
}
