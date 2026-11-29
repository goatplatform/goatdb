import * as path from '@std/path';
import * as esbuild from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { getRepositoryPath } from '../base/git-root.ts';
import type { ReadonlyJSONObject } from '../base/interfaces.ts';
import { type StaticAssets, staticAssetsToJS } from './codec.ts';

/** Builds the system-assets map from current worker sources without writing. */
export async function buildSysAssetMap(): Promise<ReadonlyJSONObject> {
  const repoPath = await getRepositoryPath();
  const result = await esbuild.build({
    entryPoints: [
      {
        in: path.join(repoPath, 'base', 'json-log', 'json-log-worker-entry.ts'),
        out: 'json-log-worker',
      },
    ],
    // platform: 'node' keeps node: builtins (worker_threads, crypto, fs)
    // external so the bundle's runtime-guarded Node branches stay intact.
    // format: 'iife' keeps the bundle free of top-level CommonJS globals, so
    // the same bytes run as an ES module (Deno, browser) and as CJS (Node
    // worker eval via data URL).
    platform: 'node',
    format: 'iife',
    bundle: true,
    write: false,
    sourcemap: 'external',
    outdir: path.join(repoPath, 'system-assets'),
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
  for (
    const [name, file, type] of [
      ['bloom_filter.js', 'bloom_filter.js', 'text/javascript'],
      ['bloom-filter.wasm', 'bloom_filter.wasm', 'application/wasm'],
      ['bloom_filter.wasm.map', 'bloom_filter.wasm.map', 'application/json'],
    ] as const
  ) {
    assets['/system-assets/' + name] = {
      data: await readFile(
        path.join(repoPath, 'system-assets', file),
      ),
      contentType: type,
    };
  }
  return staticAssetsToJS(assets);
}

/** Rebuilds system-assets/assets.json from current worker sources. */
export async function buildSysAssets(): Promise<void> {
  const repoPath = await getRepositoryPath();
  await writeFile(
    path.join(repoPath, 'system-assets', 'assets.json'),
    JSON.stringify(await buildSysAssetMap()),
  );
}
