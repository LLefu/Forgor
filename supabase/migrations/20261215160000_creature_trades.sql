-- Creatures: trading between players, in the same sessions as duels (one at a time per player).
-- A session is a duel or a trade; a trade's events are offers and yeses. Every write still goes
-- through the edge function `creatures-duel`, which checks both offers were agreed before a trade
-- counts. Run in the dashboard's SQL editor.

alter table public.creature_duels
  add column kind text not null default 'duel' check (kind in ('duel', 'trade'));

alter table public.creature_duel_events drop constraint creature_duel_events_kind_check;
alter table public.creature_duel_events
  add constraint creature_duel_events_kind_check check (kind in ('team', 'choice', 'turn', 'offer', 'confirm'));
