import { notFound } from 'next/navigation';
import { ManagementWorkspace } from '@/components/management-workspace';
import { SystemPanel } from '@/components/settings/system-panels';
import { settingSections } from '@/lib/navigation';
export default async function SettingSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const tab = settingSections.find((item) => item.id === section);
  if (!tab) notFound();
  return (
    <ManagementWorkspace
      title="系统设置"
      description="调整播放、显示、网络与存储偏好，管理隐私和备份。"
      links={settingSections}
      active={tab.href}
      relatedLink={{ href: '/sources/vod', label: '管理数据源' }}
    >
      <SystemPanel section={tab.id} />
    </ManagementWorkspace>
  );
}
