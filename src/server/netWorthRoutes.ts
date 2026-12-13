import type { FastifyInstance } from 'fastify';
import type { AssetKind } from '../core/api.ts';
import { localDay } from '../core/day.ts';
import type { Balance } from '../core/netWorth.ts';
import { getInvestments } from './holdings.ts';
import {
  addAsset,
  enterBalance,
  getNetWorth,
  getNetWorthItem,
  removeAsset,
  removeBalance,
  setIncluded,
} from './netWorth.ts';
import type { Store } from './store.ts';

const date = { type: 'string', maxLength: 10 };
// Far beyond any real balance, and small enough to add up exactly.
const cents = { type: 'integer', minimum: -1e13, maximum: 1e13 };
const itemParams = object({ id: { type: 'string', pattern: '^(account|asset)-\\d{1,15}$' } });
const numericParams = object({ id: { type: 'integer' } });

function object(properties: Record<string, object>) {
  return { type: 'object', required: Object.keys(properties), properties };
}

export function addNetWorthRoutes(app: FastifyInstance, { db }: Store): void {
  const today = () => localDay(new Date());

  app.get<{ Querystring: { days?: number } }>(
    '/api/net-worth',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { days: { type: 'integer', minimum: 1, maximum: 36_500 } },
        },
      },
    },
    async (request) => getNetWorth(db, today(), request.query.days ?? null),
  );

  app.get<{ Params: { id: string } }>(
    '/api/net-worth/items/:id',
    { schema: { params: itemParams } },
    async (request) => getNetWorthItem(db, request.params.id),
  );

  app.post<{ Params: { id: string }; Body: Balance }>(
    '/api/net-worth/items/:id/balances',
    { schema: { params: itemParams, body: object({ date, cents }) } },
    async (request, reply) => {
      enterBalance(db, request.params.id, request.body, today());
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: string }; Body: { date: string } }>(
    '/api/net-worth/items/:id/balances/delete',
    { schema: { params: itemParams, body: object({ date }) } },
    async (request, reply) => {
      removeBalance(db, request.params.id, request.body.date);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: number }; Body: { included: boolean } }>(
    '/api/accounts/:id/included',
    { schema: { params: numericParams, body: object({ included: { type: 'boolean' } }) } },
    async (request, reply) => {
      setIncluded(db, request.params.id, request.body.included);
      return reply.code(204).send();
    },
  );

  app.post<{ Body: { name: string; kind: AssetKind } & Balance }>(
    '/api/assets',
    {
      schema: {
        body: object({
          name: { type: 'string', minLength: 1, maxLength: 200 },
          kind: { enum: ['property', 'vehicle', 'other', 'debt'] },
          date,
          cents,
        }),
      },
    },
    async (request, reply) => reply.code(201).send({ id: addAsset(db, request.body, today()) }),
  );

  app.post<{ Params: { id: number } }>(
    '/api/assets/:id/delete',
    { schema: { params: numericParams } },
    async (request, reply) => {
      removeAsset(db, request.params.id);
      return reply.code(204).send();
    },
  );

  app.get('/api/investments', async () => getInvestments(db));
}
