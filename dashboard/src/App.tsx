import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  brandLabel, countedTotal, estimateSourceName, fmt, fmtTargetOf, genericName, goalById, GOALS, isEstimate, isoDay, lastDays, mayContainGluten, MEALS, supabase, totalFor, amountFor,
  type Goal, type GoalRow, type LinkRow, type LogRow, type Product,
} from './lib';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <Centered><p>Supabase is not configured. Copy <code>.env.example</code> to <code>.env.local</code>.</p></Centered>;
  if (session === undefined) return <Centered><p className="muted">Loading…</p></Centered>;
  if (!session) return <SignIn />;
  return <Dashboard session={session} />;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered"><div className="card narrow">{children}</div></div>;
}

function Brand() {
  return (
    <div className="brand">
      <div className="logo">M</div>
      <div>
        <div className="brand-name">MediPlate</div>
        <div className="muted small">for dietitians</div>
      </div>
    </div>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfo('');
    if (mode === 'signup') {
      const { data, error } = await supabase!.auth.signUp({ email: email.trim(), password });
      setBusy(false);
      if (error) return setError(error.message);
      if (!data.session) {
        setMode('signin');
        setInfo('Account created. Confirm your email with the link we sent, then sign in. MediPlate then activates dietitian access.');
      }
      return;
    }
    const { error } = await supabase!.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(/invalid login/i.test(error.message) ? 'Email or password is not correct.' : /confirm/i.test(error.message) ? 'Please confirm your email first.' : error.message);
  }

  return (
    <Centered>
      <Brand />
      <h1>{mode === 'signin' ? 'Sign in' : 'Create dietitian account'}</h1>
      <form onSubmit={submit} className="stack">
        <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={8}
          value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error ? <p className="error">{error}</p> : null}
        {info ? <p className="small">{info}</p> : null}
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="link" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setInfo(''); }}>
        {mode === 'signin' ? 'New here? Create a dietitian account' : 'I already have an account'}
      </button>
      <p className="muted small">Dietitian access is activated by MediPlate after you create an account. Patients use the MediPlate app.</p>
    </Centered>
  );
}

type Patient = LinkRow & { name: string | null };

