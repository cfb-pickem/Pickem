-- Mini and Minor by size of bet (docs/casino.md, "Progressive jackpots").
-- One pair for the whole house meant a 600,000 bet put 1,800 in a Mini that must hit by 2,500: a "jackpot" on
-- every pull, worth less than half a percent of the bet. Now a bet over 1,000 plays for the pair of its own size:
-- over 1,000 ten times bigger, over 10,000 a hundred times, and so on. Same slice of every bet, same seed for its
-- size, so the same chance and the same return per chip for everybody; it goes by the bet, never by the player.
-- Bets of 1,000 or less keep the pair they had (casino_jackpots), and there is still one Major and one Grand.
-- Additive and re-runnable. Undo, at once: update public.casino_jackpots_big set is_open = false where scale > 1;

create table if not exists public.casino_jackpots_big (
  scale       bigint not null check (scale > 1),   -- times the small pair
  tier        text not null check (tier in ('mini', 'minor')),
  max_bet     bigint not null,                     -- the biggest bet that plays for this one (the last size takes everything over it too)
  is_open     boolean not null default true,       -- all false = every bet plays for the small pair, as before
  amount      numeric(24, 6) not null check (amount >= 0),
  seed        bigint not null,
  rate        numeric(10, 6) not null,
  must_hit_by bigint not null,
  hit_at      numeric(24, 6) not null,
  seeded      numeric(24, 6) not null,
  contributed numeric(24, 6) not null default 0,
  paid        numeric(24, 6) not null default 0,
  hits        int not null default 0,
  last_hit_at timestamptz,
  primary key (scale, tier)
);
alter table public.casino_jackpots_big enable row level security;
revoke all on public.casino_jackpots_big from public, anon, authenticated;

