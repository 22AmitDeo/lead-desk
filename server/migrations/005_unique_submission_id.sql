-- One lead per form submission. The index cannot be created while repeats exist,
-- so keep every lead but clear the repeated id on all except the first.
UPDATE leads SET submission_id = NULL
WHERE submission_id IS NOT NULL
  AND id NOT IN (SELECT MIN(id) FROM leads GROUP BY submission_id);
CREATE UNIQUE INDEX leads_submission_id ON leads (submission_id);
