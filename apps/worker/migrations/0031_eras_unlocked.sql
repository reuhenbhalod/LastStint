-- Eras fully open for chosen accounts. A player with eras_unlocked = 1 gets Eras as the test
-- site serves it (src/eras.ts erasOpenFor): every era and race playable, whatever is released,
-- published, locked or cleared. The Worker sets it to 1 when an admin (ADMIN_EMAILS, verified
-- email) signs in (src/index.ts); it can also be set by hand for a tester's account, and back to
-- 0 to take it away (an admin gets it again at their next sign-in).
ALTER TABLE players ADD COLUMN eras_unlocked INTEGER NOT NULL DEFAULT 0;
