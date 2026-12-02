'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { SectionNavigation } from '@/components/section-navigation';
import Link from 'next/link';
import Image from 'next/image';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth';
import { useToast } from '@/components/toast';
import { useAppStore } from '@/lib/store';
import {
  familyRequest,
  persistNativeFamilySession,
  setSyncEnabled,
  syncEnabled,
  syncFamilyNow,
} from '@/lib/family/client';
import type { FamilyDevice, SyncConflict } from '@/lib/family/protocol';
interface AdminState {
  gatewayError?: string;
  enabled: boolean;
  urls: string[];
  port: number;
  devices: FamilyDevice[];
  pending: Array<{ id: string; name: string; expiresAt: number }>;
  conflicts: SyncConflict[];
}
export default function FamilyPage() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">正在读取家庭设备…</p>}>
      <FamilyContent />
    </Suspense>
  );
}
function FamilyContent() {
  const search = useSearchParams();
  const requestedTab = search.get('tab');
  const tab =
    requestedTab === 'pairing' || requestedTab === 'sync'
      ? requestedTab
      : 'devices';
  const { verified, openLogin } = useAuth();
  const { toast } = useToast();
  const privacy = useAppStore((state) => state.privacyMode);
  const [state, setState] = useState<AdminState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState<{ pin: string; expiresAt: number }>();
  const [qr, setQr] = useState('');
  const [address, setAddress] = useState('');
  const [localSync, setLocalSync] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const value = await familyRequest<AdminState>('/api/family/admin');
      setState(value);
      setError('');
    } catch (error) {
      setError(String(error));
    }
  }, []);
  useEffect(() => {
    setLocalSync(syncEnabled());
    if (!verified) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [verified, refresh]);
  useEffect(() => {
    if (state?.urls.length && !address) setAddress(state.urls[0]);
  }, [state?.urls, address]);
  useEffect(() => {
    if (!pin || !address) {
      setQr('');
      return;
    }
    let cancelled = false;
    void import('qrcode')
      .then((QR) =>
        QR.toDataURL(`${address}#pin=${pin.pin}`, { width: 220, margin: 2 })
      )
      .then((value) => {
        if (!cancelled) setQr(value);
      })
      .catch(() => setQr(''));
    return () => {
      cancelled = true;
    };
  }, [pin, address]);
  const action = async (value: Record<string, unknown>) => {
    setBusy(true);
    try {
      if (value.action === 'pin')
        setPin(await familyRequest('/api/family/admin', value));
      else await familyRequest('/api/family/admin', value);
      if (value.action === 'enable') {
        await familyRequest('/api/family/device', { name: '家庭主设备' });
        await persistNativeFamilySession();
        setSyncEnabled(true);
        setLocalSync(true);
      }
      if (value.action === 'disable') {
        setSyncEnabled(false);
        setLocalSync(false);
        setPin(undefined);
      }
      await refresh();
    } catch (error) {
      toast(String(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  const sync = async () => {
    setBusy(true);
    try {
      const result = await syncFamilyNow();
      toast(
        `同步完成${result.skipped ? `，${result.skipped} 项本地或含凭据数据未同步` : ''}`,
        'success'
      );
      await refresh();
    } catch (error) {
      toast(String(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppShell>
      <main className="shell py-6 w-full max-w-5xl space-y-5">
        <div>
          <h1 className="section-title">家庭互联</h1>
          <SectionNavigation
            label="家庭互联分类"
            active={`/family?tab=${tab}`}
            links={[
              { href: '/family?tab=devices', label: '设备管理' },
              {
                href: '/family?tab=pairing',
                label: `配对新设备${state?.pending.length ? `（${state.pending.length}）` : ''}`,
              },
              { href: '/family?tab=sync', label: '同步与冲突' },
              { href: '/remote', label: '手机遥控' },
            ]}
          />
          <p className="mt-2 text-sm text-muted">
            同步观看记录与偏好，配对手机并遥控播放。下载文件、本地路径、密码和代理配置留在本机。
          </p>
        </div>
        {!verified ? (
          <button type="button" className="btn-primary" onClick={openLogin}>
            登录主设备以管理家庭互联
          </button>
        ) : (
          <>
            {error && (
              <div className="card p-4 text-sm text-warning">
                {error}
                <p className="mt-2">
                  手机设备请使用
                  <Link href="/remote" className="text-accent">
                    手机遥控
                  </Link>
                  ；家庭授权由主设备管理。
                </p>
              </div>
            )}
            {state?.gatewayError && (
              <p className="text-sm text-warning">
                家庭连接端口启动失败：{state.gatewayError}
                。请检查端口占用，或关闭家庭互联后调整 FAMILY_PORT。
              </p>
            )}
            {state && (
              <>
                <section className="card p-5 space-y-3">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <h2 className="font-medium text-content">
                        {state.enabled ? '家庭互联已开启' : '家庭互联未开启'}
                      </h2>
                      <p className="mt-1 text-sm text-muted">
                        仅接受局域网连接，新设备需在此确认。
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-primary btn-sm"
                      onClick={() =>
                        void action({
                          action: state.enabled ? 'disable' : 'enable',
                        })
                      }
                    >
                      {state.enabled ? '关闭家庭互联' : '开启并同步本机'}
                    </button>
                  </div>
                  {state.enabled && tab === 'sync' && (
                    <>
                      <div className="flex items-center gap-3 flex-wrap">
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={localSync}
                            disabled={busy}
                            onChange={(event) => {
                              const enabled = event.target.checked;
                              if (!enabled) {
                                setSyncEnabled(false);
                                setLocalSync(false);
                                return;
                              }
                              setBusy(true);
                              void familyRequest('/api/family/device', {
                                name: '家庭播放设备',
                              })
                                .then(async () => {
                                  await persistNativeFamilySession();
                                  setSyncEnabled(true);
                                  setLocalSync(true);
                                })
                                .catch((error) => toast(String(error), 'error'))
                                .finally(() => setBusy(false));
                            }}
                          />
                          同步并允许手机遥控此设备
                        </label>
                        <button
                          type="button"
                          disabled={!localSync || privacy || busy}
                          className="btn-ghost btn-sm"
                          onClick={() => void sync()}
                        >
                          立即同步
                        </button>
                        <Link href="/remote" className="text-sm text-accent">
                          打开遥控器
                        </Link>
                      </div>
                      {privacy && (
                        <p className="text-sm text-warning">
                          无痕模式已暂停本机同步和被遥控。
                        </p>
                      )}
                    </>
                  )}
                </section>
                {state.enabled && (
                  <>
                    {tab === 'pairing' && (
                      <section className="card p-5 space-y-3">
                        <div className="flex justify-between items-center gap-3">
                          <h2 className="font-medium text-content">
                            配对新设备
                          </h2>
                          <button
                            type="button"
                            disabled={busy}
                            className="btn-ghost btn-sm"
                            onClick={() => void action({ action: 'pin' })}
                          >
                            生成五分钟配对码
                          </button>
                        </div>
                        <p className="text-sm text-muted">
                          手机连接同一局域网，扫描二维码或打开下方地址。输入配对码后，在主设备确认设备名称。
                        </p>
                        {state.urls.length > 1 && (
                          <select
                            className="input"
                            value={address}
                            onChange={(event) => setAddress(event.target.value)}
                          >
                            {state.urls.map((url) => (
                              <option key={url}>{url}</option>
                            ))}
                          </select>
                        )}
                        <p className="text-sm text-accent break-all">
                          {address || '未发现可用局域网地址，请检查网络连接。'}
                        </p>
                        {pin && (
                          <div className="flex flex-wrap gap-5 items-center">
                            <div>
                              <p className="text-3xl font-mono tracking-widest text-content">
                                {pin.pin}
                              </p>
                              <p className="mt-2 text-xs text-faint">
                                有效期至{' '}
                                {new Date(pin.expiresAt).toLocaleTimeString()}
                                ，仅供一次配对请求。
                              </p>
                            </div>
                            {qr && (
                              <Image
                                unoptimized
                                src={qr}
                                alt="手机配对二维码"
                                width={220}
                                height={220}
                                className="rounded-lg"
                              />
                            )}
                          </div>
                        )}
                        {state.pending.map((request) => (
                          <div
                            key={request.id}
                            className="rounded-lg border border-accent/30 p-3 flex items-center justify-between gap-3"
                          >
                            <span>{request.name} 请求加入家庭</span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                className="btn-primary btn-sm"
                                onClick={() =>
                                  void action({
                                    action: 'approve',
                                    id: request.id,
                                  })
                                }
                              >
                                确认
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                className="btn-ghost btn-sm"
                                onClick={() =>
                                  void action({
                                    action: 'reject',
                                    id: request.id,
                                  })
                                }
                              >
                                拒绝
                              </button>
                            </div>
                          </div>
                        ))}
                      </section>
                    )}
                    {tab === 'devices' && (
                      <section className="card p-5 space-y-3">
                        <h2 className="font-medium text-content">已配对设备</h2>
                        {state.devices.map((device) => (
                          <div
                            key={device.id}
                            className="flex flex-wrap justify-between gap-3 border-b border-line py-2"
                          >
                            <div>
                              <p className="text-sm text-content">
                                {device.name}
                              </p>
                              <p className="text-xs text-faint">
                                最近连接{' '}
                                {new Date(device.lastSeen).toLocaleString()}
                              </p>
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                className="btn-ghost btn-sm"
                                onClick={() => {
                                  const name = window.prompt(
                                    '设备名称',
                                    device.name
                                  );
                                  if (name?.trim())
                                    void action({
                                      action: 'rename',
                                      id: device.id,
                                      name,
                                    });
                                }}
                              >
                                重命名
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                className="btn-ghost btn-sm text-danger"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `撤销“${device.name}”的访问权限？`
                                    )
                                  )
                                    void action({
                                      action: 'revoke',
                                      id: device.id,
                                    });
                                }}
                              >
                                撤销
                              </button>
                            </div>
                          </div>
                        ))}
                      </section>
                    )}
                    {tab === 'sync' && state.conflicts.length === 0 && (
                      <p className="text-sm text-muted">
                        暂无需要处理的同步冲突。
                      </p>
                    )}
                    {tab === 'sync' && state.conflicts.length > 0 && (
                      <section className="card p-5 space-y-3">
                        <h2 className="font-medium text-content">
                          需要确认的同步冲突
                        </h2>
                        {state.conflicts.map((conflict) => (
                          <details
                            key={conflict.id}
                            className="rounded-lg border border-line p-3"
                          >
                            <summary className="text-sm cursor-pointer">
                              {conflict.type} · {conflict.recordId}
                            </summary>
                            <div className="mt-2 grid sm:grid-cols-2 gap-3">
                              {(['current', 'incoming'] as const).map(
                                (choice) => (
                                  <div key={choice}>
                                    <p className="text-xs text-muted">
                                      {choice === 'current'
                                        ? '家庭现有版本'
                                        : '另一设备的版本'}
                                    </p>
                                    <pre className="my-2 max-h-40 overflow-auto text-xs">
                                      {JSON.stringify(
                                        conflict[choice].value,
                                        null,
                                        2
                                      )}
                                    </pre>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      className="btn-ghost btn-sm"
                                      onClick={() => {
                                        setBusy(true);
                                        void familyRequest(
                                          '/api/sync/resolve',
                                          { id: conflict.id, choice }
                                        )
                                          .then(() => refresh())
                                          .catch((error) =>
                                            toast(String(error), 'error')
                                          )
                                          .finally(() => setBusy(false));
                                      }}
                                    >
                                      保留此版本
                                    </button>
                                  </div>
                                )
                              )}
                            </div>
                          </details>
                        ))}
                      </section>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </main>
    </AppShell>
  );
}
