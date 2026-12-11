import test from 'node:test';
import assert from 'node:assert/strict';

import { SHARE_PLATFORMS, MOST, buildShareURL } from '../../web/src/features/share.ts';
import { DEFAULTS } from '../../web/src/keys/defaults.ts';
import { GLOBAL_GROUP_ORDER, inferGlobalGroup } from '../../web/src/keys/catalog.ts';
import { createOverlays } from '../../web/src/doc/overlays.ts';

test('buildShareURL builds encoded compose URLs for Twitter, Threads, and LinkedIn', () => {
  const byId = Object.fromEntries(SHARE_PLATFORMS.map((p) => [p.id, p]));
  const sample = 'Hello & welcome\n\nSecond paragraph?';

  const tw = buildShareURL(byId.twitter, sample);
  assert.equal(tw.fits, true);
  assert.equal(new URL(tw.url).origin + new URL(tw.url).pathname, 'https://x.com/intent/post');
  assert.equal(new URL(tw.url).searchParams.get('text'), sample);

  const th = buildShareURL(byId.threads, sample);
  assert.equal(th.fits, true);
  assert.equal(new URL(th.url).origin + new URL(th.url).pathname, 'https://www.threads.net/intent/post');
  assert.equal(new URL(th.url).searchParams.get('text'), sample);

  const li = buildShareURL(byId.linkedin, sample);
  assert.equal(li.fits, true);
  const liUrl = new URL(li.url);
  assert.equal(liUrl.origin + liUrl.pathname, 'https://www.linkedin.com/feed/');
  assert.equal(liUrl.searchParams.get('shareActive'), 'true');
  assert.equal(liUrl.searchParams.get('text'), sample);
});

test('buildShareURL falls back to bare compose URL when character or link limit is exceeded', () => {
  const byId = Object.fromEntries(SHARE_PLATFORMS.map((p) => [p.id, p]));
  const tooManyChars = 'a'.repeat(MOST.characters + 1);
  const tooLongEncoded = '長い文章を書きました。'.repeat(100);

  for (const platform of [byId.twitter, byId.threads, byId.linkedin]) {
    const overChars = buildShareURL(platform, tooManyChars);
    assert.deepEqual(overChars, { url: platform.compose, fits: false });

    const overLink = buildShareURL(platform, tooLongEncoded);
    assert.deepEqual(overLink, { url: platform.compose, fits: false });
  }
});

test('every card-visible default shortcut maps to a known category in GLOBAL_GROUP_ORDER', () => {
  const seen = new Set();
  for (const entry of DEFAULTS) {
    if (entry.card === false || !entry.keys.length) continue;
    const group = inferGlobalGroup(entry);
    assert.ok(GLOBAL_GROUP_ORDER.includes(group), `${entry.command} mapped to unknown group ${group}`);
    seen.add(group);
  }
  for (const expected of ['Writing', 'Alternatives', 'Review', 'Overflow & Lab', 'View', 'File']) {
    assert.ok(seen.has(expected), `expected category ${expected} to have shortcuts`);
  }
  assert.equal(inferGlobalGroup({ command: 'share' }), 'File');
  assert.equal(inferGlobalGroup({ command: 'post.threads' }), 'File');
  assert.equal(inferGlobalGroup({ command: 'post.linkedin' }), 'File');
});

test('overlays coordinator manages shareMenu alongside other overlays', () => {
  const log = [];
  const overlays = createOverlays();
  overlays.register('shareMenu', () => {
    log.push('close:shareMenu');
    overlays.closed('shareMenu');
  });
  overlays.register('card', () => {
    log.push('close:card');
    overlays.closed('card');
  });

  overlays.opening({ kind: 'shareMenu' });
  assert.ok(overlays.isOpen('shareMenu'));

  overlays.opening({ kind: 'card', name: 'shortcuts' });
  assert.ok(overlays.isOpen('card'));
  assert.deepEqual(log, ['close:shareMenu']);

  overlays.opening({ kind: 'shareMenu' });
  assert.ok(overlays.isOpen('shareMenu'));
  assert.deepEqual(log, ['close:shareMenu', 'close:card']);
});
