// launch: --size 720x480
// The text at its smallest and its largest in the narrowest window (design spec 4.4): the
// marks of a sentence and of a paragraph keep their places, and the gutter still holds a
// paragraph's bar and dots.
const { editor, ui, textSize, decor, commands } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;
const root = document.getElementById('editor');
t.equal([innerWidth, innerHeight], [720, 480], 'the window is at its smallest');

editor.setState({
  html: '<p data-h="1"><span data-vid="s1">A heading</span></p><p>One <span data-vid="w1">plain</span> word here, and then a good many more of them so that the paragraph runs on to a second line and a third at any size there is.</p><p data-vid="p1">Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.</p>',
  groups: {
    s1: { scope: 'sentence', active: 0, variants: ['A heading', 'A title'] },
    w1: { scope: 'word', active: 0, variants: [{ text: 'plain' }, { text: 'simple' }] },
    p1: { scope: 'paragraph', active: 0, variants: ['Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.', 'Another.'] },
  },
  overflow: '',
});
await t.settle();

// Where the marks of a sentence and of a paragraph are, at a size: a sentence's line and dots
// follow the text down, a paragraph's bar and dots stand in the gutter left of the text,
// which is no wider for larger text, and nothing is cut off by the window's edge.
const baseline = (el, last = false) => {
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  if (last) el.append(probe);
  else el.insertBefore(probe, el.firstChild);
  const y = probe.getBoundingClientRect().top;
  probe.remove();
  return y;
};
const marksAt = async (size) => {
  textSize.set(size);
  await t.settle();
  decor.draw();
  const scale = size / 20;
  const origin = document.getElementById('decor').getBoundingClientRect();
  const lineOf = (vid) => {
    const b = document.querySelector(`#decor .mark[data-vid="${vid}"] path.line`).getBBox();
    return { left: origin.left + b.x, right: origin.left + b.x + b.width, top: origin.top + b.y, bottom: origin.top + b.y + b.height };
  };
  const dotsOf = (vid) => [...document.querySelectorAll(`#decor .mark[data-vid="${vid}"] circle.dot`)].map((dot) => ({ x: origin.left + dot.cx.baseVal.value, y: origin.top + dot.cy.baseVal.value }));
  const at = `at ${size}px in a window ${innerWidth}px wide`;
  {
    const el = root.querySelector('[data-vid="s1"]');
    const box = el.getBoundingClientRect();
    const line = lineOf('s1');
    const dots = dotsOf('s1');
    t.near((line.top + line.bottom) / 2, baseline(el) + 9.8 * scale, 0.75, `a sentence's line is as far under its text as the text is large, ${at}`);
    t.near(line.left, box.left, 1, `and starts with the text, ${at}`);
    t.equal(dots.length, 2, `a sentence has its dots, ${at}`);
    t.near(dots[0].y, baseline(el) + 9.05 * scale, 0.75, `beside the line, ${at}`);
    t.assert(dots.at(-1).x <= box.right && dots[0].x > line.right, `after the line and before the end of the text, ${at}: ${dots[0].x} to ${dots.at(-1).x}, text to ${box.right}`);
  }
  {
    const el = root.querySelector('[data-vid="p1"]');
    const box = el.getBoundingClientRect();
    const bar = lineOf('p1');
    const dots = dotsOf('p1');
    const middle = (bar.left + bar.right) / 2;
    t.assert(baseline(el, true) - baseline(el) > 1, `the paragraph runs over several lines, ${at}`);
    t.near(middle, box.left - 19.1, 0.5, `a paragraph's bar is 19px left of the text, ${at}`);
    t.near(bar.top, baseline(el) - 18.2 * scale, 1, `from above the first line, ${at}`);
    t.near(bar.bottom, baseline(el, true) + 3.85 * scale, 1, `to under the last, ${at}`);
    t.equal(dots.length, 2, `a paragraph has its dots, ${at}`);
    t.near(dots[0].x, middle - 5.65, 0.75, `6px left of the bar, ${at}`);
    t.near((dots[0].y + dots[1].y) / 2, (bar.top + bar.bottom) / 2 + 0.6 * scale, 1, `round its middle, ${at}`);
  }
  const boxes = [...document.querySelectorAll('#decor .mark *')].map((mark) => mark.getBoundingClientRect()).filter((box) => box.width || box.height);
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.right));
  t.assert(boxes.length >= 9 && left >= 4 && right <= innerWidth - 4, `no mark is cut off by the window's edge, ${at}: they run from ${left.toFixed(1)} to ${right.toFixed(1)}`);
};

// The card that lists the shortcuts, at a size: it is no larger for larger text, stays inside
// the window, and what the window is too low to show of it can be scrolled to.
const cardAt = async (size) => {
  const at = `at ${size}px in a window ${innerWidth}px wide`;
  const card = document.getElementById('card');
  commands.run('shortcuts');
  await t.until(() => card.getAnimations({ subtree: false }).length === 0, 1000, `the card to finish opening, ${at}`);
  await t.settle();
  const box = card.getBoundingClientRect();
  const rows = [...card.querySelectorAll('.shortcut')];
  t.equal(rows.slice(-3).map((row) => row.querySelector('.keys').textContent), ['Cmd+=', 'Cmd+-', 'Cmd+0'], `the card ends with the keys for the size of the text, ${at}`);
  t.equal([box.width, getComputedStyle(rows[0]).fontSize], [500, '13px'], `the card and its type are the size they always are, ${at}`);
  t.assert(box.left >= 40 && box.right <= innerWidth - 40 && box.top >= 40 && box.bottom <= innerHeight - 40, `the card is inside the window, ${at}: ${box.left},${box.top} to ${box.right},${box.bottom}`);
  const inner = box.right - parseFloat(getComputedStyle(card).paddingRight);
  t.assert(
    rows.every((row) => row.querySelector('.keys').getBoundingClientRect().right <= inner + 0.5 && row.querySelector('.label').getBoundingClientRect().right < row.querySelector('.keys').getBoundingClientRect().left),
    `every row fits inside it, the key clear of what it does, ${at}`,
  );
  t.equal(card.scrollWidth <= card.clientWidth, true, `nothing runs out of it sideways, ${at}`);
  card.scrollTop = card.scrollHeight;
  await t.settle();
  const last = card.lastElementChild.getBoundingClientRect();
  t.assert(rows.at(-1).getBoundingClientRect().top >= box.top && last.bottom <= box.bottom, `and its end can be scrolled to, ${at}`);
  if (size === 40) await t.snap('shortcuts-narrow');
  commands.run('shortcuts');
  await t.until(() => card.getAnimations({ subtree: false }).length === 0, 1000, `the card to finish opening, ${at}`);
  await t.settle();
};

await marksAt(12);
await cardAt(12);
await marksAt(40);
await cardAt(40);
t.assert(document.documentElement.scrollWidth <= innerWidth, 'nothing reaches past the window');
await t.snap('largest-narrow');
await marksAt(20);
await cardAt(20);
