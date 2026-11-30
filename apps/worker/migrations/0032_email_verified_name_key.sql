-- Bug hunt (Nov 28, docs/test-suite-report.md).
-- email_verified: whether the account's email was verified at its last sign-in, so
-- GET /api/players marks an account admin only as sign-in does (a verified ADMIN_EMAILS email).
-- Existing accounts start unverified: their next sign-in records it.
ALTER TABLE players ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
-- name_key: the display name folded for uniqueness by the Worker (Unicode lower case, NFC).
-- SQLite's lower() folds ASCII only, so "Élan" and "élan" both passed. Backfilled with lower()
-- (unique already, by players_display_name); a name with a non-ASCII capital gets its full key
-- when its player next signs in or changes it.
ALTER TABLE players ADD COLUMN name_key TEXT NOT NULL DEFAULT '';
UPDATE players SET name_key = lower(display_name);
CREATE UNIQUE INDEX players_name_key ON players (name_key) WHERE name_key != '';
