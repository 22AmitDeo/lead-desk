import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

// AWS Lambda runs in UTC in every region.
process.env.TZ = 'UTC';

const lead = { name: 'A', email: 'a@mail.example', message: 'Hi' };
const postLead = (copy) => copy.request('/api/leads', { method: 'POST', body: lead });
const leadsToday = async (copy) => (await copy.request('/api/stats')).body.leadsToday;

test('every copy of the API reports the same leads today, including a new one', async () => {
  const clock = () => new Date();
  const a = await startTestServer({ clock });
  const b = await startTestServer({ clock, db: a.db });
  await postLead(a);
  await postLead(a);
  await postLead(b);
  const seen = { a: await leadsToday(a), b: await leadsToday(b) };

  // Both copies are shut down and the next request starts a new one.
  await a.close();
  await b.close();
  const c = await startTestServer({ clock, db: a.db });
  seen.newCopy = await leadsToday(c);
  await c.close();

  assert.deepEqual(seen, { a: 3, b: 3, newCopy: 3 });
});

test('a copy that was frozen overnight does not report yesterday\'s leads', async () => {
  let now = new Date();
  const t = await startTestServer({ clock: () => now });
  await postLead(t);
  now = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const count = await leadsToday(t);
  await t.close();
  assert.equal(count, 0);
});

test('leads today starts at midnight IST', async () => {
  const t = await startTestServer({ clock: () => new Date('2027-01-02T01:00:00+05:30') });
  const insert = t.db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES ('A', 'a@mail.example', 'Hi', ?)");
  insert.run('2027-01-01T18:29:59.999Z'); // 1 Jan, 11:59 PM IST
  insert.run('2027-01-01T18:30:00.000Z'); // 2 Jan, 12:00 AM IST
  insert.run('2027-01-01T19:00:00.000Z'); // 2 Jan, 12:30 AM IST
  const count = await leadsToday(t);
  await t.close();
  assert.equal(count, 2);
});
