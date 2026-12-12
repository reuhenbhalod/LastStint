// The admin page (/admin): for the people running the game. Sign in with an account on the
// Worker's ADMIN_EMAILS list. The tabs (docs/admin-v2-spec.md, docs/admin-tracking-spec.md T5),
// in four groups, each shown only once the server has confirmed the sign-in is an admin's:
//   Players: Overview (/admin, OverviewPage.tsx: who plays, from where, how far they get),
//     Players, Runs, Versus and Stats.
//   Content: Today (/admin/today, the health check and the announcement), Schedule
//     (/admin/schedule, SchedulePage.tsx; on localhost its race list works without signing in)
//     and Eras.
//   Growth: Marketing (/admin/marketing, MarketingPage.tsx: the marketing agent's approval queue,
//     kill switch, caps and budget, through the marketing Worker; laststint-marketing spec §11.8).
//   Support: Tickets and Log.
// Each is its own *Page.tsx, built from the shared layout in kit.tsx.
// The marketing browser run signs in with its own account (the Worker's MARKETING_RUN_EMAILS;
// /api/admin/me says role 'run'): it sees only the Marketing tab, without the owner's buttons.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AUTH0_ENABLED, completeLogin, idToken, login } from '../account/auth0.js';
import { GOOGLE_CLIENT_ID, loadGoogle } from '../account/google.js';
import { ApiError } from '../api.js';
import { Brand } from '../components/Brand.js';
import { ErasAdminPage } from './ErasAdminPage.js';
import { LogPage } from './LogPage.js';
import { MarketingPage } from './MarketingPage.js';
import { ErrorLine } from './Notice.js';
import { OverviewPage } from './OverviewPage.js';
import { PlayersPage } from './PlayersPage.js';
import { RunsPage } from './RunsPage.js';
import { SchedulePage, adminErrorText } from './SchedulePage.js';
import { StatsPage } from './StatsPage.js';
import { TicketsPage } from './TicketsPage.js';
import { TodayPage } from './TodayPage.js';
import { VersusAdminPage } from './VersusAdminPage.js';
import { adminCall, adminToken, setAdminToken } from './session.js';
import { btn } from './ui.js';

export type Tab =
  | 'overview'
  | 'players'
  | 'runs'
  | 'versus'
  | 'stats'
  | 'today'
  | 'schedule'
  | 'eras'
  | 'marketing'
  | 'tickets'
  | 'log';

export type TabGroup = 'Players' | 'Content' | 'Growth' | 'Support';
export const GROUPS: TabGroup[] = ['Players', 'Content', 'Growth', 'Support'];

export const TABS: Array<{ id: Tab; label: string; href: string; group: TabGroup }> = [
  { id: 'overview', label: 'Overview', href: '/admin', group: 'Players' },
  { id: 'players', label: 'Players', href: '/admin/players', group: 'Players' },
  { id: 'runs', label: 'Runs', href: '/admin/runs', group: 'Players' },
  { id: 'versus', label: 'Versus', href: '/admin/versus', group: 'Players' },
  { id: 'stats', label: 'Stats', href: '/admin/stats', group: 'Players' },
  { id: 'today', label: 'Today', href: '/admin/today', group: 'Content' },
  { id: 'schedule', label: 'Schedule', href: '/admin/schedule', group: 'Content' },
  { id: 'eras', label: 'Eras', href: '/admin/eras', group: 'Content' },
  { id: 'marketing', label: 'Marketing', href: '/admin/marketing', group: 'Growth' },
  { id: 'tickets', label: 'Tickets', href: '/admin/tickets', group: 'Support' },
  { id: 'log', label: 'Log', href: '/admin/log', group: 'Support' },
];

/** The admin tab the URL asks for: /admin/<tab>; /admin, /admin/overview or anything else is the Overview. */
export function adminTab(pathname: string): Tab {
  const m = /^\/admin\/([a-z]+)\/?$/.exec(pathname);
  return TABS.find((t) => t.id === m?.[1])?.id ?? 'overview';
}

