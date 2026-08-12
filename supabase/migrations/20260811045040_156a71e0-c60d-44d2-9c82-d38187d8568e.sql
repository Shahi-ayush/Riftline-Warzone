CREATE TABLE public.game_rooms (
  code TEXT PRIMARY KEY,
  host_id TEXT NOT NULL,
  host_name TEXT NOT NULL DEFAULT 'Operator',
  mode TEXT NOT NULL DEFAULT 'tdm',
  match_state TEXT NOT NULL DEFAULT 'lobby',
  player_count INTEGER NOT NULL DEFAULT 1,
  max_players INTEGER NOT NULL DEFAULT 10,
  min_players INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX game_rooms_open_idx ON public.game_rooms (mode, match_state, last_seen_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.game_rooms TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.game_rooms TO authenticated;
GRANT ALL ON public.game_rooms TO service_role;

ALTER TABLE public.game_rooms ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view game rooms" ON public.game_rooms FOR SELECT USING (true);
CREATE POLICY "Anyone can create game rooms" ON public.game_rooms FOR INSERT WITH CHECK (true);
CREATE POLICY "Anyone can update game rooms" ON public.game_rooms FOR UPDATE USING (true);
CREATE POLICY "Anyone can delete game rooms" ON public.game_rooms FOR DELETE USING (true);

CREATE OR REPLACE FUNCTION public.prune_stale_game_rooms()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.game_rooms WHERE last_seen_at < now() - INTERVAL '45 seconds';
$$;

GRANT EXECUTE ON FUNCTION public.prune_stale_game_rooms() TO anon, authenticated, service_role;