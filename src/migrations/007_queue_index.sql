-- Finds the people waiting in one queue without reading everybody's.
create index tickets_waiting on tickets (city_id, sport, mode, day) where match_id is null;
create index match_players_user on match_players (user_id);
