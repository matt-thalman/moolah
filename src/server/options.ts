import { parseArgs } from 'node:util';
import { defaultDataFolder } from './dataFolder.ts';

const DEFAULT_PORT = 4783;

export interface Options {
  dev: boolean;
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
      'data-folder': { type: 'string' },
      port: { type: 'string', default: String(DEFAULT_PORT) },
      'no-open': { type: 'boolean', default: false },
    },
  });
  return {
    dev: values.dev,
    dataFolder: values['data-folder'] ?? defaultDataFolder(values.dev),
    port: Number(values.port),
    openBrowser: !values['no-open'],
    arguments: positionals,
  };
}
