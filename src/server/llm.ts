/**
 * The only module that runs an LLM command, and the only one that knows each tool's options. Every
 * command runs without a shell, in a new empty folder that is deleted afterward, and gets the data on
 * stdin. Nothing it prints is logged or shown. See docs/insights.md.
 */

import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, extname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Schema } from '../core/insights/schema.ts';
import { readJson } from '../core/insights/schema.ts';
import type { CommandKind, CommandSettings, ProgramInfo } from '../core/insights/types.ts';

/** Most a command may print, so that a runaway one can't fill the memory. */
const MOST_OUTPUT = 5 * 1024 * 1024;
const VERSION_TIMEOUT_MS = 15_000;

/** What one call sends. */
export interface LlmRequest {
  /** The instructions alone, for a command that takes them apart from the data. */
  instructions: string;
  /** The data alone. */
  input: string;
  schema: Schema;
  /** Instructions, schema and data together, for every other command. */
  whole: string;
}

export interface LlmAnswer {
  json: unknown;
  /** What the run cost in US dollars, if the command reported it. */
  costUsd: number | null;
}

export type LlmProblem =
  | 'NOT_FOUND'
  | 'CMD_FILE'
  | 'SIGNED_OUT'
  | 'NO_MODEL'
  | 'TIMED_OUT'
  | 'CANCELLED'
  | 'EXIT'
  | 'LIMIT'
  | 'REFUSED'
  | 'NOT_JSON';

/** Carries a code and nothing the command printed, which could repeat the data. */
export class LlmError extends Error {
  readonly code: LlmProblem;
  readonly exitCode: number | null;

  constructor(code: LlmProblem, exitCode: number | null = null) {
    super(`The LLM command failed with ${code}`);
    this.code = code;
    this.exitCode = exitCode;
  }
}

const PROGRAMS: Record<Exclude<CommandKind, 'custom'>, string> = {
  claude: 'claude',
  copilot: 'copilot',
  ollama: 'ollama',
};

/** Such as "Claude Code (sonnet)", to show which command made a result. */
export function describeCommand(settings: CommandSettings): string {
  const model = settings.model ? ` (${settings.model})` : '';
  switch (settings.kind) {
    case 'claude':
      return `Claude Code${model}`;
    case 'copilot':
      return `GitHub Copilot${model}`;
    case 'ollama':
      return `Ollama${model}`;
    case 'custom':
      return `${basename(settings.program ?? 'Custom command')}${model}`;
  }
}

/** Sends one request and waits for the answer. Throws LlmError. */
export async function ask(
  settings: CommandSettings,
  request: LlmRequest,
  signal: AbortSignal,
): Promise<LlmAnswer> {
  const program = requireProgram(settings);
  const folder = mkdtempSync(join(tmpdir(), 'finance-tracker-insights-'));
  try {
    const run = { program, folder, signal, timeoutMs: settings.timeoutSeconds * 1000 };
    switch (settings.kind) {
      case 'claude': {
        const args = claudeArgs(settings, request);
        // Claude Code explains a failure in its JSON too, such as when it isn't signed in.
        const { stdout, code } = await runCommand({ ...run, args, stdin: request.input }, true);
        return readClaude(stdout, code);
      }
      case 'copilot':
        return await askOverAcp(
          { ...run, args: copilotArgs(settings), env: { COPILOT_HOME: join(folder, 'home') } },
          request.whole,
        );
      case 'ollama': {
        if (!settings.model) throw new LlmError('NO_MODEL');
        const args = ['run', settings.model, '--format', 'json'];
        return readPlain(await runCommand({ ...run, args, stdin: request.whole }));
      }
      case 'custom': {
        const args = settings.arguments.map((argument) =>
          argument.replaceAll('{model}', settings.model ?? ''),
        );
        return readPlain(await runCommand({ ...run, args, stdin: request.whole }));
      }
    }
  } finally {
    // A program that just ended can still hold a file open for a moment on Windows.
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** Every option is chosen so that Claude Code has no tools and keeps no copy. */
export function claudeArgs(settings: CommandSettings, request: LlmRequest): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(request.schema),
    '--system-prompt',
    request.instructions,
    '--tools',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    ...(settings.model ? ['--model', settings.model] : []),
    ...(settings.budgetCents === null
      ? []
      : ['--max-budget-usd', (settings.budgetCents / 100).toFixed(2)]),
  ];
}

/**
 * Copilot ignores stdin with `-p`, so it runs as an Agent Client Protocol server, which takes the
 * prompt on stdin. Its home folder is temporary, because it keeps every session forever.
 */
