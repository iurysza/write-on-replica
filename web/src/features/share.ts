import { plainText } from '../doc/format.ts';
import { isNear, fleeTo } from '../fx/flee.ts';
import { byId } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { Explosions } from '../fx/explosion.ts';
import type { Point } from '../fx/flee.ts';
import type { SoundFX } from '../fx/sound.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { DocState } from '../types/doc.ts';
import type { Tooltips } from './tooltips.ts';

const COMPOSE = 'https://x.com/intent/post';

// What a link to the compose window is trusted with. X's servers refuse a request much past
// 14,000 bytes, and the browser's own headers and cookies count toward that.
const MOST = { characters: 4000, link: 8000 };
const TOO_LONG = 'Too long to fill in: it is on the clipboard, ready to paste.';

const ESCAPES = 6; // the approach after these is its last
const MARGIN = 18; // how near the edge of the window its middle may land
const HOP: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.35, 1.2, 0.2, 1.02)' }; // fitted to the clip

export interface SharingOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  native: Native;
  tooltips: Tooltips;
  sound: Pick<SoundFX, 'boom'>;
  explosions: Pick<Explosions, 'burst'>;
  trimmed?: () => DocState | null;
}

export function initSharing({ editor, ui, commands, native, tooltips, sound, explosions, trimmed = () => null }: SharingOptions): void {
  const x = byId('post-x', HTMLElement);
  const piece = (): string => plainText(trimmed() ?? editor.getState(), { withoutGhost: true, headingMarker: false });

  async function post(): Promise<void> {
    const text = piece();
    const filled = `${COMPOSE}?text=${encodeURIComponent(text)}`;

    if (Array.from(text).length <= MOST.characters && filled.length <= MOST.link) {
      await native.call('browser.open', { url: filled });

      return;
    }

    await native.call('clipboard.write', { text });
    await native.call('browser.open', { url: COMPOSE });
    tooltips.say(x, TOO_LONG);
  }

  commands.register(
    'post',
    async () => {
      try {
        await post();
      } catch (reason) {
        // native.call rejects with an Error; anything else is said as it is.
        const message = reason instanceof Error ? reason.message : String(reason);
        tooltips.say(x, `Not posted: ${message}.`);
      }
    },
    { enabled: () => piece() !== '' },
  );
  x.addEventListener('click', () => commands.run('post'));

  const button = byId('linkedin', HTMLElement);
  let escapes = 0;
  let hop: Animation | null = null;

  function flee(from: Point, pointer: Point): void {
    const to = fleeTo(from, pointer, { left: MARGIN, top: MARGIN, right: innerWidth - MARGIN, bottom: innerHeight - MARGIN });
    hop?.cancel();
    button.style.setProperty('--x', `${to.x}px`);
    button.style.setProperty('--up', `${innerHeight - to.y}px`);

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    hop = button.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'translate(0px, 0px)' }], HOP);
  }

  function blowUp(at: DOMRect): void {
    button.hidden = true;
    explosions.burst([{ left: at.left, top: at.top, right: at.right, bottom: at.bottom }]);
    sound.boom();
  }

  document.addEventListener('mousemove', (event) => {
    if (button.hidden || ui.get('read')) return;
    const at = button.getBoundingClientRect();
    const middle = { x: at.left + at.width / 2, y: at.top + at.height / 2 };
    const pointer = { x: event.clientX, y: event.clientY };

    if (!isNear(middle, pointer)) return;

    if (escapes === ESCAPES) {
      blowUp(at);

      return;
    }

    escapes += 1;
    flee(middle, pointer);
  });
}
