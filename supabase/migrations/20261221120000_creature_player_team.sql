-- A Crinkle player's team (up to 6, in slot order, same shape as `best`), shown when you open them in
-- the player list. Null until their game uploads it (games before 0.2.4 don't).
alter table public.creature_players add column if not exists team jsonb;
