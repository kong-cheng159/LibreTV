import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('compiles the instrumentation entry for Edge without resolving Node dependencies', async () => {
  const require = createRequire(import.meta.url);
  const runtime = require('next/dist/compiled/webpack/webpack');
  runtime.init();
  const workspace = mkdtempSync(path.join(tmpdir(), 'libretv-edge-instrumentation-'));
  try {
    const entry = path.join(workspace, 'entry.js');
    const source = readFileSync(path.resolve('src/instrumentation.ts'), 'utf8');
    writeFileSync(entry, ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
    const compiler = runtime.webpack({
      mode: 'development', target: 'webworker', entry,
      output: { path: path.join(workspace, 'output'), filename: 'edge.js' },
      plugins: [new runtime.webpack.DefinePlugin({ 'process.env.NEXT_RUNTIME': JSON.stringify('edge') })],
    });
    const errors = await new Promise<unknown[]>((resolve, reject) => {
      compiler.run((error: Error | null, stats: { toJson: (options: unknown) => { errors?: unknown[] } } | undefined) => {
        compiler.close((closeError: Error | null) => {
          if (error || closeError) reject(error || closeError);
          else resolve(stats?.toJson({ all: false, errors: true }).errors || []);
        });
      });
    });
    expect(errors).toEqual([]);
    expect(readFileSync(path.join(workspace, 'output/edge.js'), 'utf8')).not.toContain('node:crypto');
  } finally { rmSync(workspace, { recursive: true, force: true }); }
}, 10000);
