import { describe, expect, it } from 'vitest';
import { resolveDeviceCapabilities } from './device-capabilities';
const web = { desktop: false, touch: false, compact: false, filePicker: false };
describe('device capability detection', () => {
  it('keeps unsupported services disabled', () => {
    expect(resolveDeviceCapabilities(web)).toMatchObject({ platform: 'web', filesystem: false, secureStorage: false, cast: false, backgroundPlayback: false });
  });
  it('recognizes Windows file access without requiring touch', () => {
    expect(resolveDeviceCapabilities({ ...web, desktop: true })).toMatchObject({ platform: 'windows', filesystem: true });
  });
  it('requires both touch and compact viewport for mobile layout', () => {
    expect(resolveDeviceCapabilities({ ...web, compact: true }).platform).toBe('web');
    expect(resolveDeviceCapabilities({ ...web, compact: true, touch: true }).platform).toBe('mobile');
  });
  it('requires explicit TV mode and does not infer casting from filesystem access', () => {
    expect(resolveDeviceCapabilities({ ...web, tvMode: true, filePicker: true })).toMatchObject({ platform: 'tv', dpad: true, filesystem: true, cast: false });
  });
});
