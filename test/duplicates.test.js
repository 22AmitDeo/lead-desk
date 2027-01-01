import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate } from '../server/db.js';
import { startTestServer } from './helpers.js';

const enquiry = { name: 'A', email: 'a@mail.example', message: 'Need a quote' };
const send = (copy, fields) => copy.request('/api/leads', { method: 'POST', body: { ...enquiry, ...fields } });
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('tapping Send many times at once saves one lead and sends one email', async () => {
  const a = await startTestServer();
  const b = await startTestServer({ db: a.db });
  const taps = Array.from({ length: 10 }, (_, i) => send(i % 2 ? a : b, { submission_id: 'tap' }));
  const someoneElse = send(b, { submission_id: 'other', email: 'b@mail.example' });
  const replies = await Promise.all(taps);
  await someoneElse;
  const saved = a.db.prepare("SELECT id FROM leads WHERE submission_id = 'tap'").all().map((l) => l.id);
  const totals = { leads: count(a.db, 'leads'), emails: count(a.db, 'outbox') };
  await a.close();
  await b.close();

  assert.deepEqual(totals, { leads: 2, emails: 2 });
  // Every tap is told it worked, and gets the same lead.
  assert.deepEqual(replies, replies.map(() => ({ status: 201, body: { id: saved[0] } })));
});

test('sending again after a lost reply does not save a second lead', async () => {
  const t = await startTestServer();
  const first = await send(t, { submission_id: 'retry' });
  const second = await send(t, { submission_id: 'retry' });
  const totals = { leads: count(t.db, 'leads'), emails: count(t.db, 'outbox') };
  await t.close();
  assert.deepEqual(second, first);
  assert.deepEqual(totals, { leads: 1, emails: 1 });
});

test('a new enquiry from the same person gets through, even with the same text', async () => {
  const t = await startTestServer();
  // Forms that send no id, or an empty one, must not be treated as repeats of each other.
  for (const submission_id of ['first', 'second', undefined, undefined, '', '']) await send(t, { submission_id });
  const totals = { leads: count(t.db, 'leads'), emails: count(t.db, 'outbox') };
  await t.close();
  assert.deepEqual(totals, { leads: 6, emails: 6 });
});

test('the lead is kept when the thank-you email fails', async () => {
  const mailer = { send: async () => { throw new Error('email provider is down'); } };
  const t = await startTestServer({ mailer });
  const res = await send(t, { submission_id: 'no-email' });
  const leads = count(t.db, 'leads');
  await t.close();
  assert.equal(res.status, 201);
  assert.equal(leads, 1);
});

test('a database that already has duplicates keeps every lead and refuses new ones', () => {
  const migrations = join(import.meta.dirname, '../server/migrations');
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  for (const file of ['001_init.sql', '002_notes.sql', '003_notes_content.sql', '004_backfill_notes_content.sql']) {
    copyFileSync(join(migrations, file), join(dir, file));
  }
  const db = openDb();
  migrate(db, dir);
  rmSync(dir, { recursive: true });
  const insert = db.prepare("INSERT INTO leads (name, email, message, submission_id) VALUES ('A', 'a@mail.example', 'Hi', ?)");
  for (const id of ['x', 'x', 'x', 'y', null, null]) insert.run(id);

  migrate(db);

  const ids = db.prepare('SELECT submission_id FROM leads ORDER BY id').all().map((l) => l.submission_id);
  assert.deepEqual(ids, ['x', null, null, 'y', null, null]);
  assert.throws(() => insert.run('x'), /UNIQUE constraint failed/);
});
