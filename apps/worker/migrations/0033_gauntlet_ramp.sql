-- The Gauntlet ramp (docs/gauntlet-ramp-spec.md): the rival policy a round was dealt with, so
-- it's verified (and re-verified nightly) the way it was played. NULL: standard (rounds dealt
-- before the ramp).
ALTER TABLE survivor_rounds ADD COLUMN rival_policy TEXT;
