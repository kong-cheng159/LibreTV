'use client';
import Link from 'next/link';
import { Drawer } from './drawer';
/** 兼容播放页旧设置入口，具体功能使用独立工作区。 */
export function SourceManagerDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Drawer open={open} onClose={onClose} title="设置与管理" mobileFull>
      <nav className="space-y-3" aria-label="设置入口">
        <Link href="/sources" className="card block p-5" onClick={onClose}>
          <strong>源管理</strong>
          <p className="text-sm text-muted mt-2">点播源、直播源、订阅与导入</p>
        </Link>
        <Link href="/settings/playback" className="card block p-5" onClick={onClose}>
          <strong>系统设置</strong>
          <p className="text-sm text-muted mt-2">
            播放、显示、网络、存储与隐私
          </p>
        </Link>
      </nav>
    </Drawer>
  );
}
