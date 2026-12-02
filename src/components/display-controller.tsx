'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import {
  nextSpatialFocus,
  type FocusDirection,
} from '@/lib/spatial-navigation';
import {
  closeTopOverlay,
  consumeOverlayPop,
  markOverlayNavigation,
} from '@/lib/navigation-back';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
interface ScrollPosition {
  path: string;
  top: number;
  left: number;
}
const remembered = new Map<
  string,
  { key: string; index: number; scroll: number; containers: ScrollPosition[] }
>();
function elementPath(node: Element): string {
  const parts: string[] = [];
  let current: Element | null = node;
  while (current && current !== document.body) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    parts.unshift(
      `${current.tagName.toLowerCase()}:nth-child(${[...parent.children].indexOf(current) + 1})`
    );
    current = parent;
  }
  return 'body>' + parts.join('>');
}
function scrollPositions(node: HTMLElement): ScrollPosition[] {
  const positions: ScrollPosition[] = [];
  let parent = node.parentElement;
  while (parent && parent !== document.body) {
    if (
      parent.scrollHeight > parent.clientHeight ||
      parent.scrollWidth > parent.clientWidth
    )
      positions.push({
        path: elementPath(parent),
        top: parent.scrollTop,
        left: parent.scrollLeft,
      });
    parent = parent.parentElement;
  }
  return positions;
}
const visible = (node: HTMLElement) =>
  !node.matches(':disabled') &&
  node.getClientRects().length > 0 &&
  !node.closest('[inert],[aria-hidden="true"]') &&
  getComputedStyle(node).visibility !== 'hidden';
