-- A court that opens at 12:01 offered every game at one minute past. Opening and closing are on a quarter of an hour from now on (hours() in venues.ts).
update courts set open_min = least(round(open_min / 15.0)::int * 15, 1425), close_min = round(close_min / 15.0)::int * 15 where open_min % 15 <> 0 or close_min % 15 <> 0;
update court_rules set open_min = least(round(open_min / 15.0)::int * 15, 1425), close_min = round(close_min / 15.0)::int * 15 where open_min % 15 <> 0 or close_min % 15 <> 0;
