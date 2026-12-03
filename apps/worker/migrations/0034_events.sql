-- Player tracking (docs/admin-tracking-spec.md T1): what the web app reports. A visit (the site
-- opened), a race start and a race finish, per mode. Anonymous: the browser's random anonId
-- (resolved to an account through player_ids when the admin page reads it), never an IP
-- address, user agent or URL. Additive only.
CREATE TABLE events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       TEXT NOT NULL,             -- ISO time (UTC), set by the Worker
  day      TEXT NOT NULL,             -- YYYY-MM-DD (UTC), substr(at, 1, 10)
  anon_id  TEXT NOT NULL,             -- the browser's anonId (a UUID)
  kind     TEXT NOT NULL,             -- visit / start / finish
  mode     TEXT,                      -- daily / gauntlet / eras / versus / practice / tutorial;
                                      -- NULL on a visit
  page     TEXT,                      -- a visit's landing page: daily / gauntlet / eras / versus /
                                      -- tutorial / privacy / terms / credits; NULL otherwise
  country  TEXT,                      -- Cloudflare's 2-letter country (or XX / T1), NULL if none
  device   TEXT NOT NULL,             -- phone / tablet / desktop
  referrer TEXT                       -- a visit's referring domain ("instagram.com"), NULL if none
);

CREATE INDEX events_day ON events (day, kind, mode);
CREATE INDEX events_anon ON events (anon_id, day);

-- Events stored per UTC day, kept by a trigger, so the global daily cap (T2) is one primary-key
-- read instead of a COUNT over the day's rows.
CREATE TABLE event_days (
  day  TEXT PRIMARY KEY,
  n    INTEGER NOT NULL
);

CREATE TRIGGER events_count AFTER INSERT ON events BEGIN
  INSERT INTO event_days (day, n) VALUES (NEW.day, 1)
    ON CONFLICT (day) DO UPDATE SET n = n + 1;
END;
