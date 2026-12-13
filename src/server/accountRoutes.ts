import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createBackup } from './backup.ts';
import {
  addConnection,
  deleteHistory,
  disconnect,
  getAccessToken,
  getConnections,
  isConnected,
  listConnections,
} from './connections.ts';
import { getSetting, setSetting } from './database.ts';
import type { PlaidKeys, PlaidSource } from './plaid.ts';
import { type PlaidEnvironment, plaidSource, savePlaidKeys } from './plaidSetup.ts';
import { getStatementPeriod } from './statement.ts';
import type { Store } from './store.ts';
import type { Syncer } from './sync.ts';
import { UserError } from './userError.ts';

const PLAID_USER_ID = 'plaid-user-id';

const text = { type: 'string', minLength: 1, maxLength: 500 };
const nullableText = { type: ['string', 'null'], maxLength: 500 };
const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer' } },
};

export function addAccountRoutes(
  app: FastifyInstance,
  store: Store,
  syncer: Syncer,
  plaid: PlaidEnvironment,
): void {
  const { db, key, folder } = store;

  const requirePlaid = (): PlaidSource => {
    const source = plaidSource(store, plaid);
    if (!source) throw new UserError('Add your Plaid keys in Settings first.');
    return source;
  };

  app.post<{ Body: PlaidKeys }>(
    '/api/plaid/keys',
    {
      schema: {
        body: {
          type: 'object',
          required: ['clientId', 'secret'],
          properties: { clientId: text, secret: text },
        },
      },
    },
    async (request, reply) => {
      const { clientId, secret } = request.body;
      await savePlaidKeys(store, plaid, { clientId: clientId.trim(), secret: secret.trim() });
      return reply.code(204).send();
    },
  );

  app.post<{ Body: { connectionId?: number; chooseAccounts?: boolean } }>(
    '/api/plaid/link-token',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            connectionId: { type: 'integer' },
            chooseAccounts: { type: 'boolean' },
          },
        },
      },
    },
    async (request) => {
      const source = requirePlaid();
      const { connectionId, chooseAccounts } = request.body;
      const accessToken =
        connectionId === undefined ? undefined : getAccessToken(db, key, connectionId);
      if (connectionId !== undefined && !accessToken) {
        throw new UserError('That connection no longer exists.');
      }
      // Plaid needs an id for the user, so it gets a random one that identifies nobody.
      let userId = getSetting(db, PLAID_USER_ID);
      if (!userId) {
        userId = randomUUID();
        setSetting(db, PLAID_USER_ID, userId);
      }
      return { linkToken: await source.createLinkToken(userId, accessToken, chooseAccounts) };
    },
  );

  app.get('/api/connections', async () => listConnections(db, (id) => syncer.isSyncing(id)));

  app.post<{
    Body: {
      publicToken: string;
      institution: { id: string | null; name: string };
      accounts: { name: string; mask: string | null }[];
    };
  }>(
    '/api/connections',
    {
      schema: {
        body: {
          type: 'object',
          required: ['publicToken', 'institution', 'accounts'],
          properties: {
            publicToken: text,
            institution: {
              type: 'object',
              required: ['id', 'name'],
              properties: { id: nullableText, name: text },
            },
            accounts: {
              type: 'array',
              maxItems: 200,
              items: {
                type: 'object',
                required: ['name', 'mask'],
                properties: { name: text, mask: nullableText },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { publicToken, institution, accounts } = request.body;
      const source = requirePlaid();
      // Checked before the exchange, which is what makes the new connection permanent.
      if (isConnected(db, institution.id, accounts)) {
        throw new UserError(
          `${institution.name} is already connected with one of these accounts, so it wasn't added again.`,
        );
      }
      const exchanged = await source.exchangePublicToken(publicToken);
      const id = addConnection(db, key, { ...exchanged, institution });
      void syncer.sync(id);
      try {
        // The access token cannot be recovered if it is lost.
        await createBackup(db, key, folder);
      } catch (error) {
        console.error('The backup after connecting an account failed:', error);
      }
      return reply.code(201).send({ id });
    },
  );

  app.post<{ Params: { id: number } }>(
    '/api/connections/:id/sync',
    { schema: { params: idParams } },
    async (request, reply) => {
      requirePlaid();
      if (!getConnections(db).some(({ id }) => id === request.params.id)) {
        throw new UserError('That connection no longer exists.');
      }
      void syncer.sync(request.params.id);
      return reply.code(202).send();
    },
  );

  app.post<{ Params: { id: number } }>(
    '/api/connections/:id/download-again',
    { schema: { params: idParams } },
    async (request) => {
      requirePlaid();
      if (!getConnections(db).some(({ id }) => id === request.params.id)) {
        throw new UserError('That connection no longer exists.');
      }
      return syncer.downloadAgain(request.params.id);
    },
  );

  app.post<{ Params: { id: number }; Body: { keepHistory: boolean } }>(
    '/api/connections/:id/remove',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['keepHistory'],
          properties: { keepHistory: { type: 'boolean' } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      // Neither the access token nor the history can be downloaded again.
      await createBackup(db, key, folder);
      const accessToken = getAccessToken(db, key, id);
      if (accessToken) {
        await requirePlaid().removeConnection(accessToken);
        disconnect(db, id);
      }
      if (!request.body.keepHistory) deleteHistory(db, id);
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { id: number }; Querystring: { from: string; to: string } }>(
    '/api/accounts/:id/statement',
    {
      schema: {
        params: idParams,
        querystring: {
          type: 'object',
          required: ['from', 'to'],
          properties: { from: text, to: text },
        },
      },
    },
    async (request) =>
      getStatementPeriod(db, request.params.id, request.query.from, request.query.to),
  );
}
