-- One court on one day: 'full' keeps what is booked and takes nothing new online, 'closed' means nobody plays on it.
create table court_stops (
  court_id bigint not null references courts on delete cascade,
  day date not null,
  mode text not null check (mode in ('full','closed')),
  primary key (court_id, day)
);
