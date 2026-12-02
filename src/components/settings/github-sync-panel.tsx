'use client';
import { useEffect, useState } from 'react';
import { useToast } from '../toast';
export function GithubSyncPanel() {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const { toast } = useToast();
  useEffect(() => {
    setUrl(localStorage.getItem('libretv-github-source-url') || '');
    setToken(localStorage.getItem('libretv-github-source-token') || '');
  }, []);
  return <div className="space-y-5">
    <div><h2 className="font-medium text-content">GitHub 同步</h2><p className="mt-1 text-sm text-muted">将订阅配置保存在你自己的 GitHub 仓库，避免本地数据丢失。</p></div>
    <section className="card p-4 space-y-3">
      <label className="block text-sm text-muted">GitHub Raw 订阅地址<input className="input mt-2 w-full" type="url" value={url} onChange={e => { setUrl(e.target.value); localStorage.setItem('libretv-github-source-url', e.target.value); }} placeholder="https://raw.githubusercontent.com/用户名/仓库/main/subscriptions.json" /></label>
      <label className="block text-sm text-muted">GitHub Token（可选）<input className="input mt-2 w-full" type="password" value={token} onChange={e => { setToken(e.target.value); localStorage.setItem('libretv-github-source-token', e.target.value); }} placeholder="不填写时仅支持拉取" /></label>
      <p className="text-xs text-faint">Token 仅保存在本机；需要目标仓库 Contents 读写权限。</p>
    </section>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-primary" onClick={() => { localStorage.setItem('libretv-github-source-url', url.trim()); localStorage.setItem('libretv-github-source-token', token); toast('GitHub 同步配置已保存', 'success'); }}>保存配置</button>
        <p className="text-xs text-faint">保存后可在订阅与导入页面使用该地址进行同步。</p>
      </div>
  </div>;
}
