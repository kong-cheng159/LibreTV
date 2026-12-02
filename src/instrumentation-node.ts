/** 重启后恢复已开启的家庭服务；只由 Node 运行时入口加载。 */
export async function registerNode() {
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  try {
    const { existsSync } = await import('node:fs');
    const path = await import('node:path');
    const filename = process.env.FAMILY_DB_PATH || path.join(process.cwd(), '.family', 'family.sqlite');
    if (!existsSync(filename)) return;
    const { getFamilyStore } = await import('@/lib/family/store');
    if (!getFamilyStore().enabled) return;
    const { getFamilyGateway } = await import('@/lib/family/gateway');
    await getFamilyGateway().start(`http://127.0.0.1:${process.env.PORT || 8080}`);
  } catch (error) { console.error('[Family] 家庭服务未能自动恢复：', error instanceof Error ? error.message : '启动失败'); }
}
