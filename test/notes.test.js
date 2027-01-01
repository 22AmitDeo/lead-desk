import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate } from '../server/db.js';
import { startTestServer, addUser } from './helpers.js';

const MIGRATIONS = join(import.meta.dirname, '../server/migrations');

test('notes from before and after migration 003 are all readable', async () => {
  // Rebuild the production database: an old note, then 003, then newer notes.
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const db = openDb(':memory:');
  const release = (...files) => {
    for (const file of files) copyFileSync(join(MIGRATIONS, file), join(dir, file));
    assert.deepEqual(migrate(db, dir), files);
  };
  release('001_init.sql', '002_notes.sql');
  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  db.exec("INSERT INTO leads (id, name, email, message) VALUES (1, 'A', 'a@mail.example', 'Hi')");
  db.exec("INSERT INTO notes (lead_id, author_id, body, created_at) VALUES (1, 1, 'Before 003', '2026-01-01T00:00:00.000Z')");
  release('003_notes_content.sql');
  rmSync(dir, { recursive: true });
  const insert = db.prepare('INSERT INTO notes (lead_id, author_id, body, content, created_at) VALUES (1, 1, ?, ?, ?)');
  insert.run('After 003', 'After 003', '2026-02-01T00:00:00.000Z');
  insert.run('Short', 'Longer, formatted text', '2026-03-01T00:00:00.000Z');

  // Starting the API applies every migration after 003.
  const t = await startTestServer({ db });
  await t.request('/api/leads/1/notes', { method: 'POST', userId: 1, body: { text: 'Added now' } });
  const res = await t.request('/api/leads/1', { userId: 1 });
  await t.close();

  assert.deepEqual(
    res.body.notes.map((n) => n.text),
    ['Before 003', 'After 003', 'Longer, formatted text', 'Added now'],
  );
});

test('seeded notes have text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const path = join(dir, 'seed.db');
  execFileSync(process.execPath, [join(import.meta.dirname, '../server/seed.js')], {
    env: { ...process.env, DB_PATH: path },
    stdio: 'pipe',
  });
  const db = openDb(path);
  const notes = db.prepare('SELECT COUNT(*) AS total, COUNT(content) AS readable FROM notes').get();
  db.close();
  rmSync(dir, { recursive: true });

  assert.ok(notes.total > 0);
  assert.equal(notes.readable, notes.total);
});
