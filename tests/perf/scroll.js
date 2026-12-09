// What a long piece costs to show and to scroll through.
//
// `render` is from the piece being handed to the editor to WebKit having presented the
// frame that shows it: the page building every paragraph, layout and painting. `wheel` is
// from a turn of the wheel being sent to the frame that shows the page moved, by the app's
// clock, as `frame` is in typing.js. `frames` are the gaps between animation frames while
// the wheel turns, with the count of long ones. `jump` is from the page being put at
// another place far away to the frame that shows it there.
const { editor, ui } = window.writeOn;
const pieces = window.__pieces;
ui.set({ read: false });
await document.fonts.ready;
await t.settle();
await t.wait(300);

const scroller = document.getElementById('scroll');
const round = (value) => Math.round(value * 100) / 100;
/** How long `change` takes to reach the screen, by the page's clock, which ticks once a millisecond. */
async function shown(change) {
  const from = performance.now();
  change();
  await t.call('test.presented');
  return performance.now() - from;
}

for (const words of (window.__benchSizes ?? [20000, 50000])) {
  const made = pieces.make(words);
  // The piece put in place several times over, each time from an empty page.
  const renders = [];
  for (let i = 0; i < 5; i++) {
    editor.setState({ html: '<p><br></p>', groups: {}, overflow: '' });
    await t.settle();
    await t.wait(100);
    renders.push(await shown(() => editor.setState(made.state)));
  }
  await t.settle();
  await t.wait(300);
  const row = {
    words,
    blocks: editor.blocks.length,
    groups: Object.keys(editor.groups).length,
    heightPx: scroller.scrollHeight,
    render: pieces.spread(renders),
  };

  // The wheel, turned a notch at a time from the top with the pointer over the text.
  scroller.scrollTop = 0;
  await t.settle();
  const box = scroller.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  await t.call('test.mouse', { type: 'move', x, y });
  for (let i = 0; i < 10; i++) await t.call('test.timed', { type: 'wheel', x, y, dy: 120 });
  const from = scroller.scrollTop;
  const stamps = [];
  let going = true;
  const tick = (stamp) => { stamps.push(stamp); if (going) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const wheel = [];
  const N = 120;
  for (let i = 0; i < N; i++) {
    await t.wait(10 + Math.floor(Math.random() * 20)); // at no fixed point in WebKit's frame
    const { ms } = await t.call('test.timed', { type: 'wheel', x, y, dy: 120 });
    wheel.push(ms);
  }
  going = false;
  await t.frame();
  await t.wait(200);
  const gaps = stamps.slice(1).map((stamp, i) => stamp - stamps[i]);
  row.wheel = pieces.spread(wheel);
  row.frames = { ...pieces.spread(gaps), over25ms: gaps.filter((gap) => gap > 25).length };
  row.scrolledPx = Math.round(scroller.scrollTop - from);
  t.assert(row.scrolledPx > N * 60, `the wheel moved the page: ${row.scrolledPx}px`);

  // Far jumps: places the page has not drawn yet.
  const far = scroller.scrollHeight - scroller.clientHeight;
  const jumps = [];
  for (let i = 0; i < 20; i++) {
    await t.wait(40 + Math.floor(Math.random() * 30));
    const to = Math.round(far * ((i * 7 + 3) % 20) / 20);
    jumps.push(await shown(() => { scroller.scrollTop = to; }));
  }
  row.jump = pieces.spread(jumps);
  scroller.scrollTop = 0;
  t.log(JSON.stringify(row));
}
