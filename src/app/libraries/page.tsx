'use client';
import { SectionNavigation } from '@/components/section-navigation';
import { mediaLinks } from '@/lib/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { AppShell } from '@/components/app-shell';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useBackAction } from '@/components/use-back-action';
import { useToast } from '@/components/toast';
import { cachedLibraryRequest, libraryRequest } from '@/lib/libraries/client';
import type {
  LibraryInfo,
  LibraryItem,
  LibraryKind,
  LibraryPage,
} from '@/lib/libraries/types';
import { formatTime } from '@/lib/utils';
import { db } from '@/lib/db';

export default function LibrariesPage() {
  const { toast } = useToast();
  const [libraries, setLibraries] = useState<LibraryInfo[]>([]);
  const [selected, setSelected] = useState('');
  const [form, setForm] = useState(false);
  const [kind, setKind] = useState<LibraryKind>('webdav');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cached, setCached] = useState(false);
  const [revision, setRevision] = useState(0);
  const [remove, setRemove] = useState(false);
  const [crumbs, setCrumbs] = useState<{ id: string; title: string }[]>([]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');
  const [start, setStart] = useState(0);
  const [page, setPage] = useState<LibraryPage>();
  const current = libraries.find((library) => library.id === selected);
  const parent = crumbs.at(-1)?.id || '';
  useBackAction(form, () => setForm(false));
  const refresh = useCallback(async () => {
    try {
      const result = await cachedLibraryRequest<{ libraries: LibraryInfo[] }>(
        '/api/libraries'
      );
      setLibraries(result.data.libraries);
      setCached(result.cached);
      setSelected((previous) =>
        result.data.libraries.some((entry) => entry.id === previous)
          ? previous
          : result.data.libraries[0]?.id || ''
      );
    } catch (error) {
      setError(String(error instanceof Error ? error.message : error));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPage(undefined);
    void cachedLibraryRequest<LibraryPage>(
      `/api/libraries/${selected}/browse?${new URLSearchParams({ parent, search: query, start: String(start), view, refresh: revision > 0 ? '1' : '0' })}`,
      controller.signal
    )
      .then((result) => {
        setPage(result.data);
        setCached(result.cached);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selected, parent, query, start, revision, view]);
  const connect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await libraryRequest<{ library: LibraryInfo }>(
        '/api/libraries',
        {
          kind,
          name: values.get('name'),
          baseUrl: values.get('baseUrl'),
          username: values.get('username'),
          password: values.get('password'),
          token: values.get('token'),
          allowPrivate: values.get('allowPrivate') === 'on',
        }
      );
      setLibraries((old) => [...old, result.library]);
      setSelected(result.library.id);
      setCrumbs([]);
      setStart(0);
      setQuery('');
      setSearch('');
      setForm(false);
      toast('媒体库连接成功', 'success');
      void refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '连接失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const folder = (item: LibraryItem) => {
    setCrumbs((old) => [...old, { id: item.id, title: item.title }]);
    setStart(0);
    setSearch('');
    setQuery('');
  };
  const favorite = async (item: LibraryItem) => {
    try {
      await libraryRequest(`/api/libraries/${selected}/favorite`, {
        item: item.id,
        favorite: !item.favorite,
      });
      setPage(
        (old) =>
          old && {
            ...old,
            items: old.items.map((value) =>
              value.id === item.id
                ? { ...value, favorite: !item.favorite }
                : value
            ),
          }
      );
    } catch (error) {
      toast(String(error), 'error');
    }
  };
  return (
    <AppShell>
      <div className="mx-auto w-full max-w-7xl p-4 md:p-7 space-y-6">
        <header className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-content">媒体库</h1>
            <p className="text-sm text-muted mt-1">
              连接家中的影视收藏，从上次看到的位置继续。
            </p>
          </div>
          <button
            className="btn-primary shrink-0"
            onClick={() => setForm(true)}
          >
            添加媒体库
          </button>
        </header>
        <SectionNavigation label="媒体库分类" links={mediaLinks} />
        <nav aria-label="选择媒体库" className="flex flex-wrap gap-2">
          {libraries.map((library) => (
            <button
              key={library.id}
              data-focus-key={`library:${library.id}`}
              aria-pressed={selected === library.id}
              className={`rounded-xl border px-4 py-3 text-sm ${selected === library.id ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted'}`}
              onClick={() => {
                setSelected(library.id);
                setCrumbs([]);
                setStart(0);
                setSearch('');
                setQuery('');
              }}
            >
              {library.name}
              <span className="ml-2 text-xs opacity-60">
                {library.kind === 'webdav'
                  ? 'WebDAV'
                  : library.kind === 'emby'
                    ? 'Emby'
                    : 'Jellyfin'}
              </span>
            </button>
          ))}
        </nav>
        {cached && (
          <p
            role="status"
            className="rounded-xl border border-amber-500/30 p-3 text-sm text-amber-400"
          >
            当前显示已缓存的目录。播放和更新需要连接媒体服务器。
            <button
              className="ml-3 underline"
              onClick={() => {
                void refresh();
                setRevision((value) => value + 1);
              }}
            >
              重新连接
            </button>
          </p>
        )}
        {current && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <nav
                className="flex flex-wrap gap-2 text-sm"
                aria-label="媒体目录"
              >
                <button
                  className="text-accent"
                  onClick={() => {
                    setCrumbs([]);
                    setStart(0);
                    setQuery('');
                    setSearch('');
                  }}
                >
                  {current.name}
                </button>
                {crumbs.map((crumb, index) => (
                  <span key={crumb.id} className="text-muted">
                    {' '}
                    /{' '}
                    <button
                      onClick={() => {
                        setCrumbs((old) => old.slice(0, index + 1));
                        setStart(0);
                        setQuery('');
                        setSearch('');
                      }}
                    >
                      {crumb.title}
                    </button>
                  </span>
                ))}
              </nav>
              <button
                className="text-xs text-muted hover:text-danger"
                onClick={() => setRemove(true)}
              >
                移除此连接
              </button>
            </div>
            <div
              className="flex gap-2 text-sm"
              role="group"
              aria-label="媒体列表范围"
            >
              {[
                ['all', '全部'],
                [
                  'resume',
                  current.kind === 'webdav' ? '当前目录续看' : '继续观看',
                ],
                ...(current.kind === 'webdav' ? [] : [['favorites', '收藏']]),
              ].map(([value, label]) => (
                <button
                  key={value}
                  className={view === value ? 'btn-primary' : 'btn-ghost'}
                  aria-pressed={view === value}
                  onClick={() => {
                    setView(value);
                    setStart(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setQuery(search.trim());
                setStart(0);
              }}
            >
              <input
                className="input flex-1 min-w-0"
                aria-label="搜索媒体"
                placeholder={
                  current.kind === 'webdav'
                    ? '搜索当前目录中的文件'
                    : '搜索媒体库'
                }
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <button className="btn-ghost" type="submit">
                搜索
              </button>
              <button
                className="btn-ghost"
                type="button"
                onClick={() => setRevision((value) => value + 1)}
              >
                刷新
              </button>
            </form>
            {loading && (
              <p role="status" className="text-muted py-10">
                正在读取媒体库…
              </p>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {page?.items.map((item) => (
                <article key={item.id} className="min-w-0">
                  <div className="relative">
                    <LibraryCard
                      item={item}
                      library={selected}
                      onFolder={() => folder(item)}
                    />
                    {current.kind !== 'webdav' && (
                      <button
                        className="absolute right-2 top-2 rounded-full bg-black/70 p-2 text-sm text-white"
                        aria-label={
                          item.favorite
                            ? `取消收藏 ${item.title}`
                            : `收藏 ${item.title}`
                        }
                        aria-pressed={item.favorite}
                        onClick={() => void favorite(item)}
                      >
                        {item.favorite ? '★' : '☆'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {page && !page.items.length && (
              <p className="text-muted py-12 text-center">
                此目录没有匹配的视频或文件夹。
              </p>
            )}
            {page && (
              <div className="flex justify-center items-center gap-5 text-sm">
                <button
                  className="btn-ghost"
                  disabled={start === 0}
                  onClick={() => setStart(Math.max(0, start - 60))}
                >
                  上一页
                </button>
                <span className="text-muted">
                  {page.total
                    ? `${start + 1}–${Math.min(start + 60, page.total)} / ${page.total}`
                    : '0 项'}
                </span>
                <button
                  className="btn-ghost"
                  disabled={start + 60 >= page.total}
                  onClick={() => setStart(start + 60)}
                >
                  下一页
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-danger/30 p-4 text-danger"
          >
            {error}
          </p>
        )}
        {!libraries.length && !error && (
          <div className="card p-10 text-center">
            <h2 className="text-lg text-content">把收藏带到同一个入口</h2>
            <p className="text-sm text-muted mt-3">
              支持 WebDAV 文件目录、Jellyfin 和 Emby 媒体服务器。
            </p>
            <p className="text-xs text-faint mt-2">
              在主设备添加连接后，已配对的手机和电视可浏览播放。
            </p>
          </div>
        )}
        {form && (
          <div
            className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
            onClick={(event) => {
              if (event.target === event.currentTarget && !busy) setForm(false);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="library-form-title"
              className="card w-full max-w-lg max-h-[90dvh] overflow-auto p-6"
            >
              <h2
                id="library-form-title"
                className="text-xl font-semibold mb-5"
              >
                添加媒体库
              </h2>
              <form
                className="space-y-4"
                onSubmit={(event) => void connect(event)}
              >
                <label className="block text-sm">
                  类型
                  <select
                    className="input w-full mt-1"
                    value={kind}
                    onChange={(event) =>
                      setKind(event.target.value as LibraryKind)
                    }
                  >
                    <option value="webdav">WebDAV</option>
                    <option value="jellyfin">Jellyfin</option>
                    <option value="emby">Emby</option>
                  </select>
                </label>
                <label className="block text-sm">
                  名称
                  <input
                    className="input w-full mt-1"
                    name="name"
                    required
                    maxLength={80}
                    placeholder="家中的电影"
                  />
                </label>
                <label className="block text-sm">
                  服务器地址
                  <input
                    className="input w-full mt-1"
                    name="baseUrl"
                    type="url"
                    required
                    placeholder={
                      kind === 'webdav'
                        ? 'https://nas.example/dav/'
                        : 'http://192.168.1.10:8096/'
                    }
                  />
                  <span className="text-xs text-faint">
                    包含服务器的完整路径前缀。
                  </span>
                </label>
                <label className="block text-sm">
                  用户名
                  <input
                    className="input w-full mt-1"
                    name="username"
                    autoComplete="off"
                    required={kind !== 'webdav'}
                  />
                </label>
                <label className="block text-sm">
                  密码
                  <input
                    className="input w-full mt-1"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
                <>
                  {kind === 'webdav' && (
                    <label className="block text-sm">
                      访问令牌（可选，填写后优先使用）
                      <input
                        className="input w-full mt-1"
                        name="token"
                        type="password"
                        autoComplete="new-password"
                      />
                    </label>
                  )}
                </>
                <label className="flex items-start gap-2 text-sm">
                  <input className="mt-1" type="checkbox" name="allowPrivate" />
                  <span>
                    允许连接局域网服务器
                    <span className="block text-xs text-faint mt-1">
                      仅授权这个地址和目录，适用于家中的 NAS。
                    </span>
                  </span>
                </label>
                <p className="text-xs text-muted">
                  凭据加密保存在主设备，不进入家庭同步或分享链接。
                </p>
                <div className="flex justify-end gap-3">
                  <button
                    className="btn-ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => setForm(false)}
                  >
                    取消
                  </button>
                  <button className="btn-primary" disabled={busy}>
                    {busy ? '正在连接…' : '连接并保存'}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}
        <ConfirmDialog
          open={remove}
          title="移除媒体库连接？"
          message="会删除此连接和它在主设备保存的播放进度，不会删除媒体服务器上的文件。"
          confirmLabel="移除"
          danger
          onCancel={() => setRemove(false)}
          onConfirm={() => {
            setRemove(false);
            void libraryRequest(
              `/api/libraries/${selected}`,
              undefined,
              'DELETE'
            )
              .then(async () => {
                const keys = await db.libraryCache.toCollection().primaryKeys();
                await db.libraryCache.bulkDelete(
                  keys.filter(
                    (key) =>
                      key.includes(`/api/libraries/${selected}/`) ||
                      key === '/api/libraries'
                  )
                );
                setCrumbs([]);
                setPage(undefined);
                await refresh();
              })
              .catch((error) => toast(String(error), 'error'));
          }}
        />
      </div>
    </AppShell>
  );
}
function LibraryCard({
  item,
  library,
  onFolder,
}: {
  item: LibraryItem;
  library: string;
  onFolder: () => void;
}) {
  const body = (
    <>
      <div className="aspect-[2/3] rounded-xl border border-line bg-white/[0.035] overflow-hidden relative flex items-center justify-center">
        {item.image ? (
          <Image
            unoptimized
            src={item.image}
            alt=""
            fill
            sizes="200px"
            className="object-cover"
          />
        ) : (
          <span className="text-muted text-2xl">{item.folder ? '▤' : '▷'}</span>
        )}
        {!!item.position && (
          <span className="absolute bottom-0 inset-x-0 bg-black/75 p-2 text-xs text-white">
            上次看到 {formatTime(item.position)}
          </span>
        )}
      </div>
      <h2 className="mt-2 text-sm text-content truncate" title={item.title}>
        {item.title}
      </h2>
      <p className="mt-1 text-xs text-faint">
        {item.folder
          ? '打开目录'
          : [item.year, item.duration ? formatTime(item.duration) : '播放视频']
              .filter(Boolean)
              .join(' · ')}
      </p>
    </>
  );
  const className =
    'block w-full text-left rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
  return item.folder ? (
    <button
      data-focus-key={`library-item:${item.id}`}
      className={className}
      onClick={onFolder}
    >
      {body}
    </button>
  ) : (
    <Link
      data-focus-key={`library-item:${item.id}`}
      className={className}
      href={`/libraries/watch?${new URLSearchParams({ library, item: item.id })}`}
    >
      {body}
    </Link>
  );
}
