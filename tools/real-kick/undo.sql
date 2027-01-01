-- Undo 20270101210000 on football's database: every playoff game locks at its scheduled start again.
-- Empty of effect the moment closed_at is set, so this one line is the whole undo; the added step in the score feed
-- then only keeps a timestamp, and nothing is deleted.
update public.pick_kick_watch set closed_at = now() where game_id = 401874321 and closed_at is null;
