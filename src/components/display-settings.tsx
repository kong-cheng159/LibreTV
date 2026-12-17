'use client';
import { useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import { markOverlayNavigation } from '@/lib/navigation-back';
import { Select, Switch } from 'antd';
export function DisplaySettings() {
  const mode = useAppStore((state) => state.displayMode);
  const low = useAppStore((state) => state.lowPerformance);
  const router = useRouter();
  return (
    <section className="card p-4 space-y-3">
      <h2 className="text-sm font-medium text-content">设备与显示</h2>
      <label className="flex items-center justify-between gap-3 text-sm text-muted">
        界面模式
        <Select
          value={mode}
          className="min-w-52"
          options={[
            { value: 'auto', label: '自动适配电脑 / 手机' },
            { value: 'tv', label: '电视遥控模式' },
          ]}
          onChange={(event) => {
            const next = event as 'auto' | 'tv';
            useAppStore.getState().updateSettings({ displayMode: next });
            if (next === 'tv') {
              markOverlayNavigation();
              router.push('/tv');
            }
          }}
        />
      </label>
      <p className="text-xs text-faint">
        电视模式使用方向键移动、确认键选择、返回键关闭弹层或返回页面。
      </p>
      <label className="flex items-center gap-2 text-sm text-muted">
        <Switch checked={low} size="small" onChange={(checked) =>
          useAppStore.getState().updateSettings({ lowPerformance: checked })
        } />
        低性能模式：减少动画、模糊与阴影
      </label>
    </section>
  );
}
