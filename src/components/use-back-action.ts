'use client';
import { useEffect, useRef } from 'react';
import { registerBackAction } from '@/lib/navigation-back';
export function useBackAction(active: boolean, close: () => void) {
  const callback = useRef(close);
  callback.current = close;
  useEffect(
    () => (active ? registerBackAction(() => callback.current()) : undefined),
    [active]
  );
}