export function copilotArgs(settings: CommandSettings): string[] {
  return [
    '--acp',
    '--available-tools=',
    '--deny-tool=shell',
    '--deny-tool=write',
    '--deny-tool=read',
    '--deny-tool=memory',
    '--disable-builtin-mcps',
    '--no-custom-instructions',
    '--no-ask-user',
    '--sync-session=off',
    '--log-level',
    'none',
    '--disable-client-telemetry',
    ...(settings.model ? ['--model', settings.model] : []),
    ...(settings.maxAiCredits === null ? [] : ['--max-ai-credits', String(settings.maxAiCredits)]),
  ];
}

/**
 * Reads Claude Code's JSON, which holds the answer and what it cost. Only its codes are used when it
 * fails, never its words.
 */
export function readClaude(stdout: string, exitCode: number | null = 0): LlmAnswer {
  let envelope: unknown;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    envelope = undefined;
  }
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    throw exitCode === 0 ? new LlmError('NOT_JSON') : new LlmError('EXIT', exitCode);
  }
  return readEnvelope(envelope as Record<string, unknown>, exitCode);
}

function readEnvelope(envelope: Record<string, unknown>, exitCode: number | null): LlmAnswer {
  if (envelope.subtype === 'error_max_budget_usd') throw new LlmError('LIMIT');
  if (envelope.api_error_status === 401 || envelope.api_error_status === 403) {
    throw new LlmError('SIGNED_OUT');
  }
  if (exitCode !== 0) throw new LlmError('EXIT', exitCode);
  if (envelope.is_error === true || envelope.subtype !== 'success') throw new LlmError('REFUSED');
  const costUsd = typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null;
  if (envelope.structured_output !== undefined)
    return { json: envelope.structured_output, costUsd };
  return { json: readAnswer(String(envelope.result ?? '')), costUsd };
}

function readPlain(stdout: string): LlmAnswer {
  return { json: readAnswer(stdout), costUsd: null };
}

function readAnswer(text: string): unknown {
  try {
    return readJson(text);
  } catch {
    throw new LlmError('NOT_JSON');
  }
}

interface Run {
  program: string;
  args: string[];
  folder: string;
  signal: AbortSignal;
  timeoutMs: number;
  env?: Record<string, string>;
}

/** Runs a program to the end, giving it `stdin` and returning what it printed. */
export function runCommand(run: Run & { stdin: string }): Promise<string>;
/** With `anyExit`, also returns what a program that failed printed, and its exit code. */
export function runCommand(
  run: Run & { stdin: string },
  anyExit: true,
): Promise<{ stdout: string; code: number | null }>;
export function runCommand(
  run: Run & { stdin: string },
  anyExit = false,
): Promise<string | { stdout: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = start(run);
    let stdout = '';
    let size = 0;
    const stop = watch(child, run, reject);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      size += chunk.length;
      if (size > MOST_OUTPUT) stop(new LlmError('NOT_JSON'));
      else stdout += chunk;
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(run.stdin);
    child.on('close', (code) => {
      if (stop.done) return;
      stop.done = true;
      if (anyExit) resolve({ stdout, code });
      else if (code === 0) resolve(stdout);
      else reject(new LlmError('EXIT', code));
    });
  });
}

/** A JSON-RPC message, as the Agent Client Protocol sends them. */
interface RpcMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number };
}

/** Asks one question over the Agent Client Protocol, refusing every tool it asks to use. */
export function askOverAcp(run: Run, prompt: string): Promise<LlmAnswer> {
  return new Promise((resolve, reject) => {
    const child = start(run);
    const stop = watch(child, run, reject);
    const waiting = new Map<number, (message: RpcMessage) => void>();
    let next = 1;
    let text = '';
    const send = (message: RpcMessage) =>
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    const call = (method: string, params: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((done, fail) => {
        const id = next++;
        waiting.set(id, (message) =>
          message.error
            ? fail(new LlmError('REFUSED', message.error.code ?? null))
            : done(message.result ?? {}),
        );
        send({ id, method, params });
      });

    child.stdin?.on('error', () => {});
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        let message: RpcMessage;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (message.id !== undefined && !message.method) {
          waiting.get(message.id)?.(message);
          waiting.delete(message.id);
        } else if (message.method === 'session/update') {
          const update = message.params?.update as {
            sessionUpdate?: string;
            content?: { type?: string; text?: string };
          };
          if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
            text += update.content.text ?? '';
            if (text.length > MOST_OUTPUT) stop(new LlmError('NOT_JSON'));
          }
        } else if (message.id !== undefined) {
          // Permission to use a tool, or to read or write a file: always no.
          if (message.method === 'session/request_permission') {
            send({ id: message.id, result: { outcome: { outcome: 'cancelled' } } });
          } else {
            send({ id: message.id, error: { code: -32601 } });
          }
        }
      });
    }
    child.on('close', (code) => {
      if (stop.done) return;
      stop(new LlmError('EXIT', code));
    });

    const converse = async () => {
      await call('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
      const session = await call('session/new', { cwd: run.folder, mcpServers: [] });
      const result = await call('session/prompt', {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: prompt }],
      });
      if (result.stopReason !== 'end_turn') throw new LlmError('REFUSED');
      return { json: readAnswer(text), costUsd: null };
    };
    converse().then(
      (answer) => {
        if (stop.done) return;
        stop.done = true;
        clearTimeout(stop.timer);
        child.stdin?.end();
        kill(child);
        resolve(answer);
      },
      (error) => stop(error instanceof LlmError ? error : new LlmError('REFUSED')),
    );
  });
}

