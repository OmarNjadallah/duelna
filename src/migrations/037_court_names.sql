-- Two courts of a venue with the same name could not be told apart: each gets a number behind it.
update courts c set name = left(c.name, 37) || ' ' || d.n
  from (select id, row_number() over (partition by venue_id, lower(name) order by id) n, count(*) over (partition by venue_id, lower(name)) k from courts) d
  where d.id = c.id and d.k > 1;
