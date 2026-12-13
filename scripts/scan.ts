/**
 * Blocks secrets and financial data files from entering the repo.
 * Scans everything Git would include, the staged content with --staged, or every version of every
 * file and all commit messages with --history.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { lintSource } from '@secretlint/core';
import { creator as recommendedRules } from '@secretlint/secretlint-rule-preset-recommend';
import { findSecrets, isForbiddenFile } from './rules.ts';

const MAX_OUTPUT = 256 * 1024 * 1024;

interface Item {
  path: string;
  read: () => Buffer;
}

function git(...args: string[]): Buffer {
  return execFileSync('git', args, { maxBuffer: MAX_OUTPUT });
}

/** Reads many versions at once, because starting Git for each one is slow. */
function readVersions(ids: string[]): Map<string, Buffer> {
  const output = execFileSync('git', ['cat-file', '--batch'], {
    input: ids.join('\n'),
    maxBuffer: MAX_OUTPUT,
  });
  const contents = new Map<string, Buffer>();
  for (let start = 0; start < output.length; ) {
    const headerEnd = output.indexOf('\n', start);
    const [id = '', , size] = output.toString('utf8', start, headerEnd).split(' ');
    const end = headerEnd + 1 + Number(size);
    contents.set(id, output.subarray(headerEnd + 1, end));
    start = end + 1;
  }
  return contents;
}

const paths = (output: Buffer) => output.toString().split('\0').filter(Boolean);

function currentFiles(): Item[] {
  return paths(git('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
    .filter((path) => existsSync(path))
    .map((path) => ({ path, read: () => readFileSync(path) }));
}

/** Staged content can differ from the file on disk, so this reads what would be committed. */
function stagedFiles(): Item[] {
  return paths(git('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR')).map((path) => ({
    path,
    read: () => git('show', `:${path}`),
  }));
}

function history(): Item[] {
  if (git('rev-parse', '--is-shallow-repository').toString().trim() === 'true') {
    console.error(
      'This copy of the repo has only part of the history. Run "git fetch --unshallow".',
    );
    process.exit(1);
  }
  const versions = new Map<string, { id: string; path: string }>();
  const changes = git('log', '--all', '-m', '--raw', '--no-abbrev', '--no-renames', '--format=')
    .toString()
    .split('\n');
  for (const change of changes) {
    const [, id, path] = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AMT]\t(.+)$/.exec(change) ?? [];
    if (!id || !path) continue;
    versions.set(`${id} ${path}`, { id, path });
  }
  const contents = readVersions([...new Set([...versions.values()].map(({ id }) => id))]);
  return [
    ...[...versions.values()].map(({ id, path }) => ({
      path: `${path} (version ${id.slice(0, 7)})`,
      read: () => contents.get(id) as Buffer,
    })),
    { path: 'commit messages', read: () => git('log', '--all', '--format=%B') },
  ];
}

async function findProblems({ path, read }: Item): Promise<string[]> {
  if (isForbiddenFile(path.replace(/ \(version \w+\)$/, ''))) {
    return [`${path}: this type of file can hold financial data or secrets`];
  }
  const bytes = read();
  if (bytes.includes(0)) return [];
  const content = bytes.toString('utf8');
  const result = await lintSource({
    source: { filePath: path, content, contentType: 'text' },
    options: {
      maskSecrets: true,
      config: {
        rules: [{ id: '@secretlint/secretlint-rule-preset-recommend', rule: recommendedRules }],
      },
    },
  });
  return [
    ...findSecrets(content).map((found) => `${path} ${found}`),
    ...result.messages.map(
      (message) => `${path} line ${message.loc.start.line}: ${message.ruleId}`,
    ),
  ];
}

const items = process.argv.includes('--history')
  ? history()
  : process.argv.includes('--staged')
    ? stagedFiles()
    : currentFiles();
const problems: string[] = [];
for (const item of items) problems.push(...(await findProblems(item)));

if (problems.length > 0) {
  console.error('Blocked: possible secrets or financial data.\n');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`Secret scan passed (${items.length} files).`);
