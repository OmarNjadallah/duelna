-- Women-only tournaments: the organiser accepts each team before the draw.
alter table cup_teams add column state text not null default 'in' check (state in ('in','asking','refused'));
