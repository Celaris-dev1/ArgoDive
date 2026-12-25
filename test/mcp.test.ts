import { expect, test } from 'bun:test';
import { serve } from '../src/mcp.ts';
import type { Run } from '../src/mcp.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
function talk(run: Run, elicitation = true) {
  const sent: Record<string, any>[] = [];
  const server = serve(run, (line) => sent.push(JSON.parse(line)));
  const say = (message: object) => server.line(JSON.stringify({ jsonrpc: '2.0', ...message }));
  say({ id: 1, method: 'initialize', params: { capabilities: elicitation ? { elicitation: {} } : {} } });
  const job = (id: number, task: string) => say({ id, method: 'tools/call', params: { name: 'use_computer', arguments: { task } } });
  return { sent, say, job, server };
}

test('another assistant can hand Dive a job, and the person is the one who says yes', async () => {
  const { sent, say, job } = talk(async (task, hooks) => ({ ok: true, text: `${task}: ${await hooks.confirm('Send the email')}`, steps: 1 }));
  say({ id: 2, method: 'tools/list' });
  expect(sent.at(-1)?.result.tools[0].name).toBe('use_computer');
  job(3, 'write to Ada');
  await tick();
  expect(sent.at(-1)).toMatchObject({ method: 'elicitation/create', params: { message: 'Send the email?' } });
  say({ id: sent.at(-1)?.id, result: { action: 'accept', content: { yes: true } } });
  await tick();
  expect(sent.at(-1)).toMatchObject({ id: 3, result: { content: [{ text: 'write to Ada: true' }], isError: false } });
});

test('when the person cannot be asked, the answer is no', async () => {
  const { sent, job } = talk(async (_, hooks) => ({ ok: true, text: String(await hooks.confirm('Delete the file')), steps: 1 }), false);
  job(2, 'tidy up');
  await tick();
  expect(sent.at(-1)?.result.content[0].text).toBe('false\nLeft for the person, who could not be asked: Delete the file');
});

test('a closed question is not a yes, and a cancelled job stops', async () => {
  const { sent, say, job } = talk(async (_, hooks) => ({ ok: true, text: String(await hooks.confirm('Pay')), steps: 1 }));
  job(2, 'pay');
  await tick();
  say({ id: sent.at(-1)?.id, result: { action: 'cancel' } });
  await tick();
  expect(sent.at(-1)?.result.content[0].text).toBe('false');
  job(3, 'pay');
  await tick();
  say({ method: 'notifications/cancelled', params: { requestId: 3 } });
  await tick();
  expect(sent.some(({ id }) => id === 3)).toBe(false);
});
