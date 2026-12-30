-- Courts booked in one go carry the same mark. Each stays a booking of its own, with its own price, payment and answer.
alter table bookings add column party text;
create index bookings_party on bookings (party) where party is not null;
