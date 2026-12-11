// Injected by the app's UI test harness ahead of a scenario. Never loaded by the page itself.
// A scenario is the body of an async function with `t` in scope.
(() => {
  const call = (method, params = {}) => window.webkit.messageHandlers.writeon.postMessage({ method, params });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const show = (value) => {
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };
  const mods = (o = {}) => ({ ctrl: !!o.ctrl, shift: !!o.shift, alt: !!o.alt, meta: !!o.meta });
  /**
   * One press and release of a key, over when the page has had both. The app hands the two
   * events to WebKit, which passes them on to the page one at a time and in its own time:
   * the answer to test.key comes back before they land, a few keys ahead of the page when
   * keys follow closely. The release is the last the page hears of a press, so that is
   * what is waited for, and whatever the press did to the text is done by then.
   */
  const press = (params) =>
    new Promise((resolve, reject) => {
      const released = () => {
        clearTimeout(lost);
        resolve();
      };
      const lost = setTimeout(() => {
        removeEventListener('keyup', released, true);
        reject(new Error(`the page never had the release of the key ${show(params.key)}`));
      }, 5000);
      addEventListener('keyup', released, { capture: true, once: true });
      call('test.key', params).catch((error) => {
        clearTimeout(lost);
        removeEventListener('keyup', released, true);
        reject(error);
      });
    });
  const failures = [];
  const logs = [];

  const t = {
    call,
    wait: sleep,
    frame,
    async settle() {
      await frame();
      await frame();
    },
    log(...args) {
      logs.push(args.map(show).join(' '));
    },
    assert(condition, message) {
      if (!condition) failures.push(message || 'assertion failed');
      return !!condition;
    },
    equal(actual, expected, message) {
      const a = show(actual);
      const e = show(expected);
      if (a !== e) failures.push(`${message || 'values differ'}: expected ${e}, got ${a}`);
      return a === e;
    },
    same(actual, expected, message) {
      if (actual === expected) return true;
      let i = 0;
      while (i < actual.length && actual[i] === expected[i]) i += 1;
      const around = (s) => `…${s.slice(Math.max(0, i - 30), i + 70)}…`;
      failures.push(`${message || 'strings differ'}: at ${i} expected ${around(expected)}, got ${around(actual)}`);
      return false;
    },
    near(actual, expected, tolerance, message) {
      const ok = typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;
      if (!ok) failures.push(`${message || 'value'}: expected ${expected} ± ${tolerance}, got ${actual}`);
      return ok;
    },
    async until(check, ms = 3000, what = 'condition') {
      const end = performance.now() + ms;
      while (performance.now() < end) {
        try {
          const value = await check();
          if (value) return value;
        } catch {
        }
        await sleep(16);
      }
      failures.push(`timed out waiting for ${what}`);
      return null;
    },
    async snap(name) {
      await t.settle();
      return call('test.snap', { name });
    },
    async pixels(x, y, w, h, color = {}) {
      await t.settle();
      return call('test.pixels', { x, y, w, h, ...color });
    },
    async hover(x, y) {
      await call('test.mouse', { type: 'move', x, y });
      await t.settle();
    },
    async wheel(x, y, dy) {
      await call('test.mouse', { type: 'wheel', x, y, dy });
      await t.settle();
    },
    async click(x, y, o = {}) {
      const base = { x, y, button: o.button || 'left', count: o.count || 1, ...mods(o) };
      await t.hover(x, y);
      await call('test.mouse', { ...base, type: 'down' });
      await call('test.mouse', { ...base, type: 'up' });
      await t.settle();
    },
    async rightClick(x, y, o = {}) {
      await t.click(x, y, { ...o, button: 'right' });
    },
    async drag(from, to, steps = 6) {
      await t.hover(from[0], from[1]);
      await call('test.mouse', { type: 'down', x: from[0], y: from[1] });
      for (let i = 1; i <= steps; i++) {
        const k = i / steps;
        await call('test.mouse', { type: 'drag', x: from[0] + (to[0] - from[0]) * k, y: from[1] + (to[1] - from[1]) * k });
        await frame();
      }
      await call('test.mouse', { type: 'up', x: to[0], y: to[1] });
      await t.settle();
    },
    async key(key, o = {}) {
      await press({ key, ...mods(o) });
      await t.settle();
    },
    async chord(shortcut) {
      const held = { cmd: 'meta', command: 'meta', meta: 'meta', '⌘': 'meta', ctrl: 'ctrl', control: 'ctrl', '⌃': 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', '⌥': 'alt', shift: 'shift', '⇧': 'shift' };
      const parts = shortcut.endsWith('++') ? [...shortcut.slice(0, -2).split('+'), '+'] : shortcut.split('+');
      // A letter is written as on its keycap: 'Cmd+B' is Command and b, with no Shift.
      const last = parts.pop();
      const key = /^[A-Z]$/.test(last) ? last.toLowerCase() : last;
      const o = {};
      for (const part of parts) {
        const name = held[part.trim().toLowerCase()];
        if (!name) throw new Error(`t.chord: ${part} is not a key that is held down (in ${shortcut})`);
        o[name] = true;
      }
      await t.key(key, o);
    },
    async menu(...path) {
      return (await call('test.menu', { path })).items;
    },
    async item(...path) {
      const title = path.pop();
      return (await t.menu(...path)).find((item) => item.title === title) ?? null;
    },
    async pick(...path) {
      const { picked } = await call('test.pick', { path });
      await t.settle();
      return picked;
    },
    async type(text) {
      for (const ch of text) await press({ key: ch === '\n' ? 'Enter' : ch });
      await t.settle();
    },
    /** Text that the key map cannot type (curly quotes, emoji). Goes through the editing pipeline. */
    async insert(text) {
      document.execCommand('insertText', false, text);
      await t.settle();
    },
    async writeFile(name, base64) {
      await call('test.writeFile', { name, base64 });
    },
    center(target) {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    },
    rangeOfText(needle, { root = document.getElementById('editor'), nth = 0 } = {}) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let text = '';
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        nodes.push({ node, start: text.length });
        text += node.data;
      }
      let at = -1;
      for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
      if (at < 0) return null;
      const locate = (offset) => {
        for (let i = nodes.length - 1; i >= 0; i--) {
          if (offset >= nodes[i].start) return [nodes[i].node, offset - nodes[i].start];
        }
        return [nodes[0].node, 0];
      };
      const range = document.createRange();
      range.setStart(...locate(at));
      const [endNode, endOffset] = locate(at + needle.length - 1);
      range.setEnd(endNode, endOffset + 1);
      return range;
    },
    pointOfText(needle, options) {
      const range = t.rangeOfText(needle, options);
      if (!range) return null;
      const r = range.getClientRects()[0];
      return [r.left + r.width / 2, r.top + r.height / 2];
    },
    selectText(needle, options) {
      const range = t.rangeOfText(needle, options);
      if (!range) return false;
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    },
  };

  window.__t = t;
  window.__tFinish = (error) =>
    call('test.done', {
      ok: failures.length === 0 && !error,
      failures: error ? [...failures, String((error && error.stack) || error)] : failures,
      logs,
    });
})();
