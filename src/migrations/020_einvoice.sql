-- Tax invoices sent to Jordan's JoFotara system. Each venue connects with its own keys.
create table einvoice_accounts (
  venue_id bigint primary key references venues on delete cascade,
  -- 'income' is not registered for sales tax, 'sales' is.
  taxpayer text not null check (taxpayer in ('income','sales')),
  tax_number text not null,
  legal_name text not null,
  income_source text not null,
  client_id text,
  -- Always encrypted. The key for it is in the server's settings, never in the database.
  secret_sealed text,
  connected boolean not null default true,
  automatic boolean not null default false,
  started_at timestamptz not null default now(),
  last_number int not null default 0,
  -- Set when the tax department refuses the keys, so nothing more is sent until they are fixed.
  problem text
);
create table einvoices (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  booking_id bigint references bookings on delete set null,
  kind text not null check (kind in ('invoice','return')),
  original_id bigint references einvoices,
  number text not null,
  counter int not null,
  uuid uuid not null unique,
  type_name text not null,
  issue_date date not null,
  item text not null,
  reason text,
  total_minor int not null check (total_minor > 0),
  tax_rate int not null,
  buyer_name text,
  buyer_tax_number text,
  -- Who the replacement is for, when a return only changes the name on an invoice.
  next_buyer jsonb,
  -- Exactly what was sent. It is saved before sending, so a lost answer never leads to a second invoice.
  xml text not null,
  status text not null default 'waiting' check (status in ('waiting','accepted','refused','dropped')),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  error text,
  error_detail text,
  qr text,
  answer jsonb,
  accepted_at timestamptz,
  token text not null unique,
  created_at timestamptz not null default now(),
  unique (venue_id, number),
  check ((kind = 'return') = (original_id is not null))
);
create index einvoices_booking on einvoices (booking_id, id desc);
create index einvoices_venue on einvoices (venue_id, id desc);
create index einvoices_waiting on einvoices (next_try_at) where status = 'waiting';
-- One invoice at a time can be on its way for a booking, and an accepted invoice can be returned only once.
create unique index einvoices_one_open on einvoices (booking_id) where status in ('waiting','refused');
create unique index einvoices_one_return on einvoices (original_id) where status <> 'dropped';

-- What the tax department has accepted stays as it was sent.
create function einvoice_is_final() returns trigger language plpgsql as $$
begin
  if old.status <> 'accepted' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and new.booking_id is null and to_jsonb(new) - 'booking_id' = to_jsonb(old) - 'booking_id' then return new; end if;
  raise exception 'An accepted tax invoice cannot be changed';
end $$;
create trigger einvoice_final before update or delete on einvoices for each row execute function einvoice_is_final();
