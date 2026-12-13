import type { FastifyInstance } from 'fastify';
import type { CategoryKind } from '../core/classify.ts';
import { addDays, localDay } from '../core/day.ts';
import {
  addCategory,
  decideTransfer,
  deleteRule,
  getCashFlow,
  getReview,
  saveRule,
  setCategory,
} from './cashFlow.ts';
import { getCategories, getRules } from './classification.ts';
import type { Store } from './store.ts';
import { listTransactions, type TransactionFilter } from './transactions.ts';

/** A transfer's other half can arrive this many days later, plus one for the bank to report it. */
const TRANSFER_DAYS = 5;

const text = { type: 'string', minLength: 1, maxLength: 200 };
const id = { type: 'integer' };
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const idParams = { type: 'object', required: ['id'], properties: { id } };

function object(properties: Record<string, object>) {
  return { type: 'object', required: Object.keys(properties), properties };
}

export function addCashFlowRoutes(app: FastifyInstance, { db }: Store): void {
  app.get<{ Querystring: TransactionFilter }>(
    '/api/transactions',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            search: { type: 'string', maxLength: 200 },
            accountId: id,
            category: text,
            flow: { enum: ['income', 'spending', 'transfer', 'investing', 'ignored'] },
            from: date,
            to: date,
            offset: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (request) => listTransactions(db, request.query),
  );

  app.post<{ Params: { id: number }; Body: { categoryId: string | null } }>(
    '/api/transactions/:id/category',
    {
      schema: {
        params: idParams,
        body: object({ categoryId: { type: ['string', 'null'], maxLength: 200 } }),
      },
    },
    async (request, reply) => {
      setCategory(db, request.params.id, request.body.categoryId);
      return reply.code(204).send();
    },
  );

  app.post<{ Body: { outId: number; inId: number; isTransfer: boolean } }>(
    '/api/transfers',
    { schema: { body: object({ outId: id, inId: id, isTransfer: { type: 'boolean' } }) } },
    async (request, reply) => {
      decideTransfer(db, request.body);
      return reply.code(204).send();
    },
  );

  app.get('/api/cash-flow', async () => getCashFlow(db, localDay(new Date()).slice(0, 7)));

  app.get('/api/review', async () => getReview(db, addDays(localDay(new Date()), -TRANSFER_DAYS)));

  app.get('/api/categories', async () => getCategories(db));

  app.post<{ Body: { name: string; kind: CategoryKind } }>(
    '/api/categories',
    {
      schema: { body: object({ name: text, kind: { enum: ['income', 'spending', 'transfer'] } }) },
    },
    async (request, reply) => {
      const { name, kind } = request.body;
      return reply.code(201).send({ id: addCategory(db, name, kind) });
    },
  );

  app.get('/api/rules', async () => getRules(db));

  app.post<{ Body: { text: string; categoryId: string } }>(
    '/api/rules',
    { schema: { body: object({ text, categoryId: text }) } },
    async (request, reply) => {
      saveRule(db, request.body.text, request.body.categoryId);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: number } }>(
    '/api/rules/:id/delete',
    { schema: { params: idParams } },
    async (request, reply) => {
      deleteRule(db, request.params.id);
      return reply.code(204).send();
    },
  );
}
