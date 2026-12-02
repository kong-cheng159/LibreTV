'use client';

import { exportConfig, importConfig } from '@/lib/db';
import { PERSIST_KEY } from '@/lib/persist-storage';
import { saveTextFile, UserCancelledError } from '@/lib/save-text-file';
import { useState } from 'react';
import { useAuth } from '../auth';
import { ConfirmDialog } from '../confirm-dialog';
import { SectionTitle } from '../settings-shared';
import { useToast } from '../toast';

/** 配置导入导出（导出受登录门控；导入前先解析预览再确认，避免误覆盖） */
export function ConfigIoPanel() {
  const { toast } = useToast();
  const { verified, openLogin } = useAuth();
  const [pending, setPending] = useState<{
    file: File;
    summary: string;
  } | null>(null);

  const doExport = async () => {
    if (verified === false) {
      openLogin();
      return;
    }
    try {
      const filename = `LibreTV-Settings_${Date.now()}.json`;
      const result = await saveTextFile({
        filename,
        getContents: () => exportConfig(),
        extensions: ['json'],
      });
      if (result.path) {
        toast(`配置已保存到 ${result.path}`, 'success');
      } else {
        toast('配置已导出', 'success');
      }
    } catch (err) {
      if (err instanceof UserCancelledError) return;
      toast(err instanceof Error ? err.message : '导出失败', 'error');
    }
  };

  const pickImport = async (file: File) => {
    try {
      const summary = summarizeConfig(await file.text());
      setPending({ file, summary });
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    }
  };

  const confirmImport = async () => {
    if (!pending) return;
    try {
      await importConfig(await pending.file.text());
      setPending(null);
      toast('配置导入成功，即将刷新页面', 'success');
      setTimeout(() => window.location.reload(), 1500);
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    }
  };

  return (
    <section className="space-y-4">
      <SectionTitle
        title="配置导入导出"
        hint="导出/导入含源与偏好、观看历史、播放进度、搜索历史、直播测活与下载队列元数据"
      />
      <div className="flex gap-2">
        <button className="btn-ghost flex-1 text-xs" onClick={doExport}>
          导出配置
        </button>
        <label className="btn-ghost flex-1 text-xs cursor-pointer">
          导入配置
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pickImport(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {/* 重操作：导入会覆盖全部配置，先确认并展示将导入的内容概要 */}
      <ConfirmDialog
        open={pending !== null}
        danger
        title="导入配置并覆盖当前数据？"
        message={
          pending
            ? `${pending.summary}。导入后将立即刷新页面，当前设备上的配置与观看历史会被覆盖。`
            : undefined
        }
        confirmLabel="导入并覆盖"
        onCancel={() => setPending(null)}
        onConfirm={confirmImport}
      />
    </section>
  );
}

/** 解析配置文件概要（宽松，仅用于导入前预览） */
function summarizeConfig(text: string): string {
  let cfg: { name?: string; data?: Record<string, unknown> };
  try {
    cfg = JSON.parse(text) as { name?: string; data?: Record<string, unknown> };
  } catch {
    throw new Error('文件不是合法的 JSON');
  }
  if (cfg.name !== 'LibreTV-Settings')
    throw new Error('不是 LibreTV 的配置文件');

  const parts: string[] = [];
  const settingsRaw = cfg.data?.[PERSIST_KEY];
  if (typeof settingsRaw === 'string') {
    try {
      const state =
        (JSON.parse(settingsRaw) as { state?: Record<string, unknown> })
          .state ?? {};
      const vod = Array.isArray(state.customAPIs) ? state.customAPIs.length : 0;
      const live = Array.isArray(state.liveSubscriptions)
        ? state.liveSubscriptions.length
        : 0;
      const subs = Array.isArray(state.subscriptions)
        ? state.subscriptions.length
        : 0;
      parts.push(`${vod} 个点播源`, `${live} 个直播源`, `${subs} 个订阅`);
    } catch {
      /* 设置片段损坏时忽略该部分统计 */
    }
  }
  const countArrayField = (key: string, label: string) => {
    const raw = cfg.data?.[key];
    if (raw == null) return;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) parts.push(`${parsed.length} ${label}`);
    } catch {
      /* 忽略 */
    }
  };
  countArrayField('viewingHistory', '条观看历史');
  countArrayField('playbackProgress', '条播放进度');
  countArrayField('searchHistory', '条搜索历史');
  countArrayField('liveProbe', '条直播测活');
  countArrayField('downloads', '条下载任务');
  return parts.length > 0
    ? `该文件包含 ${parts.join('、')}`
    : '该文件未包含可导入的数据';
}
