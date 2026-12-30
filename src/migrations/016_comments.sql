-- Comments pinned to a spot on a page while the site is being shaped. Only the dev environment takes them.
alter table feedback drop constraint feedback_kind_check;
alter table feedback add constraint feedback_kind_check check (kind in ('bug','idea','praise','comment'));
-- The part of the page that was pressed: how to find it again, the words on it, and where inside it (0 to 1).
alter table feedback add column spot text not null default '';
alter table feedback add column label text not null default '';
alter table feedback add column x real not null default 0.5;
alter table feedback add column y real not null default 0.5;
-- How wide the window was, because a page looks different on a phone.
alter table feedback add column width integer not null default 0;
-- What was done about it.
alter table feedback add column answer text not null default '';
create index feedback_comments on feedback (page) where kind = 'comment';
