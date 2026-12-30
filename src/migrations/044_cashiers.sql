-- Cashiers with a phone of their own: a manager adds each by name, and their link connects one phone to the front desk.
create table cashiers (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  name text not null,
  -- Only to send them their link.
  phone text,
  -- Works once and for a few days. Empty after it was used, so what was sent on WhatsApp opens nothing later.
  token text unique,
  token_until timestamptz,
  created_by bigint references users on delete set null,
  created_at timestamptz not null default now(),
  -- Set when a manager removed them.
  closed_at timestamptz
);
create index cashiers_open on cashiers (venue_id) where closed_at is null;
-- Whose phone it is. Empty for a device on the counter that several people share.
alter table desk_devices add column cashier_id bigint references cashiers on delete cascade;
