import { afterEach, describe, expect, it, vi } from 'vitest';
import { DownloadSegmentsError, decryptSegment, PauseResumeController, runDownloadJob, type DownloadJobOptions, type DownloadProgress } from './m3u8-downloader';
import { parseM3u8Playlist } from './m3u8-parse';

const KEY = crypto.getRandomValues(new Uint8Array(16));
const asBuf = (v: Uint8Array): BufferSource => v.buffer as ArrayBuffer;
const PLAINTEXT = crypto.getRandomValues(new Uint8Array(188 * 3));

async function encryptForIv(plaintext: BufferSource, iv: Uint8Array): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey('raw', asBuf(KEY), 'AES-CBC', false, ['encrypt']);
  return crypto.subtle.encrypt({ name: 'AES-CBC', iv: asBuf(iv) }, cryptoKey, plaintext);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('decryptSegment', () => {
  it('显式 IV：密文往返还原明文', async () => {
    const cipher = await encryptForIv(PLAINTEXT, new Uint8Array(16).fill(0xab));
    const out = await decryptSegment(cipher, asBuf(KEY), 'ab'.repeat(16), 0, 0);
    expect(new Uint8Array(out)).toEqual(PLAINTEXT);
  });

  it('无 IV 属性：IV = mediaSequence + 分片序号（16 字节大端），逐分片递增', async () => {
    // 分片 0（媒体序列号 5 → IV=5）与分片 1（IV=6）用各自正确的 IV 加密
    const ivOf = (seq: number) => {
      const iv = new Uint8Array(16);
      iv[15] = seq;
      return iv;
    };
    const cipher0 = await encryptForIv(PLAINTEXT, ivOf(5));
    const cipher1 = await encryptForIv(PLAINTEXT, ivOf(6));

    const out0 = await decryptSegment(cipher0, asBuf(KEY), undefined, 5, 0);
    expect(new Uint8Array(out0)).toEqual(PLAINTEXT);
    const out1 = await decryptSegment(cipher1, asBuf(KEY), undefined, 5, 1);
    expect(new Uint8Array(out1)).toEqual(PLAINTEXT);
  });

  it('回归：旧实现恒用零向量 IV——对非零序列号分片解密必然失败', async () => {
    // 分片按正确 IV=6 加密；旧实现对无 IV 属性的 KEY 恒用零向量 → 解不出明文
    const cipher = await encryptForIv(PLAINTEXT, ivOf6());
    const zeroIv = '00'.repeat(16);
    const out = await decryptSegment(cipher, asBuf(KEY), zeroIv, 5, 1).catch(
      () => new ArrayBuffer(0)
    );
    const same =
      out.byteLength === PLAINTEXT.byteLength &&
      new Uint8Array(out).every((b, i) => b === PLAINTEXT[i]);
    expect(same).toBe(false);
  });
});

function ivOf6(): Uint8Array {
  const iv = new Uint8Array(16);
  iv[15] = 6;
  return iv;
}

describe('parseM3u8Playlist · mediaSequence 与 AES URI 绝对化', () => {
  it('解析 EXT-X-MEDIA-SEQUENCE，AES key 相对地址转绝对', async () => {
    const playlist = [
      '#EXTM3U',
      '#EXT-X-MEDIA-SEQUENCE:15',
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
      '#EXTINF:4,',
      'seg0.ts',
      '#EXTINF:4,',
      'seg1.ts',
    ].join('\n');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(playlist, { status: 200 }))
    );

    const parsed = await parseM3u8Playlist('https://cdn.example.com/live/index.m3u8');
    expect(parsed.mediaSequence).toBe(15);
    expect(parsed.aesConf?.uri).toBe('https://cdn.example.com/live/key.bin');
    expect(parsed.segments).toHaveLength(2);
    expect(parsed.segments[0].url).toBe('https://cdn.example.com/live/seg0.ts');
  });

  it('缺省 MEDIA-SEQUENCE 时为 0', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('#EXTM3U\n#EXTINF:4,\nseg.ts', { status: 200 }))
    );
    const parsed = await parseM3u8Playlist('https://cdn.example.com/a.m3u8');
    expect(parsed.mediaSequence).toBe(0);
  });
});

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:6',
  '#EXT-X-PLAYLIST-TYPE:VOD',
  '#EXTINF:4,',
  's0.ts',
  '#EXTINF:4,',
  's1.ts',
  '#EXTINF:4,',
  's2.ts',
  '#EXT-X-ENDLIST',
].join('\n');

