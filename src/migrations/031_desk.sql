-- The front desk: a private link that connects a device to one venue, and the devices that are connected.
-- venues.desk_token is the old kind of link, which only answers requests. A new link takes its place.
create table desk_links (
  venue_id bigint primary key references venues on delete cascade,
  -- Kept as it is, like the calendar link, so a manager can find it again. With a PIN it opens nothing by itself.
  token text not null unique,
  -- Empty when the manager chose to go without one.
  pin_hash text,
  -- Wrong PINs since somebody last got in.
  tries int not null default 0,
  tried_at timestamptz,
  created_by bigint references users on delete set null,
  created_at timestamptz not null default now()
);
create table desk_devices (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  -- What the device keeps in its cookie, hashed.
  secret_hash text not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- Set when it was disconnected, here or there.
  closed_at timestamptz,
  -- Changes in the running minute, so a lost device cannot do much at once.
  acts int not null default 0,
  acts_at timestamptz not null default now()
);
create index desk_devices_open on desk_devices (venue_id) where closed_at is null;