function scope(): HTMLElement {
  const overlays = [
    ...document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
  ].filter(visible);
  return (
    overlays
      .reverse()
      .find(
        (node) =>
          !document.fullscreenElement ||
          document.fullscreenElement.contains(node)
      ) ??
    (document.fullscreenElement as HTMLElement) ??
    document.body
  );
}
function keyFor(node: HTMLElement, index: number) {
  return (
    node.dataset.focusKey ||
    node.id ||
    node.getAttribute('href') ||
    `${node.getAttribute('aria-label') || node.textContent?.trim().slice(0, 100)}:${index}`
  );
}
export function DisplayController() {
  const mode = useAppStore((state) => state.displayMode);
  const lowPerformance = useAppStore((state) => state.lowPerformance);
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    document.documentElement.dataset.layout = mode === 'tv' ? 'tv' : 'auto';
    document.documentElement.dataset.lowPerformance = String(lowPerformance);
    window.dispatchEvent(new Event('libretv:display-change'));
  }, [mode, lowPerformance]);
  useEffect(() => {
    const pop = (event: PopStateEvent) => {
      if (consumeOverlayPop(event.state)) event.stopImmediatePropagation();
    };
    const navigating = (event: MouseEvent) => {
      const link = (event.target as HTMLElement)?.closest<HTMLAnchorElement>(
        'a[href]'
      );
      if (
        link &&
        link.target !== '_blank' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        new URL(link.href).origin === location.origin &&
        link.href !== location.href
      )
        markOverlayNavigation();
    };
    window.addEventListener('popstate', pop, true);
    window.addEventListener('click', navigating, true);
    return () => {
      window.removeEventListener('popstate', pop, true);
      window.removeEventListener('click', navigating, true);
    };
  }, []);
  useEffect(() => {
    if (mode !== 'tv') return;
    const saved = remembered.get(pathname);
    let restoring = Boolean(saved);
    const restoreScroll = () => {
      saved?.containers.forEach((position) => {
        const node = document.querySelector<HTMLElement>(position.path);
        if (node) {
          node.scrollTop = position.top;
          node.scrollLeft = position.left;
        }
      });
    };
    const restoreSaved = () => {
      const candidates = [
        ...scope().querySelectorAll<HTMLElement>(FOCUSABLE),
      ].filter(visible);
      if (saved) restoreScroll();
      const exact = saved
        ? candidates.find((node, index) => keyFor(node, index) === saved.key)
        : undefined;
      if (saved && !exact && restoring) return;
      const target =
        exact ||
        (saved
          ? candidates[Math.min(saved.index, candidates.length - 1)]
          : document.querySelector<HTMLElement>('[data-tv-autofocus]') ||
            candidates.find((node) => node.closest('main')) ||
            candidates[0]);
      restoring = false;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: 'instant',
      });
    };
    let frame = requestAnimationFrame(restoreSaved);
    const restoreTimeout = setTimeout(() => {
      if (restoring) {
        restoring = false;
        restoreSaved();
      }
    }, 2000);
    const focus = () => {
      if (restoring || scope().getAttribute('aria-modal') === 'true') return;
      const current = document.activeElement as HTMLElement | null;
      if (!current || current === document.body) return;
      const candidates = [
        ...scope().querySelectorAll<HTMLElement>(FOCUSABLE),
      ].filter(visible);
      const index = candidates.indexOf(current);
      if (index >= 0)
        remembered.set(pathname, {
          key: keyFor(current, index),
          index,
          scroll:
            document.querySelector<HTMLElement>('[data-app-scroll]')
              ?.scrollTop ?? 0,
          containers: scrollPositions(current),
        });
    };
    const decoratePlayer = () => {
      const labels: Record<string, string> = {
        playAndPause: '播放或暂停',
        volume: '音量',
        setting: '设置',
        pip: '画中画',
        fullscreen: '全屏',
        playbackRate: '倍速',
        screenshot: '截图',
        'prev-episode': '上一集',
        'next-episode': '下一集',
      };
      for (const node of document.querySelectorAll<HTMLElement>(
        '.art-control'
      )) {
        if (node.classList.contains('art-control-progress')) continue;
        if (!node.hasAttribute('tabindex')) node.tabIndex = 0;
        if (!node.hasAttribute('role')) node.setAttribute('role', 'button');
        const name =
          [...node.classList]
            .find((item) => item.startsWith('art-control-'))
            ?.slice(12) || 'control';
        node.dataset.focusKey = `player:${name}`;
        if (!node.hasAttribute('aria-label'))
          node.setAttribute(
            'aria-label',
            labels[name] ||
              node.getAttribute('data-art-tooltip') ||
              '播放器控件'
          );
      }
    };
    decoratePlayer();
    const restore = () => {
      decoratePlayer();
      if (restoring) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(restoreSaved);
        return;
      }
      if (
        document.activeElement === document.body ||
        !scope().contains(document.activeElement)
      ) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const nodes = [
            ...scope().querySelectorAll<HTMLElement>(FOCUSABLE),
          ].filter(visible);
          const memory = remembered.get(pathname);
          const target = memory
            ? nodes.find((node, index) => keyFor(node, index) === memory.key) ||
              nodes[Math.min(memory.index, nodes.length - 1)]
            : nodes[0];
          target?.focus({ preventScroll: true });
        });
      }
    };
    const observer = new MutationObserver(restore);
    observer.observe(document.body, { childList: true, subtree: true });
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if (event.key.startsWith('Arrow') || event.key === 'Enter')
        restoring = false;
      const active = document.activeElement as HTMLElement | null;
      const editable = active?.matches(
        'input,textarea,[contenteditable="true"]'
      );
      if (active?.tagName === 'SELECT' && event.key === 'Enter') {
        active.dataset.tvEditing = active.dataset.tvEditing === '1' ? '' : '1';
        return;
      }
      if (
        active?.tagName === 'SELECT' &&
        active.dataset.tvEditing === '1' &&
        ['Escape', 'BrowserBack', 'GoBack'].includes(event.key)
      ) {
        active.dataset.tvEditing = '';
        active.blur();
        active.focus();
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (event.key === 'Enter' && event.repeat) {
        event.preventDefault();
        return;
      }
      if (
        ['Escape', 'Backspace', 'BrowserBack', 'GoBack'].includes(event.key) ||
        event.keyCode === 461 ||
        event.keyCode === 10009
      ) {
        if (editable && event.key === 'Backspace') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) return;
        if (closeTopOverlay()) return;
        if (document.fullscreenElement) {
          void document.exitFullscreen();
          return;
        }
        if (pathname === '/tv') return;
        if (history.length > 1) router.back();
        else router.replace('/tv');
        return;
      }
      const directions: Record<string, FocusDirection> = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down',
      };
      const direction = directions[event.key];
      if (direction) {
        if (
          (active?.tagName === 'SELECT' && active.dataset.tvEditing === '1') ||
          (editable && (direction === 'left' || direction === 'right')) ||
          active?.matches('input[type="range"]')
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const nodes = [
          ...scope().querySelectorAll<HTMLElement>(FOCUSABLE),
        ].filter(visible);
        const current = active && nodes.includes(active) ? active : nodes[0];
        if (!current) return;
        if (current !== active) {
          current.focus();
          return;
        }
        const next = nextSpatialFocus(
          current.getBoundingClientRect(),
          nodes
            .filter((node) => node !== current)
            .map((node, index) => ({
              key: String(index),
              rect: node.getBoundingClientRect(),
            })),
          direction
        );
        if (next !== undefined) {
          const target = nodes.filter((node) => node !== current)[Number(next)];
          target?.focus({ preventScroll: true });
          target?.scrollIntoView({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'instant',
          });
        }
      }
      if (
        event.key === 'Enter' &&
        active?.getAttribute('role') === 'button' &&
        active.tagName !== 'BUTTON'
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        active.click();
      }
      if ((event.key === 'ContextMenu' || event.key === 'Menu') && !editable) {
        event.preventDefault();
        router.push('/settings/playback');
      }
    };
    window.addEventListener('focusin', focus);
    window.addEventListener('keydown', keydown, true);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(restoreTimeout);
      observer.disconnect();
      window.removeEventListener('focusin', focus);
      window.removeEventListener('keydown', keydown, true);
    };
  }, [mode, pathname, router]);
  return null;
}