-- Internal: a hidden hit point, anywhere over p_from up to the cap (casino_rand_int takes an int, the biggest caps don't fit one).
create or replace function public.casino_jp_hit_at(p_from numeric, p_cap bigint)
returns numeric language plpgsql volatile set search_path = public as $$
declare lo bigint := floor(p_from); n int;
begin
  if lo >= p_cap then return p_cap; end if;   -- a bet so big that what's left over is a whole meter: due on the next one
  n := least(p_cap - lo, 2000000000)::int;
  return lo + ceil((p_cap - lo)::numeric * (1 + public.casino_rand_int(n)) / n);
end $$;
revoke execute on function public.casino_jp_hit_at(numeric, bigint) from public, anon, authenticated;

-- Six sizes, for bets up to a billion. A bigger one is one more pair of rows here, nothing else to change.
insert into public.casino_jackpots_big (scale, tier, max_bet, amount, seed, rate, must_hit_by, hit_at, seeded)
select s, j.tier, s * 1000, j.seed * s, j.seed * s, j.rate, j.must_hit_by * s, public.casino_jp_hit_at(j.seed * s, j.must_hit_by * s), j.seed * s
  from public.casino_jackpots j, unnest(array[10, 100, 1000, 10000, 100000, 1000000]::bigint[]) s
 where j.tier in ('mini', 'minor')
on conflict (scale, tier) do nothing;

-- Internal: which size a bet plays for. 1 = the small pair.
create or replace function public.casino_jp_scale(p_bet bigint)
returns bigint language sql stable set search_path = public as $$
  select case when p_bet <= 1000 then 1 else coalesce(
    (select min(scale) from public.casino_jackpots_big where is_open and max_bet >= p_bet),
    (select max(scale) from public.casino_jackpots_big where is_open), 1) end
$$;
revoke execute on function public.casino_jp_scale(bigint) from public, anon, authenticated;

-- Internal: pay one big Mini or Minor, the way casino_jp_pay pays the small ones (at most the cap; the rest starts the next meter).
create or replace function public.casino_jp_pay_big(p_uid uuid, p_scale bigint, p_tier text, p_game text, p_bet bigint, p_machine text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.casino_jackpots_big; amt bigint; nm text := initcap(p_tier); nxt numeric;
begin
  select * into j from public.casino_jackpots_big where scale = p_scale and tier = p_tier for update;
  amt := least(floor(j.amount)::bigint, j.must_hit_by);
  nxt := j.amount - amt + j.seed;
  update public.casino_jackpots_big
     set amount = nxt, seeded = j.seeded + j.seed, paid = j.paid + amt, hits = j.hits + 1,
         hit_at = public.casino_jp_hit_at(nxt, j.must_hit_by), last_hit_at = now()
   where scale = p_scale and tier = p_tier;
  insert into public.casino_jackpot_wins (tier, user_id, name, amount, game, how, bet, machine)
  values (p_tier, p_uid, public.casino_name(p_uid), amt, p_game, 'mystery', p_bet, p_machine);
  perform public.casino_apply(p_uid, 'jackpot', amt,
    jsonb_build_object('tier', p_tier, 'how', 'mystery', 'from', p_game, 'machine', p_machine, 'what', nm || ' Progressive'));
  return jsonb_build_object('tier', p_tier, 'name', nm, 'amount', amt, 'how', 'mystery');
end $$;
revoke execute on function public.casino_jp_pay_big(uuid, bigint, text, text, bigint, text) from public, anon, authenticated;

-- 20261212160000's, plus the branch for the big sizes.
create or replace function public.casino_jp_contribute(p_uid uuid, p_game text, p_bet bigint,
                                                       p_award text default null, p_how text default null,
                                                       p_machine text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j record; wins jsonb := '[]'::jsonb; s bigint;
begin
  if p_bet is null or p_bet < 1 then return wins; end if;
  s := public.casino_jp_scale(p_bet);
  -- one lock order for everyone: (big mini, big minor,) mini, minor, major, grand
  if s > 1 then perform 1 from public.casino_jackpots_big where scale = s order by tier for update; end if;
  perform 1 from public.casino_jackpots where s = 1 or must_hit_by is null order by ord for update;
  -- (a WHERE on purpose: Supabase's safeupdate refuses an UPDATE without one)
  if s > 1 then
    update public.casino_jackpots_big set amount = amount + p_bet * rate, contributed = contributed + p_bet * rate where scale = s;
  end if;
  update public.casino_jackpots
     set amount = amount + p_bet * rate, contributed = contributed + p_bet * rate, updated_at = now()
   where s = 1 or must_hit_by is null;
  if s > 1 then
    for j in select tier from public.casino_jackpots_big where scale = s and amount >= hit_at order by tier loop
      wins := wins || public.casino_jp_pay_big(p_uid, s, j.tier, p_game, p_bet, p_machine);
    end loop;
  else
    for j in select tier from public.casino_jackpots where must_hit_by is not null and amount >= hit_at order by ord loop
      wins := wins || public.casino_jp_pay(p_uid, j.tier, p_game, 'mystery', p_bet, p_machine);
    end loop;
  end if;
  if p_award is not null then
    wins := wins || public.casino_jp_pay(p_uid, p_award, p_game, coalesce(p_how, 'crowns'), p_bet, p_machine);
  end if;
  return wins;
end $$;
revoke execute on function public.casino_jp_contribute(uuid, text, bigint, text, text, text) from public, anon, authenticated;

-- 20261223163000's, plus "sizes": the big pairs, smallest first. The hidden hit points stay hidden.
create or replace function public.casino_jackpots_view()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tiers', coalesce((select jsonb_agg(jsonb_build_object(
               'tier', j.tier, 'name', j.name, 'amount', least(floor(j.amount)::bigint, j.must_hit_by),
               'exact', least(round(j.amount, 2), j.must_hit_by),
               'seed', j.seed, 'must_hit_by', j.must_hit_by, 'rate', j.rate, 'hits', j.hits,
               'last', case when j.last_hit_at is null then null
                            else jsonb_build_object('name', j.last_name, 'amount', j.last_amount, 'at', j.last_hit_at) end)
               order by j.ord) from public.casino_jackpots j), '[]'::jsonb),
    'sizes', coalesce((select jsonb_agg(x.s order by x.scale) from (
               select b.scale, jsonb_build_object('max_bet', b.max_bet, 'tiers', jsonb_agg(jsonb_build_object('tier', b.tier,
                        'amount', least(floor(b.amount)::bigint, b.must_hit_by), 'must_hit_by', b.must_hit_by) order by b.tier)) s
                 from public.casino_jackpots_big b where b.is_open group by b.scale, b.max_bet) x), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('tier', w.tier, 'name', w.name, 'amount', w.amount,
               'game', w.game, 'how', w.how, 'machine', w.machine, 'at', w.created_at) order by w.id desc)
               from (select * from public.casino_jackpot_wins order by id desc limit 8) w), '[]'::jsonb),
    'cfg', public.casino_jp_cfg(),
    'at', now())
$$;
revoke execute on function public.casino_jackpots_view() from public, anon;
grant execute on function public.casino_jackpots_view() to authenticated;
