CREATE OR REPLACE FUNCTION public.prune_stale_game_rooms()
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  DELETE FROM public.game_rooms WHERE last_seen_at < now() - INTERVAL '45 seconds';
$$;