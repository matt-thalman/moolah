import type { FastifyInstance } from 'fastify';
import type { ReadingOptions } from '../core/api.ts';
import { createBackup } from './backup.ts';
import { combineAccounts } from './combineAccounts.ts';
import { addImport, listImports, previewImport, undoImport } from './imports.ts';
import type { Store } from './store.ts';

/** Years of transactions fit in far less. */
const MOST_BYTES = 10 * 1024 * 1024;

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } };
const column = { type: ['integer', 'null'], minimum: 0 };
const fileProperties = {
  text: { type: 'string', minLength: 1 },
  columns: {
    type: 'object',
    required: [
      'date',
      'authorizedDate',
      'description',
      'amount',
      'moneyOut',
      'moneyIn',
      'direction',
      'category',
    ],
    properties: {
      date: column,
      authorizedDate: column,
      description: column,
      amount: column,
      moneyOut: column,
      moneyIn: column,
      direction: column,
      category: column,
    },
  },
  reversed: { type: 'boolean' },
};

export function addImportRoutes(app: FastifyInstance, { db, key, folder }: Store): void {
  app.post<{ Params: { id: number }; Body: { text: string } & ReadingOptions }>(
    '/api/accounts/:id/import/preview',
    {
      bodyLimit: MOST_BYTES,
      schema: {
        params: idParams,
        body: { type: 'object', required: ['text'], properties: fileProperties },
      },
    },
    async (request) => {
      const { text, ...options } = request.body;
      return previewImport(db, request.params.id, text, options);
    },
  );

  app.post<{
    Params: { id: number };
    Body: { name: string; text: string; lines: number[] } & ReadingOptions;
  }>(
    '/api/accounts/:id/import',
    {
      bodyLimit: MOST_BYTES,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['name', 'text', 'lines'],
          properties: {
            ...fileProperties,
            name: { type: 'string', maxLength: 500 },
            lines: { type: 'array', items: { type: 'integer' } },
          },
        },
      },
    },
    async (request, reply) => {
      const { name, text, lines, ...options } = request.body;
      const added = addImport(db, request.params.id, { name, text, lines }, options);
      return reply.code(201).send({ added });
    },
  );

  app.get('/api/imports', async () => listImports(db));

  app.post<{ Params: { id: number } }>(
    '/api/imports/:id/undo',
    { schema: { params: idParams } },
    async (request, reply) => {
      // Importing the file again doesn't bring back the categories chosen for its transactions.
      await createBackup(db, key, folder);
      undoImport(db, request.params.id);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: number }; Body: { intoId: number } }>(
    '/api/accounts/:id/combine',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['intoId'],
          properties: { intoId: { type: 'integer' } },
        },
      },
    },
    async (request, reply) => {
      await createBackup(db, key, folder);
      combineAccounts(db, request.params.id, request.body.intoId);
      return reply.code(204).send();
    },
  );
}
