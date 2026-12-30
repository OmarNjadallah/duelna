-- The venue tells its customers about this period: a notice on its booking page before and while it lasts.
alter table court_rules add column tell boolean not null default false;
