'use client';
import { useEffect, useState } from 'react';
import { readDeviceCapabilities, resolveDeviceCapabilities } from '@/lib/device-capabilities';
export function useDeviceCapabilities() {
  const [capabilities, setCapabilities] = useState(() => resolveDeviceCapabilities({ desktop: false, touch: false, compact: false, filePicker: false }));
  useEffect(() => {
    const update = () => setCapabilities(readDeviceCapabilities());
    const touch = window.matchMedia('(pointer: coarse)');
    const compact = window.matchMedia('(max-width: 767px)');
    update();
    window.addEventListener('libretv:display-change', update);
    touch.addEventListener('change', update);
    compact.addEventListener('change', update);
    return () => { window.removeEventListener('libretv:display-change', update); touch.removeEventListener('change', update); compact.removeEventListener('change', update); };
  }, []);
  return capabilities;
}
