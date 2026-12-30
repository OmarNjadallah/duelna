-- Whether front desk staff with an account may let an AI assistant do their work here. Off until a manager turns it on.
alter table venues add column desk_assistants boolean not null default false;
-- Connections that assistants registered: counted by the day, and cleared away when nobody ever signed in with them.
create index oauth_clients_new on oauth_clients (created_at);
