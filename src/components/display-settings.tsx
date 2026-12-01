'use client';
import { useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import { markOverlayNavigation } from '@/lib/navigation-back';
export function DisplaySettings() {
  const mode = useAppStore((state) => state.displayMode);
  const low = useAppStore((state) => state.lowPerformance);
  const router = useRouter();
  return (
    <section className="card p-4 space-y-3">
      <h2 className="text-sm font-medium text-content">设备与显示</h2>
      <label className="flex items-center justify-between gap-3 text-sm text-muted">
        界面模式
        <select
          className="input"
          value={mode}
          onChange={(event) => {
            const next = event.target.value as 'auto' | 'tv';
            useAppStore.getState().updateSettings({ displayMode: next });
            if (next === 'tv') {
              markOverlayNavigation();
              router.push('/tv');
            }
          }}
        >
          <option value="auto">自动适配电脑 / 手机</option>
          <option value="tv">电视遥控模式</option>
        </select>
      </label>
      <p className="text-xs text-faint">
        电视模式使用方向键移动、确认键选择、返回键关闭弹层或返回页面。
      </p>
      <label className="flex items-center gap-2 text-sm text-muted">
        <input
          type="checkbox"
          checked={low}
          onChange={(event) =>
            useAppStore
              .getState()
              .updateSettings({ lowPerformance: event.target.checked })
          }
        />
        低性能模式：减少动画、模糊与阴影
      </label>
    </section>
  );
}
