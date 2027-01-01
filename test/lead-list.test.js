import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

// Counts every statement the API runs, by wrapping the ones it prepares.
function countQueries(db) {
  const counter = { total: 0 };
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    for (const method of ['get', 'all', 'run']) {
      const original = statement[method].bind(statement);
      statement[method] = (...args) => {
        counter.total += 1;
        return original(...args);
      };
    }
    return statement;
  };
  return counter;
}

async function queriesToList(leadCount) {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  const insertLead = t.db.prepare(
    "INSERT INTO leads (id, name, email, message, owner_id) VALUES (?, 'A', 'a@mail.example', 'Hi', 1)",
  );
  const insertNote = t.db.prepare("INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, 1, 'Hi', 'Hi')");
  for (let id = 1; id <= leadCount; id++) {
    insertLead.run(id);
    insertNote.run(id);
  }
  const queries = countQueries(t.db);
  const res = await t.request('/api/leads', { userId: 1 });
  await t.close();
  assert.equal(res.body.length, leadCount);
  return queries.total;
}

test('listing leads takes the same number of queries for 10 leads and 300', async () => {
  // One query for the signed-in user and one for the list.
  assert.deepEqual({ 10: await queriesToList(10), 300: await queriesToList(300) }, { 10: 2, 300: 2 });
});

test('each listed lead has its fields, owner name and note count', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  const insertLead = t.db.prepare(
    "INSERT INTO leads (id, name, email, message, owner_id, created_at) VALUES (?, ?, 'a@mail.example', 'Hi', ?, ?)",
  );
  insertLead.run(1, 'Owned', 1, '2027-01-01T10:00:00.000Z');
  insertLead.run(2, 'Unassigned', null, '2027-01-01T09:00:00.000Z');
  const insertNote = t.db.prepare("INSERT INTO notes (lead_id, author_id, body, content) VALUES (1, 1, 'Hi', 'Hi')");
  insertNote.run();
  insertNote.run();

  const res = await t.request('/api/leads', { userId: 1 });
  await t.close();

  const common = { email: 'a@mail.example', phone: null, message: 'Hi', source: 'website', team: 'sales', submission_id: null };
  assert.deepEqual(res.body, [
    { ...common, id: 1, name: 'Owned', owner_id: 1, created_at: '2027-01-01T10:00:00.000Z', owner_name: 'User 1', notes_count: 2 },
    { ...common, id: 2, name: 'Unassigned', owner_id: null, created_at: '2027-01-01T09:00:00.000Z', owner_name: null, notes_count: 0 },
  ]);
});
