-- A number proven by its owner writing to us on WhatsApp. One row for each message that asked for it.
create table proofs (
  id bigint generated always as identity primary key,
  -- WhatsApp's own number for the message, because it may bring the same one twice.
  wamid text not null unique,
  -- What stood in the message. The browser that showed it can work it out again, and nobody else needs it.
  word text not null,
  phone text not null,
  -- The link in our answer, and the code its page shows for another device. Both work once, and only one of them.
  token_hash text not null unique,
  code_hash text not null,
  attempts int not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index proofs_word on proofs (word, id);
create index proofs_phone on proofs (phone);
-- Somebody proved a number that an account has which was never proven. Until they say whose it is, nobody is signed in.
create table whose (
  token_hash text primary key,
  user_id bigint not null references users on delete cascade,
  phone text not null,
  -- What that account ran until then. A yes asks the admin to give it back.
  venues bigint[] not null default '{}',
  expires_at timestamptz not null
);
-- The site made this request by itself, for whoever has the number of an account that ran the venue. Nobody can write it.
alter table venue_claims add column ran boolean not null default false;
