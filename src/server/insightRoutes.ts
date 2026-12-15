import type { FastifyInstance } from 'fastify';
import type { AppStatus } from '../core/api.ts';
import {
  COMMAND_KINDS,
  type Decision,
  INSIGHT_KINDS,
  type InsightKind,
} from '../core/insights/types.ts';
import { Insights, readSettings, type SettingsInput, saveSettings } from './insights.ts';
import { findPrograms } from './llm.ts';
import type { Store } from './store.ts';

const id = { type: 'integer' };
const idParams = { type: 'object', required: ['id'], properties: { id } };
const nullable = (type: string, more: object = {}) => ({ type: [type, 'null'], ...more });

const command = {
  kind: { enum: [...COMMAND_KINDS] },
  program: nullable('string', { maxLength: 1000 }),
  model: nullable('string', { maxLength: 200 }),
  budgetCents: nullable('integer'),
  maxAiCredits: nullable('integer'),
  arguments: { type: 'array', maxItems: 40, items: { type: 'string', maxLength: 1000 } },
  timeoutSeconds: { type: 'integer' },
};
const commandSchema = { type: 'object', required: Object.keys(command), properties: command };
const settingsSchema = {
  type: 'object',
  required: [...Object.keys(command), 'enabled'],
  properties: { ...command, enabled: { type: 'boolean' }, agree: { type: 'boolean' } },
};
const runSchema = {
  type: 'object',
  required: ['kind', 'subject'],
  properties: {
    kind: { enum: [...INSIGHT_KINDS] },
    subject: nullable('string', { maxLength: 500 }),
  },
};

export function addInsightRoutes(
  app: FastifyInstance,
  { db }: Store,
  mode: AppStatus['mode'],
): void {
  const insights = new Insights(db, mode);
  app.addHook('onClose', async () => insights.stop());

  app.get('/api/insights', async () => insights.overview());

  app.get<{ Params: { id: number } }>(
    '/api/insights/:id',
    { schema: { params: idParams } },
    async (request) => insights.get(request.params.id),
  );

  app.get('/api/insights/settings', async () => readSettings(db, mode));

  app.post<{ Body: SettingsInput }>(
    '/api/insights/settings',
    { schema: { body: settingsSchema } },
    async (request) => saveSettings(db, mode, request.body),
  );

  // A POST, because it starts programs.
  app.post('/api/insights/programs', async () => findPrograms());

  app.post<{ Body: SettingsInput }>(
    '/api/insights/test',
    { schema: { body: commandSchema } },
    async (request) => insights.test(request.body),
  );

  // A POST, because it returns your data in the form that would leave this computer.
  app.post<{ Body: { kind: InsightKind; subject: string | null } }>(
    '/api/insights/preview',
    { schema: { body: runSchema } },
    async (request) => insights.preview(request.body.kind, request.body.subject),
  );

  app.post<{ Body: { kind: InsightKind; subject: string | null } }>(
    '/api/insights/run',
    { schema: { body: runSchema } },
    async (request, reply) =>
      reply.code(202).send({ id: insights.start(request.body.kind, request.body.subject) }),
  );

  app.post<{ Params: { id: number } }>(
    '/api/insights/:id/cancel',
    { schema: { params: idParams } },
    async (request, reply) => {
      insights.cancel(request.params.id);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: number }; Body: { keys: string[]; decision: Decision | null } }>(
    '/api/insights/:id/decide',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['keys', 'decision'],
          properties: {
            keys: { type: 'array', maxItems: 500, items: { type: 'string', maxLength: 200 } },
            decision: { enum: ['accepted', 'rejected', null] },
          },
        },
      },
    },
    async (request, reply) => {
      insights.decide(request.params.id, request.body.keys, request.body.decision);
      return reply.code(204).send();
    },
  );
}
