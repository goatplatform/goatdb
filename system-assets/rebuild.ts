// Launcher: regenerates system-assets/assets.json from current worker sources.
// Node-only: run `npm run build:sys-assets`.
import { buildSysAssets } from './build-sys-assets.ts';

await buildSysAssets();
