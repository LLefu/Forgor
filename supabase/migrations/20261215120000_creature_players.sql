-- Creatures (the built-in game): the player list. Every trainer's public stats, read by anyone
-- with the publishable key; written only by the edge function `creatures-player`, which checks
-- the player's own key (handed out on the first upload, kept in the player's keychain).
-- Run in the dashboard's SQL editor (the connector can't change the schema).

create table public.creature_players (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 12),
  number integer not null check (number between 0 and 999999),
  battles_won integer not null default 0 check (battles_won >= 0),
  duels_won integer not null default 0 check (duels_won >= 0),
  caught integer not null default 0 check (caught >= 0),
  dex_caught integer not null default 0 check (dex_caught >= 0),
  dex_total integer not null default 0 check (dex_total >= 0),
  -- The highest-level creature: ids and looks only, each client draws it from its own data.
  best jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.creature_player_keys (
  player_id uuid primary key references public.creature_players (id) on delete cascade,
  key_hash text not null
);

alter table public.creature_players enable row level security;
alter table public.creature_player_keys enable row level security;

create policy "Anyone can read the player list" on public.creature_players for select to anon, authenticated using (true);
-- creature_player_keys: no policies, so only the edge function (secret key) reaches it.