function Dashboard({ session }: { session: Session }) {
  const uid = session.user.id;
  const [role, setRole] = useState<string | null>(null);
  const [links, setLinks] = useState<Patient[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // also reloads the open patient
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const sb = supabase!;
    const n = ++loadSeq.current;
    const isLatest = () => n === loadSeq.current; // ignore answers to an older request
    // keep what is on screen; a failed load shows an error with a retry, never empty data or 'no access'
    const fail = () => { if (isLatest()) setLoadError('Could not load. Check your connection and try again.'); };
    setLoading(true);
    try {
      const [me, l] = await Promise.all([
        // maybeSingle: a missing profile is 'no access', a failed request is an error
        sb.from('profiles').select('role').eq('id', uid).maybeSingle(),
        sb.from('care_links').select('id,code,status,share_log,patient_id,created_at').eq('dietitian_id', uid).neq('status', 'revoked').order('created_at', { ascending: false }),
      ]);
      if (me.error || l.error) return fail();
      const rows = (l.data ?? []) as LinkRow[];
      const ids = rows.map((r) => r.patient_id).filter((x): x is string => !!x);
      let names: { id: string; display_name: string | null }[] = [];
      if (ids.length) {
        const p = await sb.from('profiles').select('id,display_name').in('id', ids);
        if (p.error) return fail();
        names = p.data ?? [];
      }
      if (!isLatest()) return;
      setRole(me.data?.role ?? 'patient');
      setLinks(rows.map((r) => ({ ...r, name: names.find((x) => x.id === r.patient_id)?.display_name ?? null })));
      setLoadError('');
    } catch {
      fail();
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [uid]);

  // reload the list and the open patient (a patient may have entered a code, paused or logged food)
  const refresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    void load();
  }, [load]);

  useEffect(() => {
    // fetch on open; state is set after the network call
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  async function createCode() {
    setError('');
    const { data, error } = await supabase!.rpc('create_care_code');
    if (error) return setError(error.message);
    setNewCode(data as string);
    void load();
  }

  async function revoke(link: Patient) {
    const who = link.patient_id ? link.name || 'this patient' : `code ${link.code}`;
    if (!window.confirm(`End the link with ${who}? You will no longer see their food log.`)) return;
    const { error } = await supabase!.from('care_links').update({ status: 'revoked' }).eq('id', link.id);
    if (error) return setError(error.message);
    if (selected === link.id) setSelected(null);
    void load();
  }

  if (role === null && !loadError) return <Centered><p className="muted">Loading…</p></Centered>;
  if (role === null) {
    return (
      <Centered>
        <Brand />
        <h1>Could not load</h1>
        <p className="error">{loadError}</p>
        <button className="primary" onClick={() => void load()} disabled={loading}>{loading ? 'One moment…' : 'Try again'}</button>
        <button className="link" onClick={() => supabase!.auth.signOut()}>Sign out</button>
      </Centered>
    );
  }
  if (role !== 'dietitian') {
    return (
      <Centered>
        <Brand />
        <h1>No dietitian access</h1>
        <p>You are signed in as <b>{session.user.email}</b>, but this is not a dietitian account. Patients use the MediPlate app on their phone.</p>
        <p className="muted small">To activate dietitian access, send MediPlate this account ID: <code>{uid}</code></p>
        <button onClick={() => supabase!.auth.signOut()}>Sign out</button>
      </Centered>
    );
  }

  const active = links.filter((l) => l.status === 'active');
  const pending = links.filter((l) => l.status === 'pending');
  const current = active.find((l) => l.id === selected) ?? null;

  return (
    <div className="layout">
      <aside className="sidebar">
        <Brand />
        <button className="primary" onClick={createCode}>+ New patient code</button>
        {newCode ? (
          <div className="codebox">
            <div className="muted small">Give this code to your patient. They enter it in the app under Account → My dietitian.</div>
            <div className="code">{newCode}</div>
            <button className="link" onClick={() => navigator.clipboard?.writeText(newCode)}>Copy code</button>
          </div>
        ) : null}
        {error ? <p className="error">{error}</p> : null}

        <div className="side-head">
          <h3>Patients</h3>
          <button className="link small" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
        {loadError ? (
          <div className="load-error">
            <p className="error">{loadError}</p>
            <button className="link" onClick={refresh} disabled={loading}>Try again</button>
          </div>
        ) : active.length === 0 ? <p className="muted small">No patients yet. Create a code and give it to your patient.</p> : null}
        <nav className="list">
          {active.map((l) => (
            <button key={l.id} className={`row ${selected === l.id ? 'on' : ''}`} onClick={() => setSelected(l.id)}>
              <span className="avatar">{(l.name || '?')[0].toUpperCase()}</span>
              <span className="grow">
                <span className="row-title">{l.name || 'Unnamed patient'}</span>
                <span className="muted small">{l.share_log ? `Since ${new Date(l.created_at).toLocaleDateString('en-GB')}` : 'Sharing paused by patient'}</span>
              </span>
              {!l.share_log ? <span className="pill warn">paused</span> : null}
            </button>
          ))}
        </nav>

        {pending.length ? (
          <>
            <h3>Codes not used yet</h3>
            <div className="list">
              {pending.map((l) => (
                <div key={l.id} className="row static">
                  <span className="mono grow">{l.code}</span>
                  <button className="link danger" onClick={() => revoke(l)}>Cancel</button>
                </div>
              ))}
            </div>
          </>
        ) : null}

        <div className="grow" />
        <div className="muted small">{session.user.email}</div>
        <button className="link" onClick={() => supabase!.auth.signOut()}>Sign out</button>
      </aside>

      <main className="main">
        {current ? (
          <PatientView key={current.id} link={current} reloadKey={reloadKey} onRevoke={() => revoke(current)} onLinkChanged={load} />
        ) : (
          <div className="empty">
            <h2>Select a patient</h2>
            <p className="muted">Patients appear here after they enter your code in the MediPlate app. You see their food log and goals for as long as they share it.</p>
          </div>
        )}
      </main>
    </div>
  );
}

// One logged item's value for a goal. ≈ / * mark estimates, as in the app.
function Amount({ goal, product, grams }: { goal: Goal; product: Product; grams: number }) {
  if (goal.direction === 'avoid' && mayContainGluten(product)) return <span className="warn-text">may contain gluten</span>;
  const v = amountFor(goal, product, grams);
  if (v == null) return <span className="muted">?</span>;
  const est = isEstimate(goal, product);
  if (goal.direction === 'avoid') {
    if (!est) return <>{v ? 'gluten' : '–'}</>;
    return <span title={`Estimated from the type of food: ${genericName(product)} has no allergen data`}>{v ? 'gluten*' : 'no gluten*'}</span>;
  }
  if (!est) return <>{fmt(goal, v, true)}</>;
  const db = estimateSourceName(product);
  return <span title={`Estimated from a similar food${db ? ` in ${db}` : ''}: ${product.estimated?.potassium ?? ''}`}>≈ {fmt(goal, v, true)}</span>;
}

function PatientView({ link, reloadKey, onRevoke, onLinkChanged }: { link: Patient; reloadKey: number; onRevoke: () => void; onLinkChanged: () => void }) {
  const [logs, setLogs] = useState<LogRow[] | null>(null);
  const [goalRows, setGoalRows] = useState<GoalRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState<'paused' | 'ended' | null>(null); // found out while loading
  const [attempt, setAttempt] = useState(0);
  const [today, setToday] = useState(() => new Date());
  const [day, setDay] = useState(() => isoDay(today));
  // Refresh, window focus or Try again on a later date (after midnight): move the 14-day window to the
  // new today, and the selected day too if it was the old today
  const followToday = () => {
    const now = new Date();
    if (isoDay(now) === isoDay(today)) return;
    setToday(now);
    // the old today moves along; a day that fell out of the new 14-day window does too
    if (day === isoDay(today) || day < lastDays(14, now)[0]) setDay(isoDay(now));
  };
  const [seenReload, setSeenReload] = useState(reloadKey);
  if (seenReload !== reloadKey) {
    // adjusted while rendering, so the fetch below runs once, with the new window
    setSeenReload(reloadKey);
    followToday();
  }
  const days = useMemo(() => lastDays(14, today), [today]);

  useEffect(() => {
    if (!link.patient_id || !link.share_log) return;
    const pid = link.patient_id;
    let stale = false;
    // an error is not 'paused': show it with Try again, even if an earlier load found sharing paused
    const fail = () => { setEnded(null); setFailed(true); };
    void (async () => {
      const sb = supabase!;
      try {
        const [l, g] = await Promise.all([
          sb.from('food_logs').select('client_id,eaten_on,meal,grams,product,portion,group_name,created_at').eq('patient_id', pid).gte('eaten_on', days[0]).order('created_at'),
          sb.from('patient_goals').select('goal_id,rank,target,set_by').eq('patient_id', pid).order('rank'),
        ]);
        if (stale) return;
        if (l.error || g.error) return fail();
        const logRows = (l.data ?? []) as LogRow[];
        const goals = (g.data ?? []) as GoalRow[];
        if (!logRows.length && !goals.length) {
          // the database also returns nothing (without an error) once the patient pauses sharing or ends the link
          const c = await sb.from('care_links').select('status,share_log').eq('id', link.id).maybeSingle();
          if (stale) return;
          if (c.error) return fail();
          if (!c.data || c.data.status !== 'active' || !c.data.share_log) {
            setEnded(c.data?.status === 'active' ? 'paused' : 'ended');
            onLinkChanged();
            return;
          }
        }
        setFailed(false);
        setEnded(null);
        setLogs(logRows);
        setGoalRows(goals);
      } catch {
        if (!stale) fail();
      }
    })();
    return () => { stale = true; };
  }, [link.id, link.patient_id, link.share_log, days, reloadKey, attempt, onLinkChanged]);

  if (!link.share_log || ended === 'paused') {
    return (
      <div className="empty">
        <h2>{link.name || 'Unnamed patient'}</h2>
        <p className="muted">This patient has paused sharing. You will see their food log again when they turn sharing back on in the app.</p>
        <button className="link danger" onClick={onRevoke}>End link</button>
      </div>
    );
  }
  if (ended === 'ended') {
    return (
      <div className="empty">
        <h2>{link.name || 'Unnamed patient'}</h2>
        <p className="muted">This link has ended. You no longer see this patient's food log.</p>
      </div>
    );
  }
  const retry = () => { setFailed(false); followToday(); setAttempt((a) => a + 1); };
  if (!logs && failed) {
    return (
      <div className="empty">
        <h2>{link.name || 'Unnamed patient'}</h2>
        <p className="error">Could not load this patient's food log and goals. Check your connection and try again.</p>
        <button className="primary" onClick={retry}>Try again</button>
        <button className="link danger" onClick={onRevoke}>End link</button>
      </div>
    );
  }
  if (!logs) return <div className="empty"><p className="muted">Loading…</p></div>;

  const picked = goalRows.map((g) => ({ goal: goalById(g.goal_id), target: g.target })).filter((x): x is { goal: Goal; target: number | null } => !!x.goal);
  // medical goals first, protein and calories after them (same order as in the app)
  const goals = [...picked.filter((x) => !x.goal.extra), ...picked.filter((x) => x.goal.extra)];
  const list = goals.length ? goals : [{ goal: GOALS[0], target: null }];
  const main = list[0];
  const targetOf = (x: { goal: Goal; target: number | null }) => x.target ?? x.goal.defaultTarget;
  const byDay = (d: string) => logs.filter((r) => r.eaten_on === d);
  const dayRows = byDay(day);
  const loggedDays = days.filter((d) => byDay(d).length > 0);
  const maxVal = Math.max(targetOf(main), ...days.map((d) => countedTotal(main.goal, totalFor(main.goal, byDay(d))))) || 1;

  // average over days with at least one known value (a day where every value is unknown is not 0);
  // gluten also counts 'may contain gluten' items. null = no day with a known value.
  const knownDays = (g: Goal) => loggedDays.filter((d) => {
    const t = totalFor(g, byDay(d));
    return t.unknown < byDay(d).length;
  });
  const avg = (g: Goal) => {
    const k = knownDays(g);
    return k.length ? k.reduce((s, d) => s + countedTotal(g, totalFor(g, byDay(d))), 0) / k.length : null;
  };
  const hasEstimates = (g: Goal) => g.direction !== 'avoid' && totalFor(g, logs).estimated > 0;

  // biggest sources of the main goal in the last 14 days
  const sources = new Map<string, number>();
  const estimatedSources = new Set<string>();
  for (const r of logs) {
    const v = amountFor(main.goal, r.product, Number(r.grams));
    if (v) {
      sources.set(r.product.name, (sources.get(r.product.name) ?? 0) + v);
      if (isEstimate(main.goal, r.product)) estimatedSources.add(r.product.name);
    }
  }
  const top = [...sources.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topTotal = [...sources.values()].reduce((a, b) => a + b, 0) || 1;

  // footnotes for the selected day
  const dayPotassiumEstimate = dayRows.some((r) => !!r.product.estimated?.potassium) && list.some((x) => x.goal.id === 'kidney');
  const dayGlutenEstimate = list.some((x) => x.goal.direction === 'avoid' && dayRows.some((r) => isEstimate(x.goal, r.product) && !mayContainGluten(r.product)));

  return (
    <div className="patient">
      <header className="patient-head">
        <div>
          <h1>{link.name || 'Unnamed patient'}</h1>
          <p className="muted">Sharing since {new Date(link.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · logged on {loggedDays.length} of the last 14 days</p>
        </div>
        <button className="link danger" onClick={onRevoke}>End link</button>
      </header>

      {failed ? (
        <div className="load-error">
          <p className="error">Could not refresh this patient's data. You see what was loaded before.</p>
          <button className="link" onClick={retry}>Try again</button>
        </div>
      ) : null}

      <section className="cards">
        {list.map((x) => (
          <div key={x.goal.id} className="card stat">
            <div className="muted small">{x.goal.name}{x === main ? ' · main goal' : ''}</div>
            <div className="stat-value">
              {(() => {
                const a = avg(x.goal);
                if (!loggedDays.length) return '–';
                if (a === null) return 'unknown';
                return x.goal.direction === 'avoid' ? `${Math.round(a * 10) / 10}` : `${hasEstimates(x.goal) ? '≈ ' : ''}${fmt(x.goal, a)}`;
              })()}
              <span className="muted small"> avg/day</span>
            </div>
            <div className="muted small">
              {x.goal.direction === 'avoid' ? 'products with or possibly with gluten per logged day' :`${x.goal.direction === 'min' ? 'goal' : 'target'} ${fmtTargetOf(x.goal, x.target)}`}
            </div>
          </div>
        ))}
      </section>

      <section className="card">
        <h3>{main.goal.nutrient} per day, last 14 days</h3>
        <div className="chart" role="img" aria-label={`${main.goal.nutrient} per day`}>
          {main.goal.direction !== 'avoid' ? (
            <div className="target-line" style={{ bottom: `${(targetOf(main) / maxVal) * 100}%` }}>
              <span>{fmtTargetOf(main.goal, main.target, true)}</span>
            </div>
          ) : null}
          {days.map((d) => {
            const t = totalFor(main.goal, byDay(d));
            const v = countedTotal(main.goal, t); // gluten: with or possibly with gluten
            const has = byDay(d).length > 0;
            const over = main.goal.direction === 'max' && t.total > targetOf(main);
            const value = main.goal.direction === 'avoid'
              ? `${t.total} with gluten${t.traces ? `, ${t.traces} may contain gluten` : ''}`
              : `${t.estimated ? '≈ ' : ''}${fmt(main.goal, t.total)}`;
            return (
              <button key={d} className={`bar-col ${d === day ? 'on' : ''}`} onClick={() => setDay(d)} title={`${d}: ${has ? value : 'nothing logged'}`}>
                <div className="bar-area">
                  <div className={`bar ${over ? 'over' : ''} ${has ? '' : 'none'}`} style={{ height: `${has ? Math.max(2, (v / maxVal) * 100) : 0}%` }} />
                </div>
                <span className="bar-label">{new Date(d).toLocaleDateString('en-GB', { weekday: 'narrow' })}<br />{Number(d.slice(8))}</span>
              </button>
            );
          })}
        </div>
        <p className="muted small">Click a day to see what was eaten. Unknown values are not counted.</p>
      </section>

      <div className="two">
        <section className="card">
          <h3>{new Date(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          {dayRows.length === 0 ? <p className="muted">Nothing logged.</p> : null}
          {MEALS.map((m) => {
            const rows = dayRows.filter((r) => r.meal === m.id);
            if (!rows.length) return null;
            const mealTotal = totalFor(main.goal, rows);
            return (
              <div key={m.id} className="meal">
                <div className="meal-head">
                  <b>{m.label}</b>
                  {main.goal.direction !== 'avoid' ? <span className="muted small">{mealTotal.estimated ? '≈ ' : ''}{fmt(main.goal, mealTotal.total, true)} {main.goal.nutrient.toLowerCase()}</span> : null}
                </div>
                <table>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.client_id}>
                        <td className="thumb">{r.product.imageUrl ? <img src={r.product.imageUrl} alt="" /> : null}</td>
                        <td>
                          <div>{r.product.name}</div>
                          <div className="muted small">
                            {brandLabel(r.product)}
                            {r.group_name ? ` · part of “${r.group_name}”` : ''}
                          </div>
                        </td>
                        <td className="num">
                          {r.portion ? `${r.portion.count} × ${r.portion.label} ` : ''}
                          <span className="muted">({Number(r.grams)} {r.product.unit ?? 'g'})</span>
                        </td>
                        {list.map((x) => (
                          <td key={x.goal.id} className="num" title={x.goal.nutrient}>
                            <Amount goal={x.goal} product={r.product} grams={Number(r.grams)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
          {dayRows.length ? (
            <div className="day-total">
              {list.map((x) => {
                const t = totalFor(x.goal, dayRows);
                return (
                  <span key={x.goal.id}>
                    {x.goal.nutrient}: <b>{x.goal.direction === 'avoid' ? `${t.total} with gluten` : `${t.estimated ? '≈ ' : ''}${fmt(x.goal, t.total)}`}</b>
                    {t.unknown ? <span className="muted"> ({t.unknown} unknown)</span> : null}
                    {t.traces ? <span className="warn-text"> ({t.traces} may contain gluten)</span> : null}
                    {t.estimated ? <span className="muted"> (includes {t.estimated} estimate{t.estimated === 1 ? '' : 's'})</span> : null}
                  </span>
                );
              })}
            </div>
          ) : null}
          {dayPotassiumEstimate || dayGlutenEstimate ? (
            <p className="muted small">
              {dayPotassiumEstimate ? '≈ Potassium estimated from a similar generic food chosen by the patient (the product has no potassium value). ' : ''}
              {dayGlutenEstimate ? '* Gluten estimated from the type of food (CoFID and NEVO have no allergen data).' : ''}
            </p>
          ) : null}
        </section>

        <section className="card">
          <h3>Biggest {main.goal.nutrient.toLowerCase()} sources</h3>
          <p className="muted small">Last 14 days</p>
          {top.length === 0 ? <p className="muted">No data yet.</p> : null}
          {main.goal.direction !== 'avoid' ? top.map(([name, v]) => (
            <div key={name} className="source">
              <div className="source-row"><span>{name}</span><b>{estimatedSources.has(name) ? '≈ ' : ''}{Math.round((v / topTotal) * 100)}%</b></div>
              <div className="track"><div className="fill" style={{ width: `${(v / topTotal) * 100}%` }} /></div>
            </div>
          )) : <p className="muted">Not applicable for gluten-free.</p>}
        </section>
      </div>

      <p className="muted small disclaimer">MediPlate shows what the patient logged, based on Open Food Facts, product labels and generic food tables: McCance and Widdowson's CoFID 2021 (OHID) for the UK and NEVO-online (RIVM) for the Netherlands. Values can be incomplete; ≈ and * mark estimates; targets marked as default are [placeholder] values.</p>
    </div>
  );
}
