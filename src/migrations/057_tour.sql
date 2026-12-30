-- One link that leads a tester through every kind of user, one after the other. `role` stays 'venue' for them, so the version before still knows them.
alter table testers add column tour boolean not null default false;
-- The step they are in. 0 before the first.
alter table testers add column step smallint not null default 0;
-- Their place at the front desk of a sample venue.
alter table testers add column cashier_id bigint references cashiers on delete set null;
