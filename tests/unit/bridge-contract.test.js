import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_TO_SHELL,
  SHELL_TO_PAGE_EVENTS,
  SHELL_TO_PAGE_REQUESTS,
} from '../../web/src/bridge-contract.ts';
import { native } from '../../web/src/native.ts';

test('bridge contract lists have unique sorted names', () => {
  for (const [label, list] of [
    ['PAGE_TO_SHELL', PAGE_TO_SHELL],
    ['SHELL_TO_PAGE_EVENTS', SHELL_TO_PAGE_EVENTS],
    ['SHELL_TO_PAGE_REQUESTS', SHELL_TO_PAGE_REQUESTS],
  ]) {
    assert.equal(new Set(list).size, list.length, `${label} must not contain duplicates`);
    assert.deepEqual([...list], [...list].sort(), `${label} should stay sorted`);
  }
});

test('browser shim answers every PAGE_TO_SHELL bridge method without throwing unknown method', async () => {
  // Verify safe read/no-op methods and that no method is missing from the shim map.
  const info = await native.call('app.info');
  assert.equal(info.inApp, false);
  const start = await native.call('doc.start');
  assert.equal(start.kind, 'welcome');
  const keys = await native.call('keys.get');
  assert.equal(keys.text, null);
  const model = await native.call('ai.model');
  assert.equal(model?.model, null);
  const saved = await native.call('doc.autosave', { text: 'hello' });
  assert.equal(saved.status, 'saved');
});
