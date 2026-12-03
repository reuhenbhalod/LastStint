# Player tracking: runbook

The event ping and the admin Overview are described in `docs/admin-tracking-spec.md`. This page
covers the manual steps.

## Removing one player's events (a removal request)

There's no admin tool for deleting a player's data; a removal request comes by email (the
privacy page, "Removing your data") and is done by hand, alongside the runs. For an account, its
player ID covers every browser linked to it; for a signed-out player, use the random ID they
send (or the one found from the date they give).

Production is the owner's to touch. From `apps/worker`:

```sh
# An account: every linked browser's events, and the account ID's own.
npx wrangler d1 execute pitwall-db --remote --command \
  "DELETE FROM events WHERE anon_id IN (SELECT anon_id FROM player_ids WHERE player_id = '<player id>') OR anon_id = '<player id>';"

# A signed-out player: their random ID only.
npx wrangler d1 execute pitwall-db --remote --command \
  "DELETE FROM events WHERE anon_id = '<anon id>';"
```

`event_days` (the per-day count behind the daily cap) isn't per player and needs no change.

## Checking events locally

With `wrangler dev` on the local D1 (`pnpm --filter @laststint/worker migrate:local` first) and
`pnpm --filter @laststint/web dev`, open the site and play; then:

```sh
npx wrangler d1 execute pitwall-db --local --command \
  "SELECT at, kind, mode, page, country, device, referrer FROM events ORDER BY id DESC LIMIT 20;"
```

A dev build pointed at a remote API (`pnpm dev:live`) sends no pings, so the owner's own local
play never counts in production.

## Retention

The production cron (`0 9 * * *`) deletes events older than 395 days (`EVENTS_KEEP_DAYS` in
`apps/worker/src/events.ts`; "about 13 months" on the privacy page). Staging has no cron, so
staging keeps its events.

## Deploy

Migration 0034 (`events`, `event_days` and its trigger) must run on the production database in
the same deploy as the Worker; until it does, every ping is answered 204 and dropped (the insert
fails and is logged), and the Overview answers 500.