function SignIn({ onToken }: { onToken: (t: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  useEffect(() => {
    let alive = true;
    loadGoogle().then(
      (g) => {
        if (!alive || !el.current) return;
        g.initialize({ client_id: GOOGLE_CLIENT_ID, callback: (r) => cb.current(r.credential) });
        g.renderButton(el.current, { theme: 'filled_black', size: 'large', shape: 'pill' });
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);
  return <div ref={el} className="gsi-button min-h-[40px]" />;
}

export function AdminPage() {
  const tab = adminTab(location.pathname);
  // /admin/overview is an alias of /admin (docs/admin-tracking-spec.md T5).
  useEffect(() => {
    if (/^\/admin\/overview\/?$/.test(location.pathname)) history.replaceState(null, '', '/admin');
  }, []);
  const [token, setToken] = useState(adminToken);
  // Auth0: back from its login page, or already signed in to it (another tab), the ID token
  // is the admin token (docs/auth0-spec.md).
  useEffect(() => {
    if (!AUTH0_ENABLED || token) return;
    let alive = true;
    (async () => (await completeLogin()) ?? (await idToken()))().then(
      (t) => {
        if (!alive || !t) return;
        setAdminToken(t);
        setToken(t);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [token]);
  const [me, setMe] = useState<{ email: string; role?: 'owner' | 'run' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const local = import.meta.env.DEV;

  // Check the token with the server.
  useEffect(() => {
    if (!token) return;
    setError(null);
    adminCall<{ email: string; role?: 'owner' | 'run' }>('/api/admin/me').then(
      (r) => setMe(r),
      (e) => {
        if (e instanceof ApiError && e.status === 401) {
          setAdminToken(null);
          setToken(null);
        }
        setError(adminErrorText(e));
      },
    );
  }, [token]);

  const signedIn = !!token && !!me;
  // The browser run's account: the Marketing tab only.
  const runOnly = me?.role === 'run';
  const tabs = runOnly ? TABS.filter((t) => t.id === 'marketing') : TABS;
  // It sees Marketing wherever it lands, so the address says so too.
  useLayoutEffect(() => {
    if (runOnly && !/^\/admin\/marketing\/?$/.test(location.pathname))
      history.replaceState(null, '', '/admin/marketing');
  }, [runOnly]);
  const groups = GROUPS.filter((g) => tabs.some((t) => t.group === g));
  // Keep the open tab in view in the tab bar (it scrolls sideways when the tabs don't fit).
  const showNav = signedIn || local;
  const nav = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the open tab changes
  useEffect(() => {
    if (!showNav) return;
    const bar = nav.current;
    const on = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !on) return;
    if (
      on.offsetLeft < bar.scrollLeft ||
      on.offsetLeft + on.offsetWidth > bar.scrollLeft + bar.clientWidth
    ) {
      bar.scrollLeft = on.offsetLeft - 16;
    }
  }, [tab, showNav]);

  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--rule)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <span className="flex items-baseline gap-2">
            <a href="/" className="disp wide text-[20px] leading-none">
              <Brand />
            </a>
            <span className="eyebrow">Admin</span>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-[13px]">
            {me && (
              <span className="min-w-0 max-w-[14rem] truncate text-[var(--muted)]">{me.email}</span>
            )}
            {token && (
              <button
                type="button"
                className={btn}
                onClick={() => {
                  setAdminToken(null);
                  setToken(null);
                  setMe(null);
                }}
              >
                Sign out
              </button>
            )}
            <a href="/" className={btn}>
              Back to the game
            </a>
          </span>
        </div>
        {/* The tabs show once the server confirms an admin (on localhost, always, for the
            sign-in-free race list), in four groups. On a phone each group is a row with its
            label, the links wrapping beside it, so every tab stays in view; from sm the groups
            sit in one row, split by a thin rule, scrolling sideways if they must. */}
        {showNav && (
          <nav
            ref={nav}
            aria-label="Admin"
            className="mx-auto flex max-w-6xl flex-col gap-1 px-4 pb-1 sm:flex-row sm:items-center sm:gap-0 sm:overflow-x-auto sm:px-6 sm:pb-0"
          >
            {groups.map((g, i) => (
              <div
                key={g}
                // A labelled group of links, not form fields, so no <fieldset>.
                // biome-ignore lint/a11y/useSemanticElements: see above
                role="group"
                aria-labelledby={`admin-group-${g}`}
                className={`flex items-start gap-x-1 sm:shrink-0 sm:items-center ${i > 0 ? 'sm:ml-3 sm:border-l sm:border-[var(--rule)] sm:pl-3' : ''}`}
              >
                <span
                  id={`admin-group-${g}`}
                  className="eyebrow w-[4.75rem] shrink-0 pt-[11px] !text-[10px] sm:w-auto sm:pt-0 sm:pr-1"
                >
                  {g}
                </span>
                <div className="flex flex-wrap gap-x-0.5 sm:flex-nowrap">
                  {tabs
                    .filter((t) => t.group === g)
                    .map((t) => (
                      <a
                        key={t.id}
                        href={t.href}
                        aria-current={tab === t.id || runOnly ? 'page' : undefined}
                        className={`-mb-px shrink-0 border-b-2 px-2.5 py-2 text-[13px] font-semibold ${
                          tab === t.id || runOnly
                            ? 'border-[var(--you)] text-[var(--ink)]'
                            : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {t.label}
                      </a>
                    ))}
                </div>
              </div>
            ))}
          </nav>
        )}
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
        {!token && (
          <section className="card flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="disp m-0 text-[22px] leading-none">Admin sign-in</h1>
              <p className="m-0 mt-1 text-[14px] text-[var(--muted)]">
                Sign in with an account on the admin list.
                {local && tab === 'schedule'
                  ? ' On localhost you can play any race without signing in.'
                  : ''}
              </p>
            </div>
            {AUTH0_ENABLED ? (
              <button
                type="button"
                onClick={() => login()}
                className="disp rounded-full bg-[#EEF1EF] px-5 py-2 text-[14px] text-[#0B0E0D] hover:bg-white"
              >
                Sign in
              </button>
            ) : GOOGLE_CLIENT_ID ? (
              <SignIn
                onToken={(t) => {
                  setAdminToken(t);
                  setToken(t);
                }}
              />
            ) : (
              <span className="text-[13px] text-[var(--muted)]">Sign-in isn’t set up.</span>
            )}
          </section>
        )}
        <ErrorLine text={error} />

        {tab !== 'schedule' && token && !me && !error && (
          <p className="m-0 text-[14px] text-[var(--muted)]">Checking your sign-in…</p>
        )}
        {runOnly && <MarketingPage access="run" />}
        {signedIn && !runOnly && tab === 'overview' && <OverviewPage />}
        {signedIn && !runOnly && tab === 'today' && <TodayPage />}
        {signedIn && !runOnly && tab === 'eras' && <ErasAdminPage />}
        {signedIn && !runOnly && tab === 'runs' && <RunsPage />}
        {signedIn && !runOnly && tab === 'players' && <PlayersPage />}
        {signedIn && !runOnly && tab === 'versus' && <VersusAdminPage />}
        {signedIn && !runOnly && tab === 'stats' && <StatsPage />}
        {signedIn && !runOnly && tab === 'tickets' && <TicketsPage />}
        {signedIn && !runOnly && tab === 'marketing' && <MarketingPage />}
        {signedIn && !runOnly && tab === 'log' && <LogPage />}
        {tab === 'schedule' && !runOnly && (signedIn || local) && (
          <SchedulePage signedIn={signedIn} />
        )}
      </main>
    </div>
  );
}