/** 极简 Cache Storage 替身：只实现 runDownloadJob 用到的 match/put/keys/delete */
function stubCaches(onPut?: () => Promise<void>): void {
  const store = new Map<string, ArrayBuffer>();
  const cache = {
    match: async (req: Request) => {
      const hit = store.get(req.url);
      return hit ? new Response(hit.slice(0)) : undefined;
    },
    put: async (req: Request, res: Response) => {
      if (onPut) {
        await onPut();
        return;
      }
      store.set(req.url, await res.arrayBuffer());
    },
    keys: async () => [...store.keys()].map((u) => new Request(u)),
    delete: async (req: Request) => store.delete(req.url),
  };
  vi.stubGlobal('caches', { open: async () => cache });
}

function jobOptions(overrides: Partial<DownloadJobOptions> = {}): DownloadJobOptions {
  return {
    taskId: 'task-1',
    url: 'https://cdn.example.com/index.m3u8',
    title: '测试剧集',
    format: 'TS',
    concurrency: 1,
    signal: new AbortController().signal,
    pause: new PauseResumeController(),
    onProgress: () => {},
    target: { kind: 'memory', filename: 't.mp4', write: async () => {}, close: async () => {}, abort: async () => {}, savedUrl: () => null },
    ...overrides,
  };
}

describe('runDownloadJob · 源站缺片与存储错误', () => {
  it('分片 404 不自动重试，保留其他成功分片并提示换源', async () => {
    stubCaches();
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith('index.m3u8')) return new Response(PLAYLIST, { status: 200 });
        if (url.endsWith('s1.ts')) return new Response('', { status: 404 });
        return new Response(new Uint8Array([0x47, 0x40, 0x11, 0x10]), { status: 200 });
      })
    );

    const job = runDownloadJob(jobOptions());
    await expect(job).rejects.toThrow(/分片 2 源站缺失/);
    await expect(job).rejects.toThrow(/建议更换来源/);
    // 缺片只请求一次，其他成功分片仍完成缓存，供手动重试复用。
    expect(calls.filter((u) => u.endsWith('.ts'))).toEqual([
      'https://cdn.example.com/s0.ts',
      'https://cdn.example.com/s1.ts',
      'https://cdn.example.com/s2.ts',
    ]);
  });

  it('5xx 仍走退避重试，重试耗尽后才失败', async () => {
    stubCaches();
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('index.m3u8')) return new Response(PLAYLIST, { status: 200 });
      return new Response('', { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const job = runDownloadJob(jobOptions());
    const assertion = expect(job).rejects.toMatchObject({ failedSegments: [1, 2, 3].map((index) => ({ index, message: expect.stringMatching(/已重试 3 次/) })) });
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;

    const segCalls = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('.ts'));
    expect(segCalls).toHaveLength(9);
    vi.useRealTimers();
  });

  it('缓存写入失败（如配额不足）时给出可读提示', async () => {
    stubCaches(async () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('index.m3u8')) return new Response(PLAYLIST, { status: 200 });
        return new Response(new Uint8Array([0x47]), { status: 200 });
      })
    );

    await expect(runDownloadJob(jobOptions())).rejects.toThrow(/存储空间可能不足/);
  });

  it('环境无 Cache Storage（HTTP 访问 / 老浏览器）：退化为串行边下边写而非直接失败', async () => {
    // 不提供 caches：等价于非安全上下文。旧行为是抛「不支持浏览器缓存」，
    // 现改为串行下载 + 立即写出（无断点、并发 1），功能仍可用
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('index.m3u8')) return new Response(PLAYLIST, { status: 200 });
        return new Response(new Uint8Array([0x47]), { status: 200 });
      })
    );
    const written: number[] = [];
    const progress: DownloadProgress[] = [];

    await runDownloadJob(
      jobOptions({
        target: {
          kind: 'memory',
          filename: 't.mp4',
          write: async (d) => void written.push(d.byteLength),
          close: async () => {},
          abort: async () => {},
          savedUrl: () => null,
        },
        onProgress: (p) => progress.push(p),
      })
    );

    expect(written).toHaveLength(3);
    expect(progress.at(-1)?.status).toBe('done');
  });

  it('回归：分片数少于并发数时不越界取号（旧实现 8 个 worker 下必然 TypeError）', async () => {
    // 并发 worker 同时停在循环顶部时 cursor 还是同一个值，旧写法先 await 再 ++，
    // 于是 index 会越过 total 取到不存在的分片：parsed.segments[index - 1] undefined。
    // 短片（分片数 ≤ 并发数）必然触发，长视频则在尾部偶发——默认 jobOptions 用
    // concurrency: 1 掩盖了这条路径，所以这里显式开并发。
    stubCaches();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('index.m3u8')) return new Response(PLAYLIST, { status: 200 });
        return new Response(new Uint8Array([0x47]), { status: 200 });
      })
    );
    const written: number[] = [];
    const progress: DownloadProgress[] = [];

    await runDownloadJob(
      jobOptions({
        concurrency: 8,
        format: 'TS',
        target: {
          kind: 'memory',
          filename: 't.ts',
          write: async (d) => void written.push(d.byteLength),
          close: async () => {},
          abort: async () => {},
          savedUrl: () => null,
        },
        onProgress: (p) => progress.push(p),
      })
    );

    expect(written).toHaveLength(3);
    expect(progress.at(-1)?.status).toBe('done');
  });

  it('proxy 开启：m3u8 经 /api/proxy 拉取（直连被 CORS / 混合内容拦下时的兜底）', async () => {
    stubCaches();
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.startsWith('/api/proxy?')) return new Response(PLAYLIST, { status: 200 });
        return new Response(new Uint8Array([0x47]), { status: 200 });
      })
    );

    await runDownloadJob(jobOptions({ proxy: true }));

    expect(calls[0]).toBe(`/api/proxy?url=${encodeURIComponent('https://cdn.example.com/index.m3u8')}`);
    expect(calls).not.toContain('https://cdn.example.com/index.m3u8');
  });

  it('跨域或域名不可达导致的 Failed to fetch 翻译成「建议更换来源」', async () => {
    stubCaches();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );

    await expect(runDownloadJob(jobOptions())).rejects.toThrow(
      /无法直连该来源（跨域限制或域名不可达），建议更换来源/
    );
  });

  it('HTTPS 页面遇到 http 来源时提示混合内容被拦截', async () => {
    stubCaches();
    vi.stubGlobal('location', { protocol: 'https:' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );

    await expect(runDownloadJob(jobOptions({ url: 'http://cdn.example.com/index.m3u8' }))).rejects.toThrow(
      /混合内容被拦截/
    );
  });
});


