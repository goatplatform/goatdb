// Launcher: regenerates system-assets/assets.json from current worker sources.
// Node-only: run `npm run build:sys-assets`.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';
import { buildSysAssets } from './build-sys-assets.ts';

const require = createRequire(import.meta.url);
// Single source of truth for the esbuild version (package.json also drives
// the npm install). The committed artifact's bytes depend on the exact
// esbuild output, so fail loudly instead of silently emitting different bytes.
const expectedEsbuild = require('../package.json').dependencies.esbuild;
if (esbuild.version !== expectedEsbuild) {
  throw new Error(
    `esbuild version mismatch: expected ${expectedEsbuild}, got ${esbuild.version} (run 'npm install')`,
  );
}

await buildSysAssets();
