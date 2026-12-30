-- Leaving the list keeps the row until the hour is over, so joining and leaving again and again counts against the limits.
alter table waiting add column left_at timestamptz;
alter table waiting drop constraint waiting_venue_id_phone_court_id_starts_minutes_key;
create unique index waiting_once on waiting (venue_id, phone, court_id, starts, minutes) where left_at is null;