describe('failed segment retry and output preflight', () => {
  it('retries only missing segments and reconstructs the complete output', async () => {
    stubCaches();
    let fail = true;
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('.m3u8')) return new Response(PLAYLIST);
      calls.push(url);
      return fail && url.endsWith('s1.ts') ? new Response('', { status: 404 }) : new Response(new Uint8Array([71]));
    }));
    const error = await runDownloadJob(jobOptions()).catch((error) => error);
    expect(error).toBeInstanceOf(DownloadSegmentsError);
    expect(error.failedSegments).toEqual([{ index: 2, message: expect.stringContaining('分片 2') }]);
    fail = false;
    calls.length = 0;
    const write = vi.fn();
    await runDownloadJob(jobOptions({ target: { ...jobOptions().target, write } }));
    expect(calls).toEqual(['https://cdn.example.com/s1.ts']);
    expect(write).toHaveBeenCalledTimes(3);
  });
  it('refetches cached segments when the playlist changes', async () => {
    stubCaches();
    let playlist = PLAYLIST;
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('.m3u8')) return new Response(playlist);
      calls.push(url);
      return new Response(new Uint8Array([71]));
    }));
    await runDownloadJob(jobOptions());
    playlist = PLAYLIST.replace('s1.ts', 'replacement.ts');
    calls.length = 0;
    await runDownloadJob(jobOptions());
    expect(calls).toHaveLength(3);
    expect(calls.some((url) => url.endsWith('replacement.ts'))).toBe(true);
  });
  it('checks complete output size before writing and keeps cache after insufficient space', async () => {
    stubCaches();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('.m3u8') ? new Response(PLAYLIST) : new Response(new Uint8Array([71]))));
    const write = vi.fn();
    const ensureSpace = vi.fn(async () => { throw new Error('磁盘空间不足'); });
    await expect(runDownloadJob(jobOptions({ target: { ...jobOptions().target, write, ensureSpace } }))).rejects.toThrow('磁盘空间不足');
    expect(ensureSpace).toHaveBeenCalledWith(3);
    expect(write).not.toHaveBeenCalled();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockClear();
    await runDownloadJob(jobOptions());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});


