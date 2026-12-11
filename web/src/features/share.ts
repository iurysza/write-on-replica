import { plainText } from '../doc/format.ts';
import { isNear, fleeTo } from '../fx/flee.ts';
import { byId } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Overlays } from '../doc/overlays.ts';
import type { Editor } from '../editor/editor.ts';
import type { Explosions } from '../fx/explosion.ts';
import type { Point } from '../fx/flee.ts';
import type { SoundFX } from '../fx/sound.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { DocState } from '../types/doc.ts';
import type { Keys } from '../types/features.ts';
import type { Tooltips } from './tooltips.ts';

export type SharePlatformId = 'twitter' | 'threads' | 'linkedin';

export interface SharePlatform {
  readonly id: SharePlatformId;
  readonly command: string;
  readonly label: string;
  readonly compose: string;
  readonly separator: '?' | '&';
}

export const SHARE_PLATFORMS: readonly SharePlatform[] = [
  { id: 'twitter', command: 'post', label: 'Twitter', compose: 'https://x.com/intent/post', separator: '?' },
  { id: 'threads', command: 'post.threads', label: 'Threads', compose: 'https://www.threads.net/intent/post', separator: '?' },
  { id: 'linkedin', command: 'post.linkedin', label: 'LinkedIn', compose: 'https://www.linkedin.com/feed/?shareActive=true', separator: '&' },
];

// What a link to a compose window is trusted with. Servers refuse a request much past
// 14,000 bytes, and the browser's own headers and cookies count toward that.
export const MOST = { characters: 4000, link: 8000 } as const;
const TOO_LONG = 'Too long to fill in: it is on the clipboard, ready to paste.';

const ESCAPES = 6; // the approach after these is its last
const MARGIN = 18; // how near the edge of the window its middle may land
const HOP: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.35, 1.2, 0.2, 1.02)' }; // fitted to the clip
const SVG_NS = 'http://www.w3.org/2000/svg';

const TWITTER_BIRD_PATH =
  'M23.953 4.57a10 10 0 0 1-2.825.775 4.958 4.958 0 0 0 2.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 0 0-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 0 0-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 0 1-2.228-.616v.06a4.923 4.923 0 0 0 3.946 4.827 4.996 4.996 0 0 1-2.212.085 4.936 4.936 0 0 0 4.604 3.417 9.867 9.867 0 0 1-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 0 0 7.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0 0 24 4.59z';

const THREADS_PATH =
  'M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32l-1.757-1.18c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z';

export interface ShareURLResult {
  url: string;
  fits: boolean;
}

export function buildShareURL(platform: SharePlatform, text: string): ShareURLResult {
  const filled = `${platform.compose}${platform.separator}text=${encodeURIComponent(text)}`;
  const fits = Array.from(text).length <= MOST.characters && filled.length <= MOST.link;

  return { url: fits ? filled : platform.compose, fits };
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);

  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);

  return node;
}

