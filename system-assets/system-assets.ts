import kEncodedSystemAssets from './assets.json' with {
  type: 'json',
};
import { staticAssetsFromJS } from './codec.ts';

export * from './codec.ts';

export const kStaticAssetsSystem = staticAssetsFromJS(kEncodedSystemAssets);
