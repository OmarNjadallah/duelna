-- Every page with free times first ends the requests that nobody answered. Without this it reads every booking ever made to find them.
create index bookings_waiting on bookings (expires_at) where status = 'pending';
create index courts_venue on courts (venue_id);
