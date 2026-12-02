import { notFound } from 'next/navigation';
import { ManagementWorkspace } from '@/components/management-workspace';
import { VodSourcesPanel } from '@/components/settings/vod-sources-panel';
import { SourceSubscriptions } from '@/components/settings/source-subscriptions';
import { LiveSourceManager } from '@/components/live-source-manager';
import { sourceSections } from '@/lib/navigation';
export default async function SourceSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const tab = sourceSections.find((item) => item.id === section);
  if (!tab) notFound();
  return (
    <ManagementWorkspace
      title="源管理"
      description="管理点播与直播接口、订阅列表，检查连接并导入新的数据源。"
      links={sourceSections}
      active={tab.href}
      relatedLink={{ href: '/settings', label: '系统设置' }}
    >
      {section === 'vod' ? (
        <VodSourcesPanel />
      ) : section === 'live' ? (
        <LiveSourceManager />
      ) : (
        <SourceSubscriptions />
      )}
    </ManagementWorkspace>
  );
}
