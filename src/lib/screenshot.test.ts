import { describe, expect, it } from 'vitest';
import { screenshotFilename } from './screenshot';
describe('screenshotFilename', () => {
  it('includes episode and playback position', () => {
    expect(screenshotFilename('影片', 'source:123:0', 3661.9)).toBe('影片-第1集-1时1分1秒.png');
  });
  it('sanitizes paths and handles missing metadata', () => {
    expect(screenshotFilename('../a:b?', undefined, NaN)).toBe('.._a_b_-0时0分0秒.png');
    expect(screenshotFilename('', undefined, -1)).toBe('LibreTV-0时0分0秒.png');
  });
});
