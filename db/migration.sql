-- ========================================================
-- Supabase Database Migration
-- NextUp - Users, Shows, Seasons, Episodes and User Episodes Tables
-- ========================================================

-- NOTE: Passwords are NOT stored in this custom users table.
-- Supabase Auth automatically manages passwords in the built-in auth.users table.
-- This custom users table extends auth.users with additional data (trakt_token).
-- When a user signs up via supabase.auth.signUp(), Supabase automatically:
-- 1. Creates a record in auth.users (with hashed password)
-- 2. Our trigger (below) automatically creates a record in public.users
-- 3. The id in public.users references auth.users(id) via foreign key

-- =========================
-- Users
-- =========================

-- This table extends auth.users with additional user data (Trakt token)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  trakt_token TEXT,
  trakt_refresh_token TEXT,
  trakt_token_expires_at TIMESTAMP WITH TIME ZONE,
  trakt_oauth_redirect_uri TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Migration for existing tables:
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS trakt_refresh_token TEXT;
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS trakt_token_expires_at TIMESTAMP WITH TIME ZONE;
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS trakt_oauth_redirect_uri TEXT;

-- Enable Row Level Security (RLS)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

-- Policy: Users can only read their own data
CREATE POLICY "Users can read own data"
  ON users FOR SELECT
  USING (auth.uid() = id);

-- Policy: Users can only update their own data
CREATE POLICY "Users can update own data"
  ON users FOR UPDATE
  USING (auth.uid() = id);

-- Function to automatically create user record AND default list when user signs up
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  -- 1. Create user profile record
  INSERT INTO public.users (id, email)
  VALUES (NEW.id, NEW.email);

  -- 2. Create default list for the user
  INSERT INTO public.lists (user_id, name, is_default)
  VALUES (NEW.id, 'Collection', true);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- Trigger to call the function when a new user is created
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Function to automatically update updated_at timestamp
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at on users table
DROP TRIGGER IF EXISTS update_users_updated_at ON users;
CREATE TRIGGER update_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- Shows
-- =========================

create table if not exists shows (
  id uuid primary key default gen_random_uuid(),
  trakt_id integer unique not null,
  slug_id text unique not null,
  tvdb_id integer,
  imdb_id text,
  tmdb_id integer,
  last_watched_at timestamptz,
  title text,
  year integer,
  tagline text,
  overview text,
  first_aired timestamptz,
  airs_day text,
  airs_time text,
  airs_timezone text,
  runtime integer,
  country text,
  status text,
  rating float,
  votes integer,
  trailer text,
  homepage text,
  network text,
  updated_at timestamptz,
  language text,
  genres text,
  subgenres text,
  aired_episodes integer,
  image_fanart text,
  image_poster text,
  image_logo text,
  image_clearart text,
  image_banner text,
  image_thumb text,
  created_at timestamptz default now()
);

create index if not exists idx_shows_trakt_id on shows(trakt_id);

-- Enable RLS
ALTER TABLE shows ENABLE ROW LEVEL SECURITY;
-- Policy: All users can read shows (public)
CREATE POLICY "Public read for shows"
  ON shows FOR SELECT
  USING (true);
-- Policy: Only admins (or future roles) can modify shows
-- Currently no UPDATE/DELETE policy → no user can modify

-- =========================
-- Seasons
-- =========================

create table if not exists seasons (
  id uuid primary key default gen_random_uuid(),
  tmdb_id integer,
  tvdb_id integer,
  trakt_id integer unique not null,
  show_id uuid references shows(id) on delete cascade,
  season_number integer not null,
  title text,
  episode_count integer,
  aired_episodes integer,
  votes integer,
  rating float,
  image_thumb text,
  image_poster text,
  overview text,
  updated_at timestamptz,
  first_aired timestamptz,
  unique (show_id, season_number)
);

create index if not exists idx_seasons_show_id on seasons(show_id);

-- Enable RLS
ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;

-- Policy: All users can read seasons
CREATE POLICY "Public read for seasons"
  ON seasons FOR SELECT
  USING (true);


-- =========================
-- Episodes
-- =========================
create table if not exists episodes (
  id uuid primary key default gen_random_uuid(),
  show_id uuid references shows(id) on delete cascade,
  season_id uuid references seasons(id) on delete cascade,
  trakt_id integer unique not null,
  imdb_id text,
  tmdb_id integer,
  tvdb_id integer,
  title text,
  votes integer,
  image_screenshot text,
  episode_number integer not null,
  rating float,
  season_number integer not null,
  runtime integer,
  overview text,
  updated_at timestamptz,
  first_aired timestamptz,
  episode_type text,
  unique (show_id, season_number, episode_number)
);