describe('BYTERANGE downloads', () => {
  const rangePlaylist = '#EXTM3U\n#EXT-X-VERSION:4\n#EXTINF:4,\n#EXT-X-BYTERANGE:3@0\nall.ts\n#EXTINF:4,\n#EXT-X-BYTERANGE:3\nall.ts\n#EXT-X-ENDLIST';
  it('rejects a mismatched Content-Range before writing bytes', async () => {
    stubCaches(); const write = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('.m3u8') ? new Response(rangePlaylist) : new Response(new Uint8Array(3), { status: 206, headers: { 'Content-Range': 'bytes 10-12/20' } })));
    await expect(runDownloadJob(jobOptions({ target: { ...jobOptions().target, write } }))).rejects.toThrow('分片失败'); expect(write).not.toHaveBeenCalled();
  });
  it('retains per-segment keys and clears encryption on METHOD=NONE', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:8\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:4,\na.ts\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:4,\nb.ts\n#EXT-X-ENDLIST')));
    const parsed = await parseM3u8Playlist('https://example.com/p.m3u8'); expect(parsed.mediaSequence).toBe(8); expect(parsed.segments[0].aesConf?.uri).toBe('https://example.com/key'); expect(parsed.segments[1].aesConf).toBeUndefined();
  });
  it('downloads byte ranges without Cache Storage on mobile HTTP pages', async () => {
    vi.stubGlobal('caches', undefined); const write = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).endsWith('.m3u8')) return new Response(rangePlaylist); const start = new Headers(init?.headers).get('range') === 'bytes=0-2' ? 0 : 3; return new Response(new Uint8Array(3), { status: 206, headers: { 'Content-Range': `bytes ${start}-${start + 2}/6` } }); }));
    await runDownloadJob(jobOptions({ target: { ...jobOptions().target, write } })); expect(write).toHaveBeenCalledTimes(2);
  });
  it('requests distinct ranges for repeated URIs and concatenates only their bytes', async () => {
    stubCaches(); const ranges: string[] = []; const writes: number[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('.m3u8')) return new Response(rangePlaylist);
      const range = new Headers(init?.headers).get('range')!; ranges.push(range);
      const start = Number(range.match(/=(\d+)/)![1]);
      return new Response(new Uint8Array([start, start + 1, start + 2]), { status: 206, headers: { 'Content-Range': `bytes ${start}-${start + 2}/6` } });
    }));
    await runDownloadJob(jobOptions({ target: { ...jobOptions().target, write: async (bytes) => { writes.push([...bytes]); } } }));
    expect(ranges).toEqual(['bytes=0-2', 'bytes=3-5']); expect(writes).toEqual([[0, 1, 2], [3, 4, 5]]);
  });
  it('rejects servers that ignore Range instead of saving the entire resource repeatedly', async () => {
    stubCaches();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('.m3u8') ? new Response(rangePlaylist) : new Response(new Uint8Array(6))));
    await expect(runDownloadJob(jobOptions())).rejects.toThrow('分片失败');
  });
  it('rejects an implicit offset after a different resource', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(rangePlaylist.replace('all.ts\n#EXT-X-ENDLIST', 'other.ts\n#EXT-X-ENDLIST'))));
    await expect(parseM3u8Playlist('https://example.com/test.m3u8')).rejects.toThrow('隐式偏移');
  });
  it('loads the fMP4 initialization range once and bypasses TS transmuxing', async () => {
    stubCaches();
    const playlist = '#EXTM3U\n#EXT-X-MAP:URI="all.mp4",BYTERANGE="8@0"\n#EXTINF:4,\n#EXT-X-BYTERANGE:3@8\nall.mp4\n#EXT-X-ENDLIST';
    const writes: number[][] = []; const ranges: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('.m3u8')) return new Response(playlist);
      const range = new Headers(init?.headers).get('range')!; ranges.push(range);
      return range === 'bytes=0-7' ? new Response(new Uint8Array([0, 0, 0, 8, 102, 116, 121, 112]), { status: 206, headers: { 'Content-Range': 'bytes 0-7/11' } }) : new Response(new Uint8Array([1, 2, 3]), { status: 206, headers: { 'Content-Range': 'bytes 8-10/11' } });
    }));
    await runDownloadJob(jobOptions({ format: 'MP4', target: { ...jobOptions().target, write: async (bytes) => { writes.push([...bytes]); } } }));
    expect(ranges).toEqual(['bytes=8-10', 'bytes=0-7']); expect(writes).toHaveLength(2); expect(writes[1]).toEqual([1, 2, 3]);
  });
  it('invalidates cached ranges when offsets change even if segment URLs stay the same', async () => {
    stubCaches(); let offset = 0; const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('.m3u8')) return new Response(`#EXTM3U\n#EXTINF:4,\n#EXT-X-BYTERANGE:3@${offset}\nall.ts\n#EXT-X-ENDLIST`);
      const range = new Headers(init?.headers).get('range')!; seen.push(range);
      return new Response(new Uint8Array(3), { status: 206, headers: { 'Content-Range': `bytes ${offset}-${offset + 2}/6` } });
    }));
    await runDownloadJob(jobOptions()); offset = 3; await runDownloadJob(jobOptions());
    expect(seen).toEqual(['bytes=0-2', 'bytes=3-5']);
  });
});
