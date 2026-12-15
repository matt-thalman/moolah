import type { FastifyInstance } from 'fastify';
import { TRANSACTION_SORTS, type Undoable } from '../core/api.ts';
import type { CategoryKind } from '../core/classify.ts';
import { addDays, localDay } from '../core/day.ts';
import {
  addCategory,
  decideTransfer,
  deleteRule,
  getCashFlow,
  getReview,
  getRuleReach,
  saveRule,
  setCategories,
  setCategory,
  type Undo,
} from './cashFlow.ts';
import { getCategories, getRules } from './classification.ts';
import type { Store } from './store.ts';
import { listTransactions, type TransactionFilter } from './transactions.ts';
import { UserError } from './userError.ts';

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
  // Only the latest change can be undone, because an earlier one may no longer fit.
  let latest: { undoId: number; undo: Undo } | undefined;
  let changes = 0;
  const keep = (undo: Undo): Undoable => {
    changes += 1;
    latest = { undoId: changes, undo };
    return { undoId: changes };
  };

  app.post<{ Body: Undoable }>(
    '/api/undo',
    { schema: { body: object({ undoId: id }) } },
    async (request, reply) => {
      if (latest?.undoId !== request.body.undoId) {
        throw new UserError("That can't be undone anymore, because something else changed since.");
      }
      latest.undo();
      latest = undefined;
      return reply.code(204).send();
    },
  );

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
            sort: { enum: TRANSACTION_SORTS },
            order: { enum: ['asc', 'desc'] },
            offset: { type: 'integer', minimum: 0 },
            ids: { type: 'string', pattern: '^\\d+(,\\d+){0,199}$' },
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
    async (request) => keep(setCategory(db, request.params.id, request.body.categoryId)),
  );

  app.post<{ Body: { changes: { id: number; categoryId: string }[] } }>(
    '/api/transactions/categories',
    {
      schema: {
        body: object({
          changes: {
            type: 'array',
            minItems: 1,
            maxItems: 500,
            items: object({ id, categoryId: text }),
          },
        }),
      },
    },
    async (request) => keep(setCategories(db, request.body.changes)),
  );

  app.post<{ Body: { outId: number; inId: number; isTransfer: boolean } }>(
    '/api/transfers',
    { schema: { body: object({ outId: id, inId: id, isTransfer: { type: 'boolean' } }) } },
    async (request) => keep(decideTransfer(db, request.body)),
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
    async (request) => {
      const { undo, changed } = saveRule(db, request.body.text, request.body.categoryId);
      return { ...keep(undo), changed };
    },
  );

  app.get<{ Querystring: { text: string; categoryId: string } }>(
    '/api/rules/reach',
    { schema: { querystring: object({ text, categoryId: text }) } },
    async (request) => getRuleReach(db, request.query.text, request.query.categoryId),
  );

  app.post<{ Params: { id: number } }>(
    '/api/rules/:id/delete',
    { schema: { params: idParams } },
    async (request, reply) => {
      deleteRule(db, request.params.id);
      // Undoing an earlier change could bring the rule back.
      latest = undefined;
      return reply.code(204).send();
    },
  );
}
