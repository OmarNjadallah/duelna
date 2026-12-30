-- Numbers a venue should not write offers to. A payment that is due can still be asked for.
create table no_offers (
  venue_id bigint not null references venues(id) on delete cascade,
  phone text not null,
  at timestamptz not null default now(),
  primary key (venue_id, phone)
);
