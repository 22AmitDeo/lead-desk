# Incidents

Six bugs were reported in Lead Desk 1.4.0. For each one we reproduced the problem, found the cause, committed a failing test, and then committed the fix.

Everything was reproduced and tested on a laptop. We had no access to production, so nothing here has been confirmed there yet.

## 1. Late-night leads missing from the morning summary

**How we found it:** We traced which timezone each step of `server/lib/digest.js` uses, then ran the real code with the clock in UTC and with the clock in IST. With UTC, a lead from 1 January 2027 at 12:30 AM IST was not in the summary sent on 1 January or the one sent on 2 January.

**Cause:** The start of "yesterday" had no timezone, so it used the server's clock. The README said that clock was in IST because the server is in Mumbai. AWS's documentation says Lambda runs in UTC, with no exception by region. The window therefore opened at 5:30 AM IST, and leads from midnight until then were never in any summary.

**Fix:** The start of the window now says `+05:30`, as the end already did. We also corrected the README. (`ba45452`)

**Test:** `test/digest.test.js` sets the clock to UTC and checks leads on both sides of midnight.

**Wrong turns:**
- The bug does not show on a laptop set to IST, so the test has to force UTC. Without that it would have passed with the bug still there.
- "Late-night" was a little misleading. Leads at 11:30 PM were always included. Only those after midnight were lost.

## 2. "Leads today" drops to zero on live

**How we found it:** We looked for where the number is stored, then started separate copies of the API on one database. After three leads, one copy said 2, another said 1, and a new copy said 0.

**Cause:** The count was a variable in the memory of one running copy. Other copies had their own count, and a new copy started at zero. A copy that was frozen overnight could also show yesterday's number. The leads themselves were always saved.

**Fix:** The dashboard now counts today's leads in the database, with the day starting at midnight IST. (`614162d`)

**Test:** `test/stats.test.js` covers several copies, a copy started after the others shut down, a copy frozen overnight, and the change of day at midnight IST.

**Wrong turns:** None in the fix. The bug also happened locally after a restart, which is easy to miss because one local copy normally keeps running.

## 3. Slow leads list

**How we found it:** We counted the database queries. Listing 10 leads took 22 queries and 300 leads took 602. At about 10 ms each, 300 leads means about 6 seconds of waiting.

**Cause:** After loading the leads, the code ran two more queries for each one: the owner's name and the number of notes.

**Fix:** One query now loads the leads, owner names and note counts together. With the query that looks up the user, the total is 2 for any number of leads. There is no cache. (`fc73096`)

**Test:** `test/lead-list.test.js` checks the number of queries for 10 and 300 leads, not the time taken. A second test checks that the response has the same fields. We also compared the old and new responses for all five sample users, and they were identical.

**Wrong turns:** None.

## 4. A sales manager can see Accounts leads

**How we found it:** We compared what each role should see with what it could list, open and add notes to, using the 400 sample leads. Both managers could do all three on all 400.

**Cause:** There were two, plus a related leak:
- `server/lib/access.js` gave managers the same access as admins, although its own comment says managers see only their team.
- Opening a lead by its id and adding a note did not check access at all. Members could do both on any lead too.
- The summary route returned the names and emails of leads from both teams to anyone who called it.

**Fix:** Managers are limited to their team, and opening a lead or adding a note uses the same rule as the list. A lead you may not see gives the same "not found" answer as one that does not exist. (`485a48b`) The summary route now returns only the date and count. The email is unchanged. (`1204e37`)

**Test:** `test/access.test.js` tries listing, opening and adding notes for each role, covering leads they should see and leads they should not.

**Wrong turns:** Our test for bug 1 read the leads from the summary route's response, which turned out to be part of the leak. We changed that test to read the email instead.

## 5. Notes are empty since the last migration

**How we found it:** We ran the migrations in order with a note added before 003 and another added after it. The old note still had its text in the `body` column, but the new `content` column was blank.

**Cause:** Migration 003 added `content` and was meant to copy the old text into it. Its condition was backwards (`IS NOT NULL` instead of `IS NULL`), so it copied nothing. The app reads only `content`. No text was lost.

**Fix:** A new migration, 004, copies `body` into `content` only where `content` is missing. Migrations 001 to 003 were not edited. (`c71fb64`)

**Test:** `test/notes.test.js` starts from a database with an old note, runs 003, adds newer notes, and checks that all of them can be read.

**Wrong turns:** Migration 004 alone would not have fixed a fresh local setup. The seed script runs after the migrations and wrote only to `body`, so all 399 sample notes were blank too. We fixed the script and added a test for it. (`271a185`)

## 6. Duplicate leads and thank-you emails

**How we found it:** We sent 10 identical requests at once to two copies of the API. They created 10 leads and 10 emails.

**Cause:** The form already sent an id that stayed the same on repeated taps, and the server saved it, but nothing checked it. The email was also sent before the lead was saved.

**Options we compared:**
- **Make the form's id unique in the database.** This is exact, but only works for forms that send an id.
- **Ignore the same email, message and team within 10 minutes.** This covers forms with no id, but it is a guess and can drop a genuine repeat enquiry.

**Fix:** We chose the first. The database refuses a repeated id, the lead is saved before the email is sent, and the email goes out only for a new lead. If the email fails, the lead is kept and the error is logged, but the email is not sent again. Migration 005 keeps every existing lead and clears the repeated id on later copies. (`1df15a8`)

**Test:** `test/duplicates.test.js` covers simultaneous taps across two copies, a retry, a new enquiry with the same text, a failed email, and a database that already has duplicates. The change to the form has no automated test. We checked it in a real browser.

**Wrong turns:**
- In our first trial, if the reply was lost and the person edited their message and sent it again, the edit was dropped as a repeat. The form now starts a new id when a field changes.
- Creating the unique rule on its own failed on a database that already had duplicates, so migration 005 clears them first.
- An empty id would have counted as a repeat of every other empty id. It is now treated as no id.

## Checks at the end

- We removed each fix from the final code, one bug at a time. The tests for that bug failed each time.
- In a fresh clone, install, seed and build worked and all 25 tests passed.
- `npm test` did not work on Node 22.13.1, even before our changes. It treated the `test/` folder as a file and stopped. Until the end we ran the test files by name, then changed the command in `package.json` to `node --test "test/*.test.js"`.

## Before deploying

- Run `npm run migrate` once before the new version starts. Each copy also runs migrations when it starts. When we ran four at once, one failed with "database is locked" in two rounds out of three. The data was correct afterwards.
- Do not remove the `body` column until migration 004 has run in production.

## Still open

- There is no real sign-in. The server trusts the user id sent in the request, so the access rules can be bypassed by sending another user's id.
- Anyone who can reach the summary route can trigger the email to the sales head.
- Duplicate leads already in production are still there.
- A form that sends no id can still create duplicates.
