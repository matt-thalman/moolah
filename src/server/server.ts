import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppStatus } from '../core/api.ts';
import { createBackup, listBackups } from './backup.ts';
import { getSetting, setSetting } from './database.ts';
import type { Store } from './store.ts';

const RECOVERY_KEY_SAVED = 'recovery-key-saved-at';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

export interface ServerOptions {
  store: Store;
  port: number;
  /** Random per launch. Opening the launch link turns it into a session cookie. */
  token: string;
  dev: boolean;
  diskEncryption: () => AppStatus['diskEncryption'];
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const { store, port, token, dev } = options;
  const { db, key, folder } = store;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const cookieName = `finance-tracker-${port}`;

  // Request logging stays off because the launch link contains the session token.
  const app = Fastify({ logger: false });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    // Vite's development client needs inline scripts and a websocket.
    if (!dev) reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);

    // An unexpected Host means another site's domain was pointed at this computer.
    const { host, origin, cookie } = request.headers;
    if (!host || !hosts.has(host)) return reply.code(403).send({ error: 'Unexpected host' });

    // Cookies are shared between ports on localhost, so they cannot rule out other local sites.
    const readOnly = request.method === 'GET' || request.method === 'HEAD';
    if (origin ? origin !== `http://${host}` : !readOnly) {
      return reply.code(403).send({ error: 'Unexpected origin' });
    }

    const path = request.url.split('?')[0] ?? '';
    if (path.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      if (!matches(readCookie(cookie, cookieName), token)) {
        return reply.code(401).send({ error: 'Not signed in' });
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
      mode: dev ? 'development' : 'real',
      dataFolder: folder.root,
      backupFolder: folder.backups,
      recoveryKeySaved: getSetting(db, RECOVERY_KEY_SAVED) !== undefined,
      diskEncryption: options.diskEncryption(),
      backups: listBackups(folder),
    };
  });

  // POST rather than GET, so the origin check above always applies to it.
  app.post('/api/recovery-key', async () => ({ recoveryKey: key.toRecoveryKey() }));

  app.post('/api/recovery-key/saved', async (_request, reply) => {
    setSetting(db, RECOVERY_KEY_SAVED, new Date().toISOString());
    return reply.code(204).send();
  });

  app.post('/api/backups', async (_request, reply) => {
    await createBackup(db, key, folder);
    return reply.code(204).send();
  });

  if (dev) await serveWithVite(app);
  else
    await app.register(fastifyStatic, {
      root: fileURLToPath(new URL('../../dist', import.meta.url)),
    });

  return app;
}

async function serveWithVite(app: FastifyInstance): Promise<void> {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: { server: app.server } },
  });
  app.addHook('onClose', () => vite.close());
  app.setNotFoundHandler((request, reply) => {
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
