-- Marketing campaign tags (laststint-marketing docs/spec.md §11): a visit's validated ?c= code.
-- Additive only. NULL when the visit had no (valid) code.
ALTER TABLE events ADD COLUMN campaign TEXT;
CREATE INDEX events_campaign ON events (campaign, day) WHERE campaign IS NOT NULL;