function platformIcon(id: SharePlatformId): SVGSVGElement {
  if (id === 'twitter') {
    const svg = svgEl('svg', { class: 'item-icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    svg.append(svgEl('path', { class: 'solid', d: TWITTER_BIRD_PATH }));

    return svg;
  }

  if (id === 'threads') {
    const svg = svgEl('svg', { class: 'item-icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    svg.append(svgEl('path', { class: 'solid', d: THREADS_PATH }));

    return svg;
  }

  const svg = svgEl('svg', { class: 'item-icon', viewBox: '-10 -10 20 20', 'aria-hidden': 'true' });
  svg.append(
    svgEl('rect', { x: '-7.59', y: '-7.59', width: '15.18', height: '15.18', rx: '2.65' }),
    svgEl('circle', { class: 'solid', cx: '-3.57', cy: '-3.72', r: '.8' }),
    svgEl('path', { d: 'M-3.58 -1.07V3.65M-.24 -1.07V3.65M-.24 1.06A2.13 2.13 0 0 1 4.02 1.06V3.65' }),
  );

  return svg;
}

export interface SharingOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  keys?: Pick<Keys, 'label' | 'on'> | null;
  native: Native;
  tooltips: Tooltips;
  sound: Pick<SoundFX, 'boom'>;
  explosions: Pick<Explosions, 'burst'>;
  overlays?: Overlays | null;
  trimmed?: () => DocState | null;
  savedShareThreads?: boolean;
  savedShareLinkedIn?: boolean;
  savedLinkedInJoke?: boolean;
}

export interface Sharing {
  open(): void;
  close(options?: { focus?: boolean }): void;
  toggle(): void;
  isOpen(): boolean;
  platforms(): SharePlatformId[];
}

export function initSharing({
  editor,
  ui,
  commands,
  keys = null,
  native,
  tooltips,
  sound,
  explosions,
  overlays = null,
  trimmed = () => null,
  savedShareThreads = false,
  savedShareLinkedIn = false,
  savedLinkedInJoke = false,
}: SharingOptions): Sharing {
  const shareButton = byId('share', HTMLElement);
  const popover = byId('sharemenu', HTMLElement);
  const linkedin = byId('linkedin', HTMLElement);

  let shareThreads = Boolean(savedShareThreads);
  let shareLinkedIn = Boolean(savedShareLinkedIn);
  let linkedInJoke = Boolean(savedLinkedInJoke);

  let open = false;
  let current = 0;
  let rowElements: HTMLButtonElement[] = [];

  const piece = (): string => plainText(trimmed() ?? editor.getState(), { withoutGhost: true, headingMarker: false });

  function enabledPlatforms(): SharePlatform[] {
    return SHARE_PLATFORMS.filter((platform) => {
      if (platform.id === 'threads') return shareThreads;

      if (platform.id === 'linkedin') return shareLinkedIn;

      return true;
    });
  }

  async function postTo(platform: SharePlatform): Promise<void> {
    const text = piece();
    const { url, fits } = buildShareURL(platform, text);

    if (fits) {
      await native.call('browser.open', { url });

      return;
    }

    await native.call('clipboard.write', { text });
    await native.call('browser.open', { url });
    tooltips.say(shareButton, TOO_LONG);
  }

  for (const platform of SHARE_PLATFORMS) {
    commands.register(
      platform.command,
      async () => {
        try {
          await postTo(platform);
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : String(reason);
          tooltips.say(shareButton, `Not posted: ${message}.`);
        }
      },
      {
        enabled: () => {
          if (platform.id === 'threads' && !shareThreads) return false;

          if (platform.id === 'linkedin' && !shareLinkedIn) return false;

          return piece() !== '';
        },
      },
    );
  }

  function highlight(index: number): void {
    if (!rowElements.length) {
      current = -1;

      return;
    }

    current = ((index % rowElements.length) + rowElements.length) % rowElements.length;
    rowElements.forEach((row, i) => row.classList.toggle('is-current', i === current));
  }

  function renderPopover(): void {
    const platforms = enabledPlatforms();
    const hasText = piece() !== '';
    rowElements = [];
    popover.replaceChildren();

    for (const [index, platform] of platforms.entries()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'item';
      row.setAttribute('role', 'menuitem');
      row.dataset.platform = platform.id;

      if (!hasText) row.setAttribute('aria-disabled', 'true');
      const main = document.createElement('span');
      main.className = 'item-main';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = platform.label;
      main.append(platformIcon(platform.id), label);
      row.append(main);

      const shortcut = keys?.label(platform.command) ?? '';

      if (shortcut) {
        const keycap = document.createElement('span');
        keycap.className = 'keys';
        keycap.textContent = shortcut;
        row.append(keycap);
      }

      row.addEventListener('pointerenter', () => highlight(index));
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => {
        if (row.getAttribute('aria-disabled') === 'true') return;
        closeMenu({ focus: false });
        commands.run(platform.command);
      });
      popover.append(row);
      rowElements.push(row);
    }

    highlight(Math.min(current, Math.max(0, rowElements.length - 1)));
  }

  function openMenu(): void {
    if (open) return;
    overlays?.opening({ kind: 'shareMenu' });
    current = 0;
    renderPopover();
    open = true;
    document.body.classList.add('is-share-menu');
    popover.classList.add('is-open');
    shareButton.classList.add('is-on');
    shareButton.setAttribute('aria-expanded', 'true');
  }

  function closeMenu({ focus = true }: { focus?: boolean } = {}): void {
    if (!open) return;
    open = false;
    document.body.classList.remove('is-share-menu');
    popover.classList.remove('is-open');
    shareButton.classList.remove('is-on');
    shareButton.setAttribute('aria-expanded', 'false');
    overlays?.closed('shareMenu');

    if (focus && !ui.get('source') && !ui.get('palette')) editor.focus();
  }

  function toggleMenu(): void {
    if (open) closeMenu();
    else openMenu();
  }

  overlays?.register('shareMenu', () => closeMenu({ focus: false }));
  commands.register('share', () => toggleMenu());
  shareButton.addEventListener('click', () => toggleMenu());

  keys?.on(() => {
    if (open) renderPopover();
  });

  ui.on(() => {
    if (open && ui.get('read')) closeMenu({ focus: false });
  });

  document.addEventListener(
    'mousedown',
    (event) => {
      if (!open) return;
      const target = event.target instanceof Node ? event.target : null;

      if (target && (popover.contains(target) || shareButton.contains(target))) return;
      closeMenu({ focus: false });
    },
    true,
  );

  window.addEventListener(
    'keydown',
    (event) => {
      if (!open || event.isComposing) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeMenu();

        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopImmediatePropagation();
        highlight(current + 1);

        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopImmediatePropagation();
        highlight(current - 1);

        return;
      }

      if (event.key === 'Home') {
        event.preventDefault();
        event.stopImmediatePropagation();
        highlight(0);

        return;
      }

      if (event.key === 'End') {
        event.preventDefault();
        event.stopImmediatePropagation();
        highlight(rowElements.length - 1);

        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const row = rowElements[current];

        if (row && row.getAttribute('aria-disabled') !== 'true') row.click();
      }
    },
    true,
  );

  // Runaway LinkedIn joke button (controlled by General ▸ Sharing ▸ Runaway LinkedIn button).
  let escapes = 0;
  let hop: Animation | null = null;

  function applyLinkedInJoke(on: boolean): void {
    linkedInJoke = on;
    hop?.cancel();
    hop = null;

    if (!on) {
      linkedin.hidden = true;

      return;
    }

    escapes = 0;
    linkedin.style.removeProperty('--x');
    linkedin.style.removeProperty('--up');
    linkedin.hidden = false;
  }

  applyLinkedInJoke(linkedInJoke);

  native.on('settings.changed', (changed) => {
    let menuChanged = false;

    if (changed?.shareThreads !== undefined && changed.shareThreads !== shareThreads) {
      shareThreads = changed.shareThreads;
      menuChanged = true;
    }

    if (changed?.shareLinkedIn !== undefined && changed.shareLinkedIn !== shareLinkedIn) {
      shareLinkedIn = changed.shareLinkedIn;
      menuChanged = true;
    }

    if (changed?.linkedInJoke !== undefined && changed.linkedInJoke !== linkedInJoke) {
      applyLinkedInJoke(changed.linkedInJoke);
    }

    if (menuChanged && open) renderPopover();
  });

  function flee(from: Point, pointer: Point): void {
    const to = fleeTo(from, pointer, { left: MARGIN, top: MARGIN, right: innerWidth - MARGIN, bottom: innerHeight - MARGIN });
    hop?.cancel();
    linkedin.style.setProperty('--x', `${to.x}px`);
    linkedin.style.setProperty('--up', `${innerHeight - to.y}px`);

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    hop = linkedin.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'translate(0px, 0px)' }], HOP);
  }

  function blowUp(at: DOMRect): void {
    linkedin.hidden = true;
    explosions.burst([{ left: at.left, top: at.top, right: at.right, bottom: at.bottom }]);
    sound.boom();
  }

  document.addEventListener('mousemove', (event) => {
    if (!linkedInJoke || linkedin.hidden || ui.get('read')) return;
    const at = linkedin.getBoundingClientRect();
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

  return {
    open: openMenu,
    close: closeMenu,
    toggle: toggleMenu,
    isOpen: () => open,
    platforms: () => enabledPlatforms().map((platform) => platform.id),
  };
}
