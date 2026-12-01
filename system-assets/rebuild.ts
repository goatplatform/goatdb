// Launcher: regenerates system-assets/assets.json from current worker sources.
// Canonical CI runs it under Deno (`deno task build`); it also runs under Node
// via `npm run build:sys-assets`.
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
// deno.json pins the same esbuild version for the Deno-resolved copy; it is
// not covered by the installed-copy guard above and could drift silently.
const denoEsbuildPin = require('../deno.json').imports.esbuild;
if (denoEsbuildPin !== `npm:esbuild@${expectedEsbuild}`) {
  throw new Error(
    `deno.json esbuild pin (${denoEsbuildPin}) diverges from package.json (${expectedEsbuild}); keep them in sync`,
  );
}

await buildSysAssets();