create index if not exists idx_episodes_trakt_id on episodes(trakt_id);
create index if not exists idx_episodes_show_id on episodes(show_id);

-- Enable RLS
ALTER TABLE episodes ENABLE ROW LEVEL SECURITY;

-- Policy: All users can read episodes
CREATE POLICY "Public read for episodes"
  ON episodes FOR SELECT
  USING (true);

-- =========================
-- User Episodes (progress)
-- =========================
create table if not exists user_episodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  episode_id uuid references episodes(id) on delete cascade,
  watched_at timestamptz default now(),
  unique (user_id, episode_id)
);

create index if not exists idx_user_episodes_user_id on user_episodes(user_id);

-- Enable RLS
ALTER TABLE user_episodes ENABLE ROW LEVEL SECURITY;

-- Policy: Users can only see their own progress
CREATE POLICY "Users can read own progress"
  ON user_episodes FOR SELECT
  USING (auth.uid() = user_id);

-- Policy: Users can only update their own progress
CREATE POLICY "Users can update own progress"
  ON user_episodes FOR UPDATE
  USING (auth.uid() = user_id);

-- Policy: Users can insert their own progress
CREATE POLICY "Users can insert own progress"
  ON user_episodes FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Policy: Users can delete their own progress
CREATE POLICY "Users can delete own progress"
  ON user_episodes FOR DELETE
  USING (auth.uid() = user_id);

-- =========================
-- Lists
-- =========================

create table if not exists lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  is_default boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_lists_user_id on lists(user_id);

alter table lists enable row level security;

-- Read own lists
create policy "Users can read own lists"
on lists for select
using (auth.uid() = user_id);

-- Insert own lists
create policy "Users can create lists"
on lists for insert
with check (auth.uid() = user_id);

-- Update own lists
create policy "Users can update own lists"
on lists for update
using (auth.uid() = user_id);

-- Delete own lists
create policy "Users can delete own lists"
on lists for delete
using (auth.uid() = user_id);

-- =========================
-- List Shows
-- =========================

create table if not exists list_shows (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references lists(id) on delete cascade,
  show_id uuid not null references shows(id) on delete cascade,
  added_at timestamptz default now(),
  is_completed boolean default false,
  completed_at timestamptz,
  watched_episodes integer default 0,
  total_episodes integer,
  next_episode_id uuid references episodes(id) on delete cascade,
  unique (list_id, show_id)
);

create index if not exists idx_list_shows_list_id on list_shows(list_id);
create index if not exists idx_list_shows_show_id on list_shows(show_id);
create index if not exists idx_list_shows_next_episode_id on list_shows(next_episode_id);

alter table list_shows enable row level security;

-- User can read shows from own lists
create policy "Users can read own list shows"
on list_shows for select
using (
  exists (
    select 1 from lists
    where lists.id = list_shows.list_id
    and lists.user_id = auth.uid()
  )
);

-- User can add shows to own lists
create policy "Users can add shows to own lists"
on list_shows for insert
with check (
  exists (
    select 1 from lists
    where lists.id = list_shows.list_id
    and lists.user_id = auth.uid()
  )
);

-- User can remove shows from own lists
create policy "Users can delete shows from own lists"
on list_shows for delete
using (
  exists (
    select 1 from lists
    where lists.id = list_shows.list_id
    and lists.user_id = auth.uid()
  )
);

-- =========================
-- Genres
-- =========================

CREATE TABLE IF NOT EXISTS genres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  slug TEXT UNIQUE NOT NULL
);

ALTER TABLE genres ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read for genres"
  ON genres FOR SELECT
  USING (true);

-- =========================
-- Show Genres (junction)
-- =========================

CREATE TABLE IF NOT EXISTS show_genres (
  show_id uuid NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  genre_id uuid NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (show_id, genre_id)
);

CREATE INDEX IF NOT EXISTS idx_show_genres_show_id ON show_genres(show_id);
CREATE INDEX IF NOT EXISTS idx_show_genres_genre_id ON show_genres(genre_id);

ALTER TABLE show_genres ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read for show_genres"
  ON show_genres FOR SELECT
  USING (true);

-- Existing databases: add OAuth redirect used for Trakt (refresh must use the same redirect_uri as authorize)
ALTER TABLE users ADD COLUMN IF NOT EXISTS trakt_oauth_redirect_uri TEXT;

-- =========================
-- v2.8.0: Notes, follows, display names
-- =========================

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;

CREATE TABLE IF NOT EXISTS show_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  show_id uuid NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  content text NOT NULL DEFAULT '',
  updated_at timestamptz DEFAULT now(),
  UNIQUE (user_id, show_id)
);

