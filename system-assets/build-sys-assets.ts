import * as path from '@std/path';
import * as esbuild from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { getRepositoryPath } from '../base/git-root.ts';
import { type StaticAssets, staticAssetsToJS } from './codec.ts';

/** Builds the system-assets map from current worker sources without writing. */
export async function buildSysAssetMap(
  repoPath?: string,
): Promise<StaticAssets> {
  const root = repoPath ?? await getRepositoryPath();
  const result = await esbuild.build({
    entryPoints: [
      {
        in: path.join(root, 'base', 'json-log', 'json-log-worker-entry.ts'),
        out: 'json-log-worker',
      },
    ],
    absWorkingDir: root,
    // platform: 'node' keeps node: builtins (worker_threads, crypto, fs)
    // external so the bundle's runtime-guarded Node branches stay intact.
    // format: 'iife' emits a plain script (no top-level imports/exports), so
    // the same bytes run everywhere: Node evals them as a classic script
    // (worker_threads { eval: true }), Deno/browser as an ES module.
    // Class-field emission is governed by the discovered tsconfig, not the API
    // target: the repo root tsconfig.json targets ES2020, which would silently
    // lower class fields. tsconfigRaw pins ES2022 semantics so fields stay native.
    target: 'es2022',
    tsconfigRaw: { compilerOptions: { target: 'ES2022' } },
    platform: 'node',
    format: 'iife',
    bundle: true,
    write: false,
    sourcemap: 'external',
    outdir: path.join(root, 'system-assets'),
    // minify: true,
    logOverride: {
      'empty-import-meta': 'silent',
    },
  });

  const assets: StaticAssets = {};
  for (const f of result.outputFiles) {
    assets['/system-assets/' + path.basename(f.path)] = {
      data: f.contents,
      contentType: f.path.endsWith('.map')
        ? 'application/json'
        : 'text/javascript',
    };
  }
  // Legacy key/file pair: the served URL uses a hyphen ('bloom-filter.wasm')
  // while the on-disk file is underscore-separated ('bloom_filter.wasm');
  // the hyphen is load-bearing (public asset URL) — do not align them.
  for (
    const [name, file, type] of [
      ['bloom_filter.js', 'bloom_filter.js', 'text/javascript'],
      ['bloom-filter.wasm', 'bloom_filter.wasm', 'application/wasm'],
      ['bloom_filter.wasm.map', 'bloom_filter.wasm.map', 'application/json'],
    ] as const
  ) {
    assets['/system-assets/' + name] = {
      data: await readFile(
        path.join(root, 'system-assets', file),
      ),
      contentType: type,
    };
  }
  return assets;
}

/** Rebuilds system-assets/assets.json from current worker sources. */
export async function buildSysAssets(): Promise<void> {
  const repoPath = await getRepositoryPath();
  await writeFile(
    path.join(repoPath, 'system-assets', 'assets.json'),
    JSON.stringify(staticAssetsToJS(await buildSysAssetMap(repoPath))),
  );
}
