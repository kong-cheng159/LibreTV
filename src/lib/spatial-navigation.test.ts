import { describe, expect, it } from 'vitest';
import { nextSpatialFocus } from './spatial-navigation';
const rect = (left: number, top: number, width = 80, height = 60) => ({
  left,
  top,
  width,
  height,
});
describe('TV directional focus', () => {
  it('keeps navigation in the same row ahead of diagonal controls', () => {
    expect(
      nextSpatialFocus(
        rect(0, 0),
        [
          { key: 'diagonal', rect: rect(90, 80) },
          { key: 'row', rect: rect(200, 0) },
          { key: 'behind', rect: rect(-90, 0) },
        ],
        'right'
      )
    ).toBe('row');
  });
  it('moves vertically into aligned content and never wraps or picks invisible boxes', () => {
    const candidates = [
      { key: 'below', rect: rect(100, 100) },
      { key: 'above', rect: rect(100, -100) },
      { key: 'hidden', rect: rect(100, 70, 0, 0) },
    ];
    expect(nextSpatialFocus(rect(100, 0), candidates, 'down')).toBe('below');
    expect(nextSpatialFocus(rect(100, 0), candidates, 'up')).toBe('above');
    expect(nextSpatialFocus(rect(100, 0), [], 'left')).toBeUndefined();
  });
});
