/** 弹层先于路由处理返回；所有客户端模式共用。 */
interface BackEntry {
  id: string;
  close: () => void;
  active: boolean;
  href?: string;
  navigating?: boolean;
}
const stack: BackEntry[] = [];
let sequence = 0;
let manualPops = 0;
export function registerBackAction(close: () => void): () => void {
  const entry: BackEntry = {
    id: `ltv-${Date.now()}-${++sequence}`,
    close,
    active: true,
    href: typeof location !== 'undefined' ? location.href : undefined,
  };
  stack.push(entry);
  // React StrictMode 的第一次 effect 在微任务前清理，不产生多余历史条目。
  if (typeof window !== 'undefined')
    queueMicrotask(() => {
      if (entry.active && location.href === entry.href)
        history.pushState(
          { ...history.state, ltvOverlay: entry.id },
          '',
          location.href
        );
    });
  return () => {
    entry.active = false;
    const index = stack.indexOf(entry);
    if (index >= 0) stack.splice(index, 1);
    if (
      typeof window !== 'undefined' &&
      history.state?.ltvOverlay === entry.id &&
      location.href === entry.href &&
      !entry.navigating
    ) {
      manualPops++;
      history.back();
    }
  };
}
export function closeTopOverlay(): boolean {
  const entry = stack.at(-1);
  if (!entry) return false;
  entry.close();
  return true;
}
export function markOverlayNavigation(): void {
  for (const entry of stack) entry.navigating = true;
}
export function consumeOverlayPop(
  state?: { ltvOverlay?: string } | null
): boolean {
  if (manualPops > 0) {
    manualPops--;
    return true;
  }
  if (
    state?.ltvOverlay &&
    !stack.some((entry) => entry.id === state.ltvOverlay)
  ) {
    history.back();
    return true;
  }
  return closeTopOverlay();
}