function start(run: Run): ChildProcess {
  return spawn(run.program, run.args, {
    cwd: run.folder,
    env: { ...process.env, ...run.env },
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
}

type Stop = ((error: LlmError) => void) & { done: boolean; timer?: NodeJS.Timeout };

/** Ends the run on a timeout, a cancel or a failure to start, rejecting with the reason. */
function watch(child: ChildProcess, run: Run, reject: (error: LlmError) => void): Stop {
  const stop = ((error: LlmError) => {
    if (stop.done) return;
    stop.done = true;
    clearTimeout(stop.timer);
    run.signal.removeEventListener('abort', onAbort);
    kill(child);
    reject(error);
  }) as Stop;
  stop.done = false;
  const onAbort = () => stop(new LlmError('CANCELLED'));
  if (run.signal.aborted) queueMicrotask(onAbort);
  run.signal.addEventListener('abort', onAbort, { once: true });
  stop.timer = setTimeout(() => stop(new LlmError('TIMED_OUT')), run.timeoutMs);
  child.on('error', (error: NodeJS.ErrnoException) =>
    stop(new LlmError(error.code === 'ENOENT' ? 'NOT_FOUND' : 'EXIT')),
  );
  child.on('close', () => {
    clearTimeout(stop.timer);
    run.signal.removeEventListener('abort', onAbort);
  });
  return stop;
}

/** Ends the program and anything it started. */
function kill(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {});
  } else {
    child.kill('SIGTERM');
  }
}

/** The program to run, as a full path. Throws LlmError. */
export function requireProgram(settings: Pick<CommandSettings, 'kind' | 'program'>): string {
  const name =
    settings.program?.trim() || (settings.kind === 'custom' ? '' : PROGRAMS[settings.kind]);
  if (!name) throw new LlmError('NOT_FOUND');
  const found = findProgram(name);
  if (!found) throw new LlmError('NOT_FOUND');
  // Node won't start these without a shell, and the app never uses one.
  if (['.cmd', '.bat'].includes(extname(found).toLowerCase())) throw new LlmError('CMD_FILE');
  return found;
}

/** Looks for a program by path, or by name on PATH, as the operating system would. */
export function findProgram(name: string): string | undefined {
  const isWindows = process.platform === 'win32';
  const extensions = isWindows
    ? [
        '',
        ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean),
      ]
    : [''];
  const isFile = (path: string) => {
    try {
      return existsSync(path) && statSync(path).isFile();
    } catch {
      return false;
    }
  };
  const tryIn = (base: string) =>
    extensions
      // On Windows a file with no extension, such as a shell script, can't be started.
      .filter((extension) => !isWindows || extension || extname(base))
      .map((extension) => base + extension)
      .find(isFile);
  if (isAbsolute(name) || name.includes('/') || name.includes('\\')) return tryIn(name);
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!folder) continue;
    const found = tryIn(join(folder, name));
    if (found) return found;
  }
  return undefined;
}

/** Looks for Claude Code, GitHub Copilot and Ollama, and lists Ollama's models. */
export async function findPrograms(): Promise<ProgramInfo[]> {
  return Promise.all(
    (Object.keys(PROGRAMS) as ProgramInfo['kind'][]).map(async (kind) => {
      const path = findProgram(PROGRAMS[kind]) ?? null;
      const usable = path && !['.cmd', '.bat'].includes(extname(path).toLowerCase()) ? path : null;
      const version = usable ? await versionOf(usable) : null;
      const models = usable && kind === 'ollama' ? await ollamaModels(usable) : [];
      return { kind, path, version, models };
    }),
  );
}

function output(program: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: VERSION_TIMEOUT_MS, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : stdout),
    );
  });
}

async function versionOf(program: string): Promise<string | null> {
  const text = await output(program, ['--version']);
  return text?.match(/\d+\.\d+[\w.-]*/)?.[0]?.replace(/\.$/, '') ?? null;
}

async function ollamaModels(program: string): Promise<string[]> {
  const text = await output(program, ['list']);
  return (text ?? '')
    .split('\n')
    .slice(1)
    .map((line) => line.split(/\s+/)[0] ?? '')
    .filter(Boolean);
}
