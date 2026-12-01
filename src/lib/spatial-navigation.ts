export type FocusDirection = 'left' | 'right' | 'up' | 'down';
export interface FocusRect {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface FocusCandidate {
  key: string;
  rect: FocusRect;
}
/** 同行/同列优先，再按方向距离与横向偏移选最近控件。 */
export function nextSpatialFocus(
  current: FocusRect,
  candidates: FocusCandidate[],
  direction: FocusDirection
): string | undefined {
  const horizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'left' || direction === 'up' ? -1 : 1;
  const centerX = current.left + current.width / 2;
  const centerY = current.top + current.height / 2;
  let best: string | undefined;
  let bestScore = Infinity;
  for (const { key, rect } of candidates) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const dx = rect.left + rect.width / 2 - centerX;
    const dy = rect.top + rect.height / 2 - centerY;
    const forward = (horizontal ? dx : dy) * sign;
    if (forward < 1) continue;
    const overlap = horizontal
      ? rect.top < current.top + current.height &&
        rect.top + rect.height > current.top
      : rect.left < current.left + current.width &&
        rect.left + rect.width > current.left;
    const cross = Math.abs(horizontal ? dy : dx);
    const score = forward + cross * 2.5 + (overlap ? 0 : 10000);
    if (score < bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}
