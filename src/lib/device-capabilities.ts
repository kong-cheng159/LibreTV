export interface DeviceCapabilities {
  platform: 'web' | 'windows' | 'mobile' | 'tv';
  touch: boolean;
  dpad: boolean;
  filesystem: boolean;
  secureStorage: boolean;
  backgroundPlayback: boolean;
  cast: boolean;
}
interface CapabilityEnvironment {
  desktop: boolean;
  touch: boolean;
  compact: boolean;
  filePicker: boolean;
  tvMode?: boolean;
}
/** 只报告已有能力；不从 User-Agent 推断设备权限。 */
export function resolveDeviceCapabilities(env: CapabilityEnvironment): DeviceCapabilities {
  return {
    platform: env.tvMode ? 'tv' : env.desktop ? 'windows' : env.touch && env.compact ? 'mobile' : 'web',
    touch: env.touch, dpad: env.tvMode === true,
    filesystem: env.desktop || env.filePicker,
    secureStorage: env.desktop, backgroundPlayback: false, cast: false,
  };
}
export function readDeviceCapabilities(): DeviceCapabilities {
  if (typeof window === 'undefined') return resolveDeviceCapabilities({ desktop: false, touch: false, compact: false, filePicker: false });
  return resolveDeviceCapabilities({
    desktop: '__TAURI_INTERNALS__' in window,
    tvMode: document.documentElement.dataset.layout === 'tv',
    touch: window.matchMedia?.('(pointer: coarse)').matches ?? false,
    compact: window.matchMedia?.('(max-width: 767px)').matches ?? false,
    filePicker: 'showSaveFilePicker' in window || 'showDirectoryPicker' in window,
  });
}