CREATE INDEX IF NOT EXISTS idx_show_notes_user_id ON show_notes(user_id);
CREATE INDEX IF NOT EXISTS idx_show_notes_show_id ON show_notes(show_id);

ALTER TABLE show_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own show notes"
  ON show_notes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS user_notes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  content text NOT NULL DEFAULT '',
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE user_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own profile note"
  ON user_notes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS user_follows (
  follower_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  following_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_user_follows_follower ON user_follows(follower_id);
CREATE INDEX IF NOT EXISTS idx_user_follows_following ON user_follows(following_id);

ALTER TABLE user_follows ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own follow relationships"
  ON user_follows FOR SELECT
  USING (auth.uid() = follower_id OR auth.uid() = following_id);

CREATE POLICY "Users insert own follows"
  ON user_follows FOR INSERT
  WITH CHECK (auth.uid() = follower_id);

CREATE POLICY "Users delete own follows"
  ON user_follows FOR DELETE
  USING (auth.uid() = follower_id);

-- display_name is updated via existing "Users can update own data" policy on users

-- Cached statistics per user (avoids recomputing heavy aggregates on every visit)
CREATE TABLE IF NOT EXISTS user_stats_cache (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  multi_list jsonb,
  multi_list_computed_at timestamptz,
  detail_by_list jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE user_stats_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own stats cache"
  ON user_stats_cache FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Web Push subscriptions (PWA notifications for new episodes)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own push subscriptions"
  ON push_subscriptions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Personal show ratings (1–5 hype tiers; global per user, not per list)
CREATE TABLE IF NOT EXISTS user_show_ratings (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  show_id uuid NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  score smallint NOT NULL CHECK (score >= 1 AND score <= 5),
  updated_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, show_id)
);

CREATE INDEX IF NOT EXISTS idx_user_show_ratings_user_id ON user_show_ratings(user_id);
CREATE INDEX IF NOT EXISTS idx_user_show_ratings_score ON user_show_ratings(user_id, score);

ALTER TABLE user_show_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own show ratings"
  ON user_show_ratings FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Per-user last watch time on a list (fixes Last Watched sort across accounts)
ALTER TABLE list_shows ADD COLUMN IF NOT EXISTS last_watched_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_list_shows_last_watched
  ON list_shows(list_id, last_watched_at DESC NULLS LAST);

-- Backfill from existing watch history (run once on upgrade)
UPDATE list_shows ls
SET last_watched_at = sub.max_watched
FROM (
  SELECT
    ls.id AS list_show_id,
    MAX(ue.watched_at) AS max_watched
  FROM list_shows ls
  JOIN lists l ON l.id = ls.list_id
  JOIN episodes e ON e.show_id = ls.show_id AND e.season_number > 0
  JOIN user_episodes ue ON ue.episode_id = e.id AND ue.user_id = l.user_id
  GROUP BY ls.id
) sub
WHERE ls.id = sub.list_show_id;

-- ========================================================
-- v2.10.0 — Tonight picks (persisted “what to watch” suggestions)
-- ========================================================

CREATE TABLE IF NOT EXISTS tonight_picks (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  list_id uuid NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  show_ids uuid[] NOT NULL DEFAULT '{}',
  generated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, list_id)
);

CREATE INDEX IF NOT EXISTS idx_tonight_picks_list_id ON tonight_picks(list_id);

ALTER TABLE tonight_picks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own tonight picks"
  ON tonight_picks FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ========================================================
-- v2.10.0 — Dedup log for “episode just aired” push notifications
-- ========================================================

CREATE TABLE IF NOT EXISTS episode_air_notifications (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  episode_id uuid NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, episode_id)
);

CREATE INDEX IF NOT EXISTS idx_episode_air_notifications_sent_at
  ON episode_air_notifications(sent_at DESC);

ALTER TABLE episode_air_notifications ENABLE ROW LEVEL SECURITY;

-- Server (service role) writes these; users don't need client access
CREATE POLICY "Users can read own air notifications"
  ON episode_air_notifications FOR SELECT
  USING (auth.uid() = user_id);

-- ========================================================
-- v2.12.0 — Specials (Trakt season 0)
-- ========================================================

-- Per-episode choice whether a watched special counts toward statistics.
-- Only meaningful for season 0 episodes; regular episodes always count.
ALTER TABLE user_episodes ADD COLUMN IF NOT EXISTS count_in_stats boolean NOT NULL DEFAULT false;

-- Set once a show's seasons were saved with specials included, so shows
-- imported before v2.12.0 get their season 0 backfilled on first open.
ALTER TABLE shows ADD COLUMN IF NOT EXISTS specials_synced boolean NOT NULL DEFAULT false;
