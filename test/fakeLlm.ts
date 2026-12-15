/**
 * A stand-in for an LLM command, so that tests never run a real one. Run it as
 * `node test/fakeLlm.ts <mode>`. It reads the prompt on stdin and answers from the input it finds.
 *
 * Modes: `answer` answers well; `made-up` writes a dollar amount of its own; `bad-once` sends
 * something that isn't JSON until it's asked again; `slow` never answers; `fail` exits with code 3;
 * `acp` answers over the Agent Client Protocol, as GitHub Copilot does, after asking to use a tool.
 *
 * With FAKE_LLM_RECORD set to a file, it writes its arguments, folder and prompt there.
 */

import { readdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

// biome-ignore lint/suspicious/noExplicitAny: a stand-in reads whatever input the prompt holds
type Input = Record<string, any>;

function inputOf(prompt: string): Input {
  const block = /Input:\n```json\n([\s\S]*?)\n```/.exec(prompt)?.[1];
  return block ? JSON.parse(block) : {};
}

/** A good answer for whichever analysis the prompt is for. */
export function answerFor(prompt: string): object {
  const input = inputOf(prompt);
  if (prompt.includes('review of one month')) {
    const largest = input.largestPurchases?.[0];
    return {
      headline: `Spending was {${input.spending.thisMonth.fact}} in ${input.month}.`,
      points: [
        {
          text: `Income was {${input.income.thisMonth.fact}}.`,
          tone: 'good',
          transactionIds: [],
        },
        {
          text: largest
            ? `The largest purchase was ${largest.payee}, at {${largest.amount.fact}}.`
            : 'Nothing large.',
          tone: 'attention',
          transactionIds: largest ? [largest.transactionId] : [],
        },
      ],
    };
  }
  if (prompt.includes('found these recurring charges')) {
    return {
      series: input.series.map((series: Input) => ({
        id: series.id,
        name: `${series.payee} (named)`,
        note:
          series.status === 'active'
            ? null
            : `It is ${series.status}, now {${series.latestAmount.fact}}.`,
        worthALook: series.status !== 'active',
      })),
      overlaps: [],
      fees: input.feesTotal ? `Fees came to {${input.feesTotal.fact}}.` : null,
    };
  }
  if (prompt.includes('These transactions have no category')) {
    const guess = (description: string) =>
      /daycare/i.test(description) ? 'education' : /vet\b/i.test(description) ? 'pets' : null;
    const transactions: Input[] = input.transactions;
    const daycare = transactions.filter((one) => /daycare/i.test(one.description));
    return {
      suggestions: transactions.map((one) => ({
        transactionId: one.transactionId,
        categoryId: guess(one.description),
        confident: guess(one.description) === 'education',
        reason: guess(one.description) ? 'Name of the payee' : 'The description says nothing',
      })),
      rules:
        daycare.length > 1
          ? [
              {
                text: 'Sunrise Daycare',
                categoryId: 'education',
                transactionIds: daycare.map((one) => one.transactionId),
              },
            ]
          : [],
    };
  }
  if (prompt.includes('write the query')) {
    const answerable = !/net worth/i.test(input.question);
    return {
      answerable,
      reason: answerable ? 'Spending on travel' : "Net worth isn't in transactions.",
      query: {
        from: input.dataCovers.from ?? input.today,
        to: input.dataCovers.to ?? input.today,
        flows: ['spending'],
        categoryIds: /travel/i.test(input.question) ? ['travel'] : [],
        accounts: [],
        payeeText: [],
        groupBy: /by year/i.test(input.question) ? 'year' : 'none',
        measure: 'sum',
      },
    };
  }
  if (prompt.includes('The app ran a query')) {
    const figure = input.total ?? input.rows[0]?.value;
    return { answer: figure ? `It came to {${figure.fact}}.` : 'Nothing matched.' };
  }
  return { sentence: 'Groceries cost {f1}, compared with {f2} in a usual month.' };
}

function reply(prompt: string, mode: string): string {
  if (mode === 'made-up')
    return JSON.stringify({
      ...answerFor(prompt),
      headline: 'You spent $12.34.',
      sentence: 'It was $12.34.',
    });
  if (mode === 'bad-once' && !prompt.includes('Your previous answer'))
    return 'Sorry, I would rather chat.';
  return `Here you are:\n\`\`\`json\n${JSON.stringify(answerFor(prompt))}\n\`\`\``;
}

function record(prompt: string): void {
  const path = process.env.FAKE_LLM_RECORD;
  if (!path) return;
  const files = readdirSync(process.cwd());
  writeFileSync(
    path,
    JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), files, prompt }),
  );
}

async function readAll(): Promise<string> {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

function serveAcp(): void {
  const send = (message: object) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let pending: { id: number; prompt: string } | undefined;
  createInterface({ input: process.stdin }).on('line', (line) => {
    const message = JSON.parse(line);
    if (message.method === 'initialize') send({ id: message.id, result: { protocolVersion: 1 } });
    else if (message.method === 'session/new')
      send({ id: message.id, result: { sessionId: 'session-1' } });
    else if (message.method === 'session/prompt') {
      const prompt = message.params.prompt[0].text as string;
      record(prompt);
      pending = { id: message.id, prompt };
      // Asks to read a file first, which must be refused.
      send({ id: 900, method: 'session/request_permission', params: { sessionId: 'session-1' } });
    } else if (message.id === 900 && pending) {
      if (message.result?.outcome?.outcome !== 'cancelled') process.exit(4);
      const text = reply(pending.prompt, 'answer');
      for (const part of [text.slice(0, 10), text.slice(10)]) {
        send({
          method: 'session/update',
          params: {
            sessionId: 'session-1',
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: part } },
          },
        });
      }
      send({ id: pending.id, result: { stopReason: 'end_turn' } });
    }
  });
}

const mode = process.argv[2] ?? 'answer';
if (import.meta.main) {
  if (mode === 'acp') serveAcp();
  else {
    const prompt = await readAll();
    record(prompt);
    if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 60_000));
    if (mode === 'fail') process.exit(3);
    process.stdout.write(reply(prompt, mode));
  }
}
