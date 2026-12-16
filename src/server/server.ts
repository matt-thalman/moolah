import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { AppStatus } from '../core/api.ts';
import { addAccountRoutes } from './accountRoutes.ts';
import { createBackup, listBackups } from './backup.ts';
import { addCashFlowRoutes } from './cashFlowRoutes.ts';
import { countConnectionsUsed } from './connections.ts';
import { addImportRoutes } from './importRoutes.ts';
import { addInsightRoutes } from './insightRoutes.ts';
import { addNetWorthRoutes } from './netWorthRoutes.ts';
import { type PlaidEnvironment, plaidStatus } from './plaidSetup.ts';
import { confirmRecoveryKey, isRecoveryKeySaved } from './recoveryKey.ts';
import { SourceError } from './sourceError.ts';
import type { Store } from './store.ts';
import type { Syncer } from './sync.ts';
import { UserError } from './userError.ts';

/** Plaid Link has to be loaded from Plaid, and runs in a frame of its own. */
function contentSecurityPolicy(dev: boolean, plaidUrl: string): string {
  return [
    "default-src 'self'",
    // Vite's development client needs an inline script.
    `script-src 'self' https://cdn.plaid.com${dev ? " 'unsafe-inline'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    'frame-src https://cdn.plaid.com',
    `connect-src 'self' ${plaidUrl}`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

export interface ServerOptions {
  store: Store;
  port: number;
  /** Random per launch. Opening the launch link turns it into a session cookie. */
  token: string;
  mode: AppStatus['mode'];
  plaid: PlaidEnvironment;
  syncer: Syncer;
  diskEncryption: () => AppStatus['diskEncryption'];
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const { store, port, token, mode, plaid, syncer } = options;
  const dev = mode === 'development';
  const { db, key, folder } = store;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const policy = contentSecurityPolicy(dev, plaid.url);
  const cookieName = `finance-tracker-${port}`;

  // Request logging stays off because the launch link contains the session token.
  const app = Fastify({ logger: false });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', policy);

    // An unexpected Host means another site's domain was pointed at this computer.
    const { host, origin, cookie } = request.headers;
    if (!host || !hosts.has(host)) return reply.code(403).send({ error: 'Unexpected host' });

    // Cookies are shared between ports on localhost, so they cannot rule out other local sites.
    const readOnly = request.method === 'GET' || request.method === 'HEAD';
    if (origin ? origin !== `http://${host}` : !readOnly) {
      return reply.code(403).send({ error: 'Unexpected origin' });
    }

    // The router would also accept a whole address here, as sent to a proxy, and route it by its path.
    if (!request.url.startsWith('/')) return reply.code(400).send({ error: 'Unexpected address' });

    // The router decodes the path, so /%61pi/status runs /api/status. Check the route that will run,
    // and also the path as sent, so an API address with no route still needs a session.
    const sent = request.url.split('?')[0] ?? '';
    const routed = request.routeOptions.url ?? '';
    const isUnder = (prefix: string) => sent.startsWith(prefix) || routed.startsWith(prefix);
    if (isUnder('/api/')) {
      reply.header('Cache-Control', 'no-store');
      if (!matches(readCookie(cookie, cookieName), token)) {
        return reply.code(401).send({ error: 'Not signed in' });
      }
      if (mode === 'demo' && isUnder('/api/plaid/')) {
        return reply.code(400).send({ error: "The demo can't connect to Plaid." });
      }
    }
  });

  app.get<{ Querystring: { token?: string } }>('/launch', async (request, reply) => {
    if (!matches(request.query.token, token)) {
      return reply.code(401).send('This link has expired. Use the newest one from the terminal.');
    }
    return reply
      .header('Set-Cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`)
      .header('Cache-Control', 'no-store')
      .redirect('/');
  });

  app.get('/api/status', async (): Promise<AppStatus> => {
    return {
      mode,
      dataFolder: folder.root,
      backupFolder: folder.backups,
      recoveryKeySaved: isRecoveryKeySaved(db),
      diskEncryption: options.diskEncryption(),
      backups: listBackups(folder),
      plaid: plaidStatus(store),
      connectionsUsed: countConnectionsUsed(db),
    };
  });

  // POST rather than GET, so the origin check above always applies to it.
  app.post('/api/recovery-key', async () => ({ recoveryKey: key.toRecoveryKey() }));

  app.post('/api/recovery-key/saved', async (_request, reply) => {
    confirmRecoveryKey(db);
    return reply.code(204).send();
  });

  app.post('/api/backups', async (_request, reply) => {
    await createBackup(db, key, folder);
    return reply.code(204).send();
  });

  addAccountRoutes(app, store, syncer, plaid);
  addImportRoutes(app, store);
  addCashFlowRoutes(app, store);
  addNetWorthRoutes(app, store);
  addInsightRoutes(app, store, mode);

  app.setErrorHandler<FastifyError>((error, _request, reply) => {
    if (error instanceof UserError) return reply.code(400).send({ error: error.message });
    if (error instanceof SourceError) {
      return reply.code(502).send({ error: describePlaidProblem(error.code) });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: 'That request was not valid.' });
    }
    console.error(error);
    return reply.code(500).send({ error: 'Something went wrong. Check the terminal for details.' });
  });

  if (dev) await serveWithVite(app);
  else
    await app.register(fastifyStatic, {
      root: fileURLToPath(new URL('../../dist', import.meta.url)),
    });

  return app;
}

function describePlaidProblem(code: string): string {
  switch (code) {
    case 'UNREACHABLE':
      return "Plaid couldn't be reached. Check your internet connection and try again.";
    case 'TRIAL_CONNECTION_LIMIT':
      return "You've used every connection on Plaid's Trial plan. Removing one doesn't free it.";
    case 'INVALID_API_KEYS':
      return 'Plaid no longer accepts your keys. Enter the current ones in Settings.';
    case 'INVALID_PRODUCT':
    case 'PRODUCTS_NOT_ENABLED':
      return `Your Plaid account isn't set up for this yet (${code}). Check its dashboard.`;
    default:
      return `Plaid reported a problem (${code}). Try again in a few minutes.`;
  }
}

async function serveWithVite(app: FastifyInstance): Promise<void> {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: { server: app.server } },
  });
  app.addHook('onClose', () => vite.close());
  app.setNotFoundHandler((request, reply) => {
    // Vite writes to the raw response, which would otherwise miss the security headers.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    reply.hijack();
    vite.middlewares(request.raw, reply.raw, () => {
      reply.raw.statusCode = 404;
      reply.raw.end();
    });
  });
}

function readCookie(header: string | undefined, name: string): string | undefined {
  return header
    ?.split('; ')
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function matches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
