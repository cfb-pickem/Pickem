// js/casinoHome.js: which database the casino lives in (docs/casino.md, "Its own database").
//
// Football and the casino each have a free database with its own disk allowance, so a night at the tables can't slow
// football down. Every page keeps one client: casino_* calls and casino-* channels are sent to the casino's home, all
// the rest to football. The login is football's: football swaps it for a pass the casino's database trusts (login_pass),
// good for the same player until that login is renewed.
//
// A database that isn't the home (any more) refuses every casino call (casino_home_set() took the permission away, or its
// guard says 'casino_moved'). The page then tries the other one and stays there: moving the casino, or moving it back,
// needs no reload and no new page. Refused means nothing happened, so asking again can't bet twice.
export const CASINO = {
  url: 'https://nnbnhtixkjrhwruhnpck.supabase.co',
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5uYm5odGl4a2pyaHdydWhucGNrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyMjkwMzQsImV4cCI6MjExMzgwNTAzNH0.racLjAFHann21OwbIywgc8sVS8D3cfalaCOgFYU7PK0',
};
const FOOTBALL = 'https://vopdioszofwdkwnujtiq.supabase.co';
/** Where a page looks first: 'football' or 'casino'. Only saves a wrong first try: 'casino_moved' decides. */
export const FIRST = 'casino';

export const isCasinoCall = name => String(name).startsWith('casino_');
export const isCasinoChannel = name => String(name).startsWith('casino-');
export const moved = error => error?.hint === 'casino_moved' || (error?.code === '42501' && /for function casino_/.test(error.message || ''));
const MOVING = "casino: Picky's moving the tables. Give it a minute.";

function remembered(p) {
  try {
    if (p) sessionStorage.setItem('casino_pass', JSON.stringify(p));
    else return JSON.parse(sessionStorage.getItem('casino_pass'));
  } catch { /* no storage: ask again on the next page */ }
}

export function casinoHome(football, createClient, first = FIRST) {
  if (football.supabaseUrl !== FOOTBALL) return;   // a private test copy of the site: everything stays in its one database
  let own = null, home = first;
  const rpc = football.rpc.bind(football), channel = football.channel.bind(football), remove = football.removeChannel.bind(football);
  let pass = null;   // { login, got }: one pass per login, kept for this tab's next pages too
  const token = async () => {
    const login = (await football.auth.getSession()).data.session?.access_token;
    if (!login) return null;
    const id = login.slice(-43);
    if (pass?.login !== id) {
      const kept = remembered();
      const got = kept?.login === id ? Promise.resolve(kept.got) : rpc('login_pass').then(({ data, error }) => {
        if (!data) { pass = null; throw new Error(error?.message || MOVING); }
        remembered({ login: id, got: data });
        return data;
      });
      pass = { login: id, got };
    }
    return pass.got;
  };
  const casino = () => own || (own = createClient(CASINO.url, CASINO.key, { accessToken: token }));
  const ask = (where, ...a) => (where === 'casino' ? casino().rpc(...a) : rpc(...a));

  football.rpc = (fn, ...a) => {
    if (!isCasinoCall(fn)) return rpc(fn, ...a);
    let stop = null, answer = null;
    const send = where => { const q = ask(where, fn, ...a); return stop ? q.abortSignal(stop) : q; };
    const go = async () => {
      const at = home, res = await send(at);
      if (!moved(res.error)) return res;
      const other = at === 'casino' ? 'football' : 'casino', again = await send(other);
      if (!moved(again.error)) { home = other; return again; }
      return { ...again, error: { ...again.error, message: MOVING } };   // in between: a minute at most
    };
    const run = () => answer || (answer = go());
    // like supabase-js: nothing is sent until somebody waits for it
    return { abortSignal(s) { stop = s; return this; }, then: (ok, no) => run().then(ok, no), catch: no => run().catch(no), finally: f => run().finally(f) };
  };
  football.channel = (name, ...a) => (isCasinoChannel(name) && home === 'casino' ? casino().channel(name, ...a) : channel(name, ...a));
  football.removeChannel = ch => (own && own.getChannels().includes(ch) ? own.removeChannel(ch) : remove(ch));
  return { home: () => home };
}
