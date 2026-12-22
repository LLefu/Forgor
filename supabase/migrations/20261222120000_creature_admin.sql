-- Crinkle: the admin panel (crinkle repo, admin/). Run in the dashboard's SQL editor.
-- A private copy of each player's save, gifts (coins and items), game values that change without a
-- release, and a log. Everything is written by the edge functions `creatures-player` (the player's own
-- copy, gifts received) and `creatures-admin` (only accounts in creature_admins).

-- A copy: the real save stays on the player's computer, and the game overwrites this one.
create table public.creature_saves (
  player_id uuid primary key references public.creature_players (id) on delete cascade,
  coins integer not null check (coins >= 0),
  items jsonb not null,
  creatures jsonb not null,
  dex jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.creature_gifts (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.creature_players (id) on delete cascade,
  coins integer not null default 0 check (coins between 0 and 9999999),
  -- [{ name, id, count }], as in a trade offer.
  items jsonb not null default '[]',
  note text check (char_length(note) <= 100),
  created_at timestamptz not null default now(),
  -- When the player's game had put it in the bag; null = waiting.
  received_at timestamptz
);
create index creature_gifts_waiting on public.creature_gifts (player_id) where received_at is null;

-- One row: the values that differ from the game's own ({} = none).
create table public.creature_settings (
  id integer primary key default 1 check (id = 1),
  values jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.creature_settings (id) values (1);

-- Who may use the panel (Supabase accounts).
create table public.creature_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- What was changed from the panel; kept when the player is removed.
create table public.creature_admin_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  action text not null,
  player_id uuid,
  player_name text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

alter table public.creature_saves enable row level security;
alter table public.creature_gifts enable row level security;
alter table public.creature_settings enable row level security;
alter table public.creature_admins enable row level security;
alter table public.creature_admin_log enable row level security;

-- Only the game values are public. The others have no policies and no grants: only the edge functions reach them.
revoke all on public.creature_saves, public.creature_gifts, public.creature_settings, public.creature_admins, public.creature_admin_log from anon, authenticated;
grant all on public.creature_saves, public.creature_gifts, public.creature_settings, public.creature_admins, public.creature_admin_log to service_role;
grant select on public.creature_settings to anon, authenticated;
create policy "Anyone can read the game values" on public.creature_settings for select to anon, authenticated using (true);
