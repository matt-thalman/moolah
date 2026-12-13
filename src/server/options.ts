import { parseArgs } from 'node:util';
import type { AppStatus } from '../core/api.ts';
import { defaultDataFolder } from './dataFolder.ts';
import { UserError } from './userError.ts';

const DEFAULT_PORT = 4783;

export interface Options {
  mode: AppStatus['mode'];
  /** Not used by the demo, which makes a temporary one. */
  dataFolder: string;
  port: number;
  openBrowser: boolean;
  arguments: string[];
}

export function readOptions(args = process.argv.slice(2)): Options {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dev: { type: 'boolean', default: false },
      demo: { type: 'boolean', default: false },
      'data-folder': { type: 'string' },
      port: { type: 'string', default: String(DEFAULT_PORT) },
      'no-open': { type: 'boolean', default: false },
    },
  });
  if (values.demo && (values.dev || values['data-folder'])) {
    throw new UserError('The demo uses its own temporary data folder, so leave out other folders.');
  }
  return {
    mode: values.demo ? 'demo' : values.dev ? 'development' : 'real',
    dataFolder: values['data-folder'] ?? defaultDataFolder(values.dev),
    port: Number(values.port),
    openBrowser: !values['no-open'],
    arguments: positionals,
  };
}
