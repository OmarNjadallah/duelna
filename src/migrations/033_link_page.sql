-- How a venue's booking page looks: 'pro' is calm and light, 'night' is the look of the map.
alter table venues add column link_style text not null default 'pro' check (link_style in ('pro','night'));
-- Browsers in which somebody has typed the code sent to a number. There, that number books again without a code.
create table known_phones (
  -- What the browser keeps in its cookie, hashed.
  secret_hash text primary key,
  phone text not null,
  name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index known_phones_phone on known_phones (phone);
