-- Crinkle: duels with three or four players. Every invited player has a session of their own with the
-- inviter (kind 'team'), so asking, answering and sending work as in a normal duel; `group_id` ties them
-- together and `info` says who's asked to sit where. Every write still goes through the edge function
-- `creatures-duel`. Run in the dashboard's SQL editor, before deploying that function.

alter table public.creature_duels drop constraint creature_duels_kind_check;
alter table public.creature_duels
  add constraint creature_duels_kind_check check (kind in ('duel', 'trade', 'team')),
  add column group_id uuid,
  add column info jsonb,
  add constraint creature_duels_team_check check ((kind = 'team') = (group_id is not null));
create index creature_duels_group on public.creature_duels (group_id) where group_id is not null;
