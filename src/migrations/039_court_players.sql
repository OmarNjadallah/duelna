-- Football and rugby courts are named by how many play on each side: 5 vs 5, 7 vs 7. Empty when nobody has said it.
alter table courts add column side int check (side between 2 and 15);
