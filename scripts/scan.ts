/**
 * Blocks secrets and financial data files from entering the repo.
 * Scans everything Git would include, or the staged content with --staged.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { lintSource } from '@secretlint/core';
import { creator as recommendedRules } from '@secretlint/secretlint-rule-preset-recommend';
import { findSecrets, isForbiddenFile } from './rules.ts';

const staged = process.argv.includes('--staged');

function git(...args: string[]): Buffer {
  return execFileSync('git', args, { maxBuffer: 256 * 1024 * 1024 });
}

const listed = staged
  ? git('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR')
  : git('ls-files', '-z', '--cached', '--others', '--exclude-standard');

const files = listed
  .toString()
  .split('\0')
  .filter((path) => path && (staged || existsSync(path)));

const problems: string[] = [];

for (const path of files) {
  if (isForbiddenFile(path)) {
    problems.push(`${path}: this type of file can hold financial data or secrets`);
    continue;
  }
  // Staged content can differ from the file on disk, so read what would be committed.
  const bytes = staged ? git('show', `:${path}`) : readFileSync(path);
  if (bytes.includes(0)) continue;
  const content = bytes.toString('utf8');
  problems.push(...findSecrets(content).map((found) => `${path} ${found}`));

  const result = await lintSource({
    source: { filePath: path, content, contentType: 'text' },
    options: {
      maskSecrets: true,
      config: {
        rules: [{ id: '@secretlint/secretlint-rule-preset-recommend', rule: recommendedRules }],
      },
    },
  });
  problems.push(
    ...result.messages.map(
      (message) => `${path} line ${message.loc.start.line}: ${message.ruleId}`,
    ),
  );
}

if (problems.length > 0) {
  console.error('Blocked: possible secrets or financial data.\n');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files).`);
