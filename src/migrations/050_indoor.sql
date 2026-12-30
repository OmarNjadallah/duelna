-- Whether a court has a roof over it. Empty when nobody has said it.
alter table courts add column cover text check (cover in ('indoor', 'outdoor'));
