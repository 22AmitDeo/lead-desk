import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

const LEADS = [
  { id: 11, team: 'sales', owner: null },
  { id: 12, team: 'sales', owner: 4 },
  { id: 13, team: 'sales', owner: 6 },
  { id: 14, team: 'sales', owner: 2 },
  { id: 21, team: 'accounts', owner: null },
  { id: 22, team: 'accounts', owner: 5 },
  { id: 23, team: 'accounts', owner: 7 },
  { id: 24, team: 'accounts', owner: 3 },
];

async function startWithLeads() {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(t.db, { id: 4, role: 'member', team: 'sales' });
  addUser(t.db, { id: 5, role: 'member', team: 'accounts' });
  addUser(t.db, { id: 6, role: 'member', team: 'sales' });
  addUser(t.db, { id: 7, role: 'member', team: 'accounts' });
  const insert = t.db.prepare(
    "INSERT INTO leads (id, name, email, message, team, owner_id) VALUES (?, 'A', 'a@mail.example', 'Hi', ?, ?)",
  );
  for (const lead of LEADS) insert.run(lead.id, lead.team, lead.owner);
  return t;
}

const CASES = [
  { who: 'an admin', userId: 1, sees: 'every lead', ids: [11, 12, 13, 14, 21, 22, 23, 24] },
  { who: 'a sales manager', userId: 2, sees: 'every sales lead', ids: [11, 12, 13, 14] },
  { who: 'an accounts manager', userId: 3, sees: 'every accounts lead', ids: [21, 22, 23, 24] },
  { who: 'a sales member', userId: 4, sees: 'their own and unassigned sales leads', ids: [11, 12] },
  { who: 'an accounts member', userId: 5, sees: 'their own and unassigned accounts leads', ids: [21, 22] },
];

for (const { who, userId, sees, ids } of CASES) {
  test(`${who} can list, open and add notes to ${sees}, and no others`, async () => {
    const t = await startWithLeads();
    const list = await t.request('/api/leads', { userId });
    const statuses = { open: {}, note: {} };
    const expected = { open: {}, note: {} };
    for (const { id } of LEADS) {
      const allowed = ids.includes(id);
      statuses.open[id] = (await t.request(`/api/leads/${id}`, { userId })).status;
      expected.open[id] = allowed ? 200 : 404;
      const note = await t.request(`/api/leads/${id}/notes`, { method: 'POST', userId, body: { text: 'Called' } });
      statuses.note[id] = note.status;
      expected.note[id] = allowed ? 201 : 404;
    }
    const noted = t.db.prepare('SELECT lead_id FROM notes ORDER BY lead_id').all().map((n) => n.lead_id);
    await t.close();

    assert.deepEqual({ list: list.body.map((l) => l.id).sort(), ...statuses, noted }, { list: ids, ...expected, noted: ids });
  });
}

test('a hidden lead looks the same as one that does not exist', async () => {
  const t = await startWithLeads();
  const hidden = await t.request('/api/leads/21', { userId: 2 });
  const missing = await t.request('/api/leads/999', { userId: 2 });
  await t.close();
  assert.deepEqual(hidden, missing);
});

test('leads need a signed-in user', async () => {
  const t = await startWithLeads();
  const statuses = [
    (await t.request('/api/leads')).status,
    (await t.request('/api/leads/11')).status,
    (await t.request('/api/leads/11/notes', { method: 'POST', body: { text: 'Called' } })).status,
  ];
  await t.close();
  assert.deepEqual(statuses, [401, 401, 401]);
});

test('sending the summary returns the date and count, not the leads', async () => {
  const t = await startTestServer({ clock: () => new Date('2027-01-02T09:00:00+05:30') });
  t.db
    .prepare("INSERT INTO leads (name, email, message, team, created_at) VALUES ('A', 'a@mail.example', 'Hi', 'accounts', ?)")
    .run('2027-01-01T10:00:00.000Z');
  const res = await t.request('/api/internal/digest', { method: 'POST' });
  await t.close();
  assert.deepEqual(res.body, { date: '2027-01-01', count: 1 });
});
