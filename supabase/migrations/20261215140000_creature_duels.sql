-- Creatures: duels between players. Anyone may read them (a game between friends; teams aren't
-- secret); every write goes through the edge function `creatures-duel`, which checks the player's key.
-- Both tables are sent over Realtime, so a challenge and every turn arrive at once.
-- Run in the dashboard's SQL editor.

create table public.creature_duels (
  id uuid primary key default gen_random_uuid(),
  challenger uuid not null references public.creature_players (id) on delete cascade,
  opponent uuid not null references public.creature_players (id) on delete cascade,
  -- Which creature data both play with (the API's address, "" = the built-in starter set).
  api text not null default '' check (char_length(api) <= 300),
  status text not null default 'pending' check (status in ('pending', 'declined', 'cancelled', 'expired', 'active', 'done')),
  winner uuid references public.creature_players (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (challenger <> opponent)
);
create index creature_duels_opponent on public.creature_duels (opponent, status);
create index creature_duels_challenger on public.creature_duels (challenger, status);

create table public.creature_duel_events (
  id bigint generated always as identity primary key,
  duel_id uuid not null references public.creature_duels (id) on delete cascade,
  sender uuid not null,
  kind text not null check (kind in ('team', 'choice', 'turn')),
  body jsonb not null,
  created_at timestamptz not null default now()
);
create index creature_duel_events_duel on public.creature_duel_events (duel_id, id);

alter table public.creature_duels enable row level security;
alter table public.creature_duel_events enable row level security;
create policy "Anyone can read duels" on public.creature_duels for select to anon, authenticated using (true);
create policy "Anyone can read duel turns" on public.creature_duel_events for select to anon, authenticated using (true);

alter publication supabase_realtime add table public.creature_duels, public.creature_duel_events;
