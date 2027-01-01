import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

// AWS Lambda runs in UTC in every region. Without this the tests would pass on a laptop set to IST.
process.env.TZ = 'UTC';

test('morning summary includes leads that arrive just after midnight IST', async () => {
  assert.equal(new Date().getTimezoneOffset(), 0, 'this test must run with the clock in UTC');
  const t = await startTestServer({ clock: () => new Date('2027-01-02T09:00:00+05:30') });
  const insert = t.db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES (?, 'a@mail.example', 'Hi', ?)");
  insert.run('31 Dec 11:59 PM', '2026-12-31T18:29:59.999Z');
  insert.run('1 Jan 12:00 AM', '2026-12-31T18:30:00.000Z');
  insert.run('1 Jan 12:30 AM', '2026-12-31T19:00:00.000Z');
  insert.run('1 Jan 11:59 PM', '2027-01-01T18:29:59.999Z');
  insert.run('2 Jan 12:00 AM', '2027-01-01T18:30:00.000Z');

  await t.request('/api/internal/digest', { method: 'POST' });
  const email = t.db.prepare('SELECT subject, body FROM outbox').get();
  await t.close();

  assert.equal(email.subject, 'Lead summary for 2027-01-01');
  assert.deepEqual(email.body.split('\n'), [
    '3 new leads on 2027-01-01:',
    '- 1 Jan 12:00 AM (a@mail.example), sales',
    '- 1 Jan 12:30 AM (a@mail.example), sales',
    '- 1 Jan 11:59 PM (a@mail.example), sales',
  ]);
});
