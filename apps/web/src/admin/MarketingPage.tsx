// The admin page's Marketing tab (/admin/marketing, laststint-marketing docs/spec.md §11.8): the
// approval queue of what the marketing agent drafted (approve, edit then approve, skip, never
// this target), the kill switch, today's caps and the budget, the items you send by hand, what
// was sent this week, the settings and the creators waiting for an email. Everything goes
// through /api/admin/marketing/* (marketing.ts) to the marketing Worker, which does the sending
// and re-checks every rule; this page only asks it. Until that Worker is connected the proxy
// answers 503 marketing-off and the page says so.

import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api.js';
import { ErrorLine, NoteLine } from './Notice.js';
import { DataTable, Empty, Loading, PAGE, PageHeader, Section, StatGrid, Tile } from './kit.js';
import {
  type BrowserItem,
  type Claim,
  type Contact,
  DRAFT_KINDS,
  type MarketingSettings,
  type MarketingSummary,
  PLATFORM_NAMES,
  type QueueItemView,
  type RedditCheck,
  approveItem,
  browserState,
  bucketLabel,
  budgetPercent,
  canEdit,
  capText,
  checkList,
  claimItem,
  copyText,
  createDraft,
  draftInput,
  draftText,
  editableFields,
  expiresLabel,
  fieldLabel,
  getChecks,
  getClaimable,
  getContacts,
  getQueue,
  getSettings,
  getSummary,
  isHttpsUrl,
  keepClaim,
  kindLabel,
  leaseText,
  markFailed,
  markPosted,
  markReplied,
  markSent,
  mediaUrl,
  needsEmail,
  neverTarget,
  platformsOf,
  recentSent,
  recordCheck,
  redditChecks,
  releaseItem,
  resultText,
  safeHref,
  saveContactEmail,
  saveSettings,
  savedClaims,
  setKill,
  settingsPatch,
  skipItem,
  statsText,
  taskFields,
  usd,
} from './marketing.js';
import { shortDate } from './players.js';
import { errorText } from './tickets.js';
import { btn, danger, field, inlineField, primary } from './ui.js';

const isOff = (e: unknown) => e instanceof ApiError && e.code === 'marketing-off';

/** An error's line, with a refused edit's reasons. */
function failText(e: unknown): string {
  const reasons = (e as { reasons?: string[] })?.reasons ?? [];
  const base = errorText(e);
  return reasons.length ? `${base} ${reasons.join('; ')}` : base;
}

/** A link out (target, result), opened in a new tab; plain text when the URL isn't http(s). */
function Out({ href, children }: { href: string | null | undefined; children: React.ReactNode }) {
  const safe = safeHref(href);
  if (!safe) return <span>{children}</span>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      className="break-words underline underline-offset-2"
    >
      {children}
    </a>
  );
}

function Media({ keys }: { keys: string[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  const joined = keys.join(',');
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    Promise.all(joined ? joined.split(',').map(mediaUrl) : []).then((r) => {
      for (const u of r) if (u) made.push(u);
      if (alive) setUrls(made);
    });
    return () => {
      alive = false;
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [joined]);
  if (!keys.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {urls.map((u, i) => (
        <img
          key={u}
          src={u}
          alt={`Attachment ${i + 1} of the draft`}
          className="max-h-40 max-w-full rounded-md border border-[var(--rule)]"
        />
      ))}
      {urls.length < keys.length && (
        <span className="text-[12px] text-[var(--muted)]">
          {keys.length} image{keys.length === 1 ? '' : 's'} attached
        </span>
      )}
    </div>
  );
}

function TargetInfoBlock({ item }: { item: QueueItemView }) {
  const t = item.targetInfo;
  if (!t) return null;
  return (
    <div className="flex flex-col gap-1 rounded-md bg-[var(--card-2)] px-3 py-2 text-[13px]">
      {t.subreddit && (
        <p className="m-0">
          <b>r/{t.subreddit.name} rules:</b> {t.subreddit.rulesSummary || 'not summarised'}
          {t.subreddit.rulesFetchedAt && (
            <span className="text-[var(--muted)]">
              {' '}
              (read {shortDate(t.subreddit.rulesFetchedAt)})
            </span>
          )}
        </p>
      )}
      {t.x && (
        <p className="m-0 whitespace-pre-wrap break-words">
          <b>{t.x.author ? `@${t.x.author}` : 'The post'}:</b> {t.x.text}
        </p>
      )}
      {t.creator && (
        <p className="m-0">
          <b>{t.creator.name}</b>
          {typeof t.creator.audience === 'number' &&
            ` · ${t.creator.audience.toLocaleString('en-GB')} subscribers`}
          {typeof t.creator.fit === 'number' && ` · fit ${t.creator.fit}/5`}
          {t.creator.hook && ` · ${t.creator.hook}`}
        </p>
      )}
    </div>
  );
}

function QueueCard({ item, now }: { item: QueueItemView; now: number }) {
  const [editing, setEditing] = useState(false);
  const fields = editableFields(item.kind);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f, String(item.payload?.[f] ?? '')])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; url?: string | null } | null>(null);
  const checks = checkList(item.checks);
  const media = Array.isArray(item.payload?.media_keys)
    ? (item.payload.media_keys as unknown[]).map(String)
    : [];
  const label = `${kindLabel(item.kind, item.platform)} to ${item.target_label}`;

  const act = async (f: () => Promise<QueueItemView | null>, after?: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await f();
      setEditing(false);
      setDone(r ? { text: resultText(r), url: r.result_url } : { text: after ?? 'Done' });
    } catch (e) {
      setError(failText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      aria-label={label}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--rule)] p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[13px] font-semibold">
          {PLATFORM_NAMES[item.platform] ?? item.platform} · {kindLabel(item.kind, item.platform)}
        </span>
        <span className="text-[12px] text-[var(--muted)]">
          {expiresLabel(item.expires_at, now)}
        </span>
      </div>
      <p className="m-0 text-[14px]">
        <span className="text-[var(--muted)]">To </span>
        <Out href={item.target_url}>{item.target_label}</Out>
      </p>
      <TargetInfoBlock item={item} />
      {editing ? (
        <div className="flex flex-col gap-2">
          {fields.map((f) => (
            <label key={f} className="flex flex-col gap-1 text-[13px]">
              {fieldLabel(f)}
              <textarea
                className={field}
                rows={f === 'body' ? 8 : f === 'text' ? 4 : 2}
                value={values[f] ?? ''}
                onChange={(e) => setValues({ ...values, [f]: e.target.value })}
              />
            </label>
          ))}
        </div>
      ) : (
        <p className="m-0 whitespace-pre-wrap break-words rounded-md border border-[var(--rule)] px-3 py-2 text-[14px]">
          {draftText(item)}
        </p>
      )}
      <Media keys={media} />
      <p className="m-0 text-[13px]">
        <b>Why:</b> {item.rationale}
      </p>
      {item.risk_note && (
        <p className="m-0 text-[13px] text-[var(--flag)]">
          <b>Risk:</b> {item.risk_note}
        </p>
      )}
      {checks.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12px]" aria-label="Checks">
          {checks.map((c) => (
            <li key={c.name} className={c.pass ? '' : 'text-[var(--flag)]'}>
              {c.pass ? '✓' : '✗'} {c.name}
              {c.detail ? ` (${c.detail})` : ''}
            </li>
          ))}
        </ul>
      )}
      <ErrorLine text={error} />
      {done ? (
        <output className="m-0 block text-[14px] font-semibold">
          {done.text}
          {done.url && (
            <>
              {' '}
              · <Out href={done.url}>Open what was sent</Out>
            </>
          )}
        </output>
      ) : (
        <div className="flex flex-wrap gap-2">
          {editing ? (
            <>
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() => act(() => approveItem(item.id, values))}
              >
                Approve edited
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                Cancel edit
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() => act(() => approveItem(item.id))}
              >
                Approve
              </button>
              {canEdit(item.kind) && (
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => act(() => skipItem(item.id).then(() => null), 'Skipped')}
              >
                Skip
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Never contact ${item.target_label} again? This skips every waiting item for it too.`,
                    )
                  ) {
                    return;
                  }
                  act(
                    () => neverTarget(item.id).then(() => null),
                    'Skipped, and this target is on the never list',
                  );
                }}
              >
                Never this target
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

function Queue({
  items,
  now,
  reload,
}: { items: QueueItemView[]; now: number; reload: () => void }) {
  const [platform, setPlatform] = useState('all');
  const platforms = platformsOf(items);
  const shown = [...items]
    .filter((i) => platform === 'all' || i.platform === platform)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const chip = (id: string, name: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={platform === id}
      className={`${btn} ${platform === id ? '!border-[var(--you)] bg-[color-mix(in_srgb,var(--you)_14%,transparent)]' : ''}`}
      onClick={() => setPlatform(id)}
    >
      {name}
    </button>
  );
  return (
    <Section
      title="Queue"
      sub="What the agent drafted and wants your OK on, newest first. The marketing Worker checks every rule again when it sends."
      right={
        <div className="flex flex-wrap gap-1.5">
          {platforms.length > 1 && chip('all', 'All')}
          {platforms.length > 1 && platforms.map((p) => chip(p, PLATFORM_NAMES[p] ?? p))}
          <button type="button" className={btn} onClick={reload}>
            Refresh
          </button>
        </div>
      }
    >
      {shown.length === 0 ? (
        <Empty>Nothing waiting for you.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {shown.map((i) => (
            <QueueCard key={i.id} item={i} now={now} />
          ))}
        </div>
      )}
    </Section>
  );
}

function NeedsYouCard({ item }: { item: QueueItemView }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = copyText(item);
  const link = safeHref(item.result_url) ?? safeHref(item.target_url);
  return (
    <article
      aria-label={`${kindLabel(item.kind, item.platform)} to ${item.target_label}`}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--rule)] p-3"
    >
      <span className="text-[13px] font-semibold">
        {kindLabel(item.kind, item.platform)} · {item.target_label}
      </span>
      {item.status_reason && (
        <span className="text-[12px] text-[var(--muted)]">{item.status_reason}</span>
      )}
      <p className="m-0 whitespace-pre-wrap break-words rounded-md border border-[var(--rule)] px-3 py-2 text-[14px]">
        {text}
      </p>
      <ErrorLine text={error} />
      <NoteLine text={note} />
      <div className="flex flex-wrap gap-2">
        {link && (
          <a href={link} target="_blank" rel="noopener noreferrer" className={btn}>
            Open the prefilled page
          </a>
        )}
        <button
          type="button"
          className={btn}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setNote('Copied.');
            } catch {
              setError('Couldn’t copy: select the text and copy it.');
            }
          }}
        >
          Copy text
        </button>
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={async () => {
            const url = window.prompt('Paste the link to what you sent (https://…)')?.trim();
            if (!url) return;
            if (!isHttpsUrl(url)) {
              setError('That isn’t an https:// link.');
              return;
            }
            setBusy(true);
            setError(null);
            try {
              await markSent(item.id, url);
              setNote('Marked sent.');
            } catch (e) {
              setError(failText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Mark sent
        </button>
      </div>
    </article>
  );
}

function SettingsForm({ onSaved }: { onSaved: () => void }) {
  const [saved, setSaved] = useState<MarketingSettings | null>(null);
  const [draft, setDraft] = useState<MarketingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getSettings().then(
      (s) => {
        setSaved(s);
        setDraft(s);
      },
      (e) => setError(failText(e)),
    );
  }, []);
  if (!draft || !saved) return error ? <ErrorLine text={error} /> : <Loading />;
  const patch = settingsPatch(saved, draft);
  const changed = Object.keys(patch).length > 0;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        setNote(null);
        try {
          await saveSettings(patch);
          setSaved(draft);
          setNote('Saved.');
          onSaved();
        } catch (err) {
          setError(failText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[13px]">
          Own X posts need approval until (PT date; empty: always)
          <input
            type="date"
            className={field}
            value={draft.x_approval_until}
            onChange={(e) => setDraft({ ...draft, x_approval_until: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px]">
          Reddit mode
          <select
            className={field}
            value={draft.reddit_mode}
            onChange={(e) =>
              setDraft({ ...draft, reddit_mode: e.target.value === 'manual' ? 'manual' : 'api' })
            }
          >
            <option value="api">API (posts from your account)</option>
            <option value="manual">Manual (a prefilled link you post)</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[13px]">
          Monthly budget (USD)
          <input
            type="number"
            min={0}
            step="1"
            className={field}
            value={draft.monthly_budget_usd}
            onChange={(e) => setDraft({ ...draft, monthly_budget_usd: Number(e.target.value) })}
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px]">
          Postal address (email footer; emails aren’t sent while it’s empty)
          <textarea
            className={field}
            rows={2}
            value={draft.postal_address}
            onChange={(e) => setDraft({ ...draft, postal_address: e.target.value })}
          />
        </label>
      </div>
      {Object.keys(draft.caps).length > 0 && (
        <DataTable
          caption="Daily caps"
          head={['Cap', 'Per day', 'Lower to']}
          text={[0]}
          rows={Object.entries(saved.caps).map(([k, v]) => [
            bucketLabel(k),
            v,
            <input
              key={k}
              type="number"
              min={0}
              max={v}
              aria-label={`Lower ${bucketLabel(k)}`}
              className={`${inlineField} w-20 text-right`}
              value={draft.caps[k] ?? v}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  caps: { ...draft.caps, [k]: Math.min(v, Math.max(0, Number(e.target.value))) },
                })
              }
            />,
          ])}
        />
      )}
      <ErrorLine text={error} />
      <NoteLine text={note} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={primary} disabled={busy || !changed}>
          Save settings
        </button>
        <span className="text-[12px] text-[var(--muted)]">
          Caps can only be lowered here. The sender mode is a Worker setting (setup.md).
        </span>
      </div>
    </form>
  );
}

function ContactRow({ c }: { c: Contact }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ note?: string; error?: string }>({});
  return (
    <div className="flex flex-col gap-1.5 border-b border-[var(--rule)] py-2 last:border-b-0">
      <span className="text-[14px] font-semibold">
        <Out href={c.url}>{c.name}</Out>
        {typeof c.audience === 'number' && (
          <span className="font-normal text-[var(--muted)]">
            {' '}
            · {c.audience.toLocaleString('en-GB')} subscribers
          </span>
        )}
      </span>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await saveContactEmail(c.id, email.trim());
            setState({ note: 'Saved.' });
          } catch (err) {
            setState({ error: failText(err) });
          }
        }}
      >
        <input
          type="email"
          required
          aria-label={`Email for ${c.name}`}
          placeholder="name@example.com"
          className={`${inlineField} min-w-0 flex-1`}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button type="submit" className={btn}>
          Save email
        </button>
      </form>
      <ErrorLine text={state.error ?? null} />
      <NoteLine text={state.note ?? null} />
    </div>
  );
}

function Connections({ s }: { s: MarketingSummary }) {
  const rows: Array<[string, keyof MarketingSummary['connections']]> = [
    ['X', 'x'],
    ['Reddit', 'reddit'],
    ['Gmail', 'google'],
    ['YouTube', 'youtube'],
  ];
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[13px] font-semibold">
      {rows.map(([name, key]) => {
        const c = s.connections?.[key];
        return (
          <li key={key} className={c?.connected ? '' : 'text-[var(--flag)]'}>
            {c?.connected ? '✓' : '✗'} {name}
            {c?.connected
              ? c.account
                ? ` (${c.account})`
                : ''
              : `: ${c?.problem || 'not connected'}`}
          </li>
        );
      })}
    </ul>
  );
}

/** A field from a claimed task: its text in a read-only box, and a Copy button named for it. */
function CopyField({ label, value }: { label: string; value: string }) {
  const [note, setNote] = useState<string | null>(null);
  const id = `copy-${label.replace(/\W+/g, '-').toLowerCase()}-${value.length}`;
  return (
    <div className="flex flex-col gap-1 text-[13px]">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <textarea
        id={id}
        readOnly
        className={field}
        rows={Math.min(
          10,
          Math.max(1, Math.ceil(value.length / 60) + (value.match(/\n/g)?.length ?? 0)),
        )}
        value={value}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btn}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setNote('Copied.');
            } catch {
              setNote('Couldn’t copy: select the text and copy it.');
            }
          }}
        >
          Copy {label.toLowerCase()}
        </button>
        {note && <output className="text-[12px] text-[var(--muted)]">{note}</output>}
      </div>
    </div>
  );
}

/**
 * One item for the Chrome run (Amendment H1.2): Claim (the Worker re-checks everything, takes a
 * cap slot and gives a 15-minute lease and the exact task), then Mark posted with the post's
 * link, Mark failed with a reason, or Release when nothing was tried. Names stay the same on
 * every card; the card's own name says which item it is.
 */
function BrowserCard({
  item,
  initial,
  now,
}: {
  item: BrowserItem | QueueItemView;
  initial: Claim | null;
  now: number;
}) {
  const [claim, setClaim] = useState<Claim | null>(initial);
  const [status, setStatus] = useState<string>(item.status);
  const [url, setUrl] = useState('');
  const [reason, setReason] = useState('');
  const [landed, setLanded] = useState<'no' | 'unknown'>('unknown');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const label = `${kindLabel(item.kind, item.platform)} to ${item.target_label}`;
  const leaseEnds =
    claim?.lease_expires_at ?? ('lease_expires_at' in item ? item.lease_expires_at : null);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(failText(e));
    } finally {
      setBusy(false);
    }
  };
  const finish = (next: { status: string }, keep = false) => {
    setStatus(next.status);
    if (!keep) {
      keepClaim(item.id, null);
      setClaim(null);
    }
  };

  return (
    <article
      aria-label={label}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--rule)] p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[13px] font-semibold">{label}</span>
        <output aria-label="State" className="text-[12px] font-semibold">
          {browserState(status as QueueItemView['status'])}
        </output>
      </div>
      <p className="m-0 text-[13px] text-[var(--muted)]">
        {expiresLabel(item.expires_at, now)}
        {'capRemaining' in item && ` · ${item.capRemaining} left in today’s cap`}
      </p>
      {status === 'sending' && leaseEnds && (
        <p className="m-0 text-[13px] font-semibold">{leaseText(leaseEnds, Date.now())}</p>
      )}
      {!claim && status !== 'sending' && (
        <p className="m-0 whitespace-pre-wrap break-words rounded-md border border-[var(--rule)] px-3 py-2 text-[14px]">
          {draftText(item)}
        </p>
      )}
      {claim && (
        <div className="flex flex-col gap-2">
          <a
            href={safeHref(claim.task.open_url)}
            target="_blank"
            rel="noopener noreferrer"
            className={btn}
          >
            Open the page to post
          </a>
          {taskFields(claim.task).map((f) => (
            <CopyField key={f.key} label={f.label} value={f.value} />
          ))}
          {(claim.task.media ?? []).length > 0 && (
            <p className="m-0 text-[13px]">
              Attach:{' '}
              {(claim.task.media ?? []).map((m, i) => (
                <span key={m.key}>
                  {i > 0 && ', '}
                  <Out href={m.url}>image {m.key}</Out>
                </span>
              ))}
            </p>
          )}
          {claim.task.notes.length > 0 && (
            <ul className="m-0 pl-5 text-[13px]" aria-label="Notes">
              {claim.task.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ErrorLine text={error} />
      {resultUrl && (
        <p className="m-0 text-[13px]">
          <Out href={resultUrl}>Open what was posted</Out>
        </p>
      )}
      {status === 'approved' && !claim && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() =>
              run(async () => {
                const c = await claimItem(item.id);
                if (c.item.status !== 'sending') {
                  setStatus(c.item.status);
                  return;
                }
                keepClaim(item.id, c);
                setClaim(c);
                setStatus('sending');
              })
            }
          >
            Claim
          </button>
        </div>
      )}
      {status === 'sending' && !claim && (
        <p className="m-0 text-[13px] text-[var(--muted)]">
          Claimed{'claimed_by' in item && item.claimed_by ? ` by ${item.claimed_by}` : ''} in
          another tab. Let the lease run out; the item then comes to Needs you.
        </p>
      )}
      {status === 'sending' && claim && (
        <div className="flex flex-col gap-3 border-t border-[var(--rule)] pt-3">
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!isHttpsUrl(url.trim())) {
                setError('The posted URL must be an https:// link.');
                return;
              }
              run(async () => {
                const r = await markPosted(item.id, claim.lease_id, url.trim());
                setResultUrl(url.trim());
                finish(r.item);
              });
            }}
          >
            <label className="flex flex-col gap-1 text-[13px]">
              Posted URL
              <input
                type="url"
                className={field}
                placeholder="https://…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <div>
              <button type="submit" className={primary} disabled={busy}>
                Mark posted
              </button>
            </div>
          </form>
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!reason.trim()) {
                setError('Say what went wrong first.');
                return;
              }
              run(async () => {
                const r = await markFailed(
                  item.id,
                  claim.lease_id,
                  reason.trim().slice(0, 300),
                  landed,
                );
                finish(r.item);
              });
            }}
          >
            <label className="flex flex-col gap-1 text-[13px]">
              Failure reason
              <input
                type="text"
                maxLength={300}
                className={field}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[13px]">
              Did anything get published?
              <select
                className={field}
                value={landed}
                onChange={(e) => setLanded(e.target.value === 'no' ? 'no' : 'unknown')}
              >
                <option value="unknown">Not sure (it may have posted)</option>
                <option value="no">No, the site showed an error before posting</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={danger} disabled={busy}>
                Mark failed
              </button>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await releaseItem(
                      item.id,
                      claim.lease_id,
                      reason.trim().slice(0, 300) || 'stopped before posting',
                    );
                    finish(r.item);
                  })
                }
              >
                Release (nothing was tried)
              </button>
            </div>
          </form>
        </div>
      )}
    </article>
  );
}

function BrowserQueue({
  ready,
  claimed,
  killed,
  now,
  reload,
}: {
  ready: BrowserItem[];
  claimed: QueueItemView[];
  killed: boolean;
  now: number;
  reload: () => void;
}) {
  const saved = savedClaims();
  const ids = new Set(ready.map((i) => i.id));
  const all: Array<BrowserItem | QueueItemView> = [
    ...claimed.filter((i) => !ids.has(i.id)),
    ...ready,
  ];
  return (
    <Section
      title="Ready to post (browser run)"
      sub="Approved items the Chrome run posts from the logged-in browser. Claim one, post it exactly as shown, then mark it posted with its link, or failed."
      right={
        <button type="button" className={btn} onClick={reload}>
          Refresh ready list
        </button>
      }
    >
      {killed && <ErrorLine text="The kill switch is on: nothing can be claimed." />}
      {all.length === 0 ? (
        <Empty>Nothing ready to post.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {all.map((i) => (
            <BrowserCard key={i.id} item={i} initial={saved[i.id] ?? null} now={now} />
          ))}
        </div>
      )}
    </Section>
  );
}

function NewDraft({ onCreated }: { onCreated: () => void }) {
  const platforms = Object.keys(DRAFT_KINDS);
  const [platform, setPlatform] = useState(platforms[0] as string);
  const kinds = Object.keys(DRAFT_KINDS[platform] ?? {});
  const [kind, setKind] = useState(kinds[0] as string);
  const [values, setValues] = useState<Record<string, string>>({});
  const [rationale, setRationale] = useState('');
  const [campaign, setCampaign] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fields = DRAFT_KINDS[platform]?.[kind] ?? [];
  return (
    <form
      aria-label="New draft"
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setNote(null);
        const r = draftInput(kind, values, rationale, campaign);
        if ('problems' in r) {
          setError(r.problems.join('; '));
          return;
        }
        setBusy(true);
        try {
          const made = await createDraft(r.input);
          setNote(
            `Draft ${made.item_id} queued: ${made.lane} lane, ${made.status}${made.reason ? ` (${made.reason})` : ''}.`,
          );
          setValues({});
          setRationale('');
          setCampaign('');
          onCreated();
        } catch (err) {
          setError(failText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[13px]">
          Draft platform
          <select
            className={field}
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value);
              setKind(Object.keys(DRAFT_KINDS[e.target.value] ?? {})[0] as string);
              setValues({});
            }}
          >
            {platforms.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_NAMES[p] ?? p}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[13px]">
          Draft kind
          <select
            className={field}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setValues({});
            }}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {fields.map((f) => {
        const v = values[f.key] ?? (f.type === 'select' ? (f.options?.[0] ?? '') : '');
        const set = (x: string) => setValues({ ...values, [f.key]: x });
        const name = `${f.label}${f.optional ? ' (optional)' : ''}${f.type === 'datetime' ? ' (UTC)' : ''}`;
        return (
          // The control is one of three elements, chosen below.
          // biome-ignore lint/a11y/noLabelWithoutControl: see above
          <label key={`${kind}-${f.key}`} className="flex flex-col gap-1 text-[13px]">
            {name}
            {f.type === 'textarea' ? (
              <textarea
                className={field}
                rows={f.key === 'body' || f.key === 'posts' ? 8 : 4}
                value={v}
                onChange={(e) => set(e.target.value)}
              />
            ) : f.type === 'select' ? (
              <select className={field} value={v} onChange={(e) => set(e.target.value)}>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={f.type === 'datetime' ? 'datetime-local' : f.type === 'url' ? 'url' : 'text'}
                className={field}
                value={v}
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        );
      })}
      <label className="flex flex-col gap-1 text-[13px]">
        Why (rationale)
        <textarea
          className={field}
          rows={2}
          maxLength={1000}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        Campaign code (optional, e.g. x-daily-41)
        <input
          type="text"
          className={field}
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
        />
      </label>
      <ErrorLine text={error} />
      <NoteLine text={note} />
      <div>
        <button type="submit" className={primary} disabled={busy}>
          Queue draft
        </button>
      </div>
    </form>
  );
}

/** Sent emails: the run marks a creator's reply (or opt-out) after reading the inbox. */
function EmailReplies({ items }: { items: QueueItemView[] }) {
  const emails = items.filter(
    (i) => i.platform === 'email' && typeof i.payload?.contact_id === 'string',
  );
  const [done, setDone] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  if (emails.length === 0) return <Empty>No sent emails to follow.</Empty>;
  const mark = async (contactId: string, optOut: boolean) => {
    setError(null);
    try {
      const r = await markReplied(contactId, optOut);
      setDone({
        ...done,
        [contactId]: r.contact?.status ?? (optOut ? 'do_not_contact' : 'replied'),
      });
    } catch (e) {
      setError(failText(e));
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <ErrorLine text={error} />
      {emails.map((i) => {
        const cid = i.payload.contact_id as string;
        return (
          <div
            key={i.id}
            // A labelled row of buttons, not form fields, so no <fieldset>.
            // biome-ignore lint/a11y/useSemanticElements: see above
            role="group"
            aria-label={`Email to ${i.target_label}`}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] py-2 last:border-b-0"
          >
            <span className="text-[14px]">
              <b>{i.target_label}</b>
              <span className="text-[var(--muted)]"> · sent {shortDate(i.sent_at ?? '')}</span>
            </span>
            {done[cid] ? (
              <output className="text-[13px] font-semibold">
                {done[cid] === 'do_not_contact'
                  ? 'Opted out: never emailed again'
                  : 'Marked replied'}
              </output>
            ) : (
              <span className="flex flex-wrap gap-2">
                <button type="button" className={btn} onClick={() => mark(cid, false)}>
                  Mark replied
                </button>
                <button type="button" className={btn} onClick={() => mark(cid, true)}>
                  Mark replied: opted out
                </button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Posted Reddit items to check for removal (H1.6): the ones the Worker says are due, then the
 * rest of the week's. Mark removed counts toward the sub's two-removals rule (the second makes
 * the sub never); Still live records a check so the item leaves the due list.
 */
function RedditChecks({
  due,
  sent,
  now,
}: {
  due: RedditCheck[];
  sent: QueueItemView[];
  now: number;
}) {
  const [done, setDone] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const list = redditChecks(due, sent, now);
  if (list.length === 0) return <Empty>No posted Reddit items to check.</Empty>;
  const record = async (c: RedditCheck, removed: boolean) => {
    if (
      removed &&
      !window.confirm(
        `Mark this ${c.sub ? `r/${c.sub} ` : ''}item removed? Two removals in one subreddit stop all posting there.`,
      )
    )
      return;
    setError(null);
    try {
      const r = await recordCheck(c.id, removed);
      setDone({
        ...done,
        [c.id]: !removed
          ? 'Checked: still live'
          : r.subNever
            ? `Marked removed: r/${c.sub ?? '?'} is now never`
            : 'Marked removed',
      });
    } catch (e) {
      setError(failText(e));
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <ErrorLine text={error} />
      {list.map((c) => (
        <div
          key={c.id}
          // A labelled row of buttons, not form fields, so no <fieldset>.
          // biome-ignore lint/a11y/useSemanticElements: see above
          role="group"
          aria-label={`Check ${c.target_label}`}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] py-2 last:border-b-0"
        >
          <span className="min-w-0 text-[14px]">
            <b>{c.target_label}</b>
            <span className="text-[var(--muted)]">
              {' '}
              · {kindLabel(c.kind, 'reddit')} · posted {shortDate(c.sent_at ?? '')}
              {c.due ? ' · due a check' : ''}
            </span>{' '}
            <Out href={c.result_url}>Open on Reddit</Out>
          </span>
          {done[c.id] ? (
            <output className="text-[13px] font-semibold">{done[c.id]}</output>
          ) : (
            <span className="flex flex-wrap gap-2">
              {c.due && (
                <button type="button" className={btn} onClick={() => record(c, false)}>
                  Still live
                </button>
              )}
              <button type="button" className={danger} onClick={() => record(c, true)}>
                Mark removed
              </button>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function MarketingPage() {
  const [summary, setSummary] = useState<MarketingSummary | null>(null);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<QueueItemView[] | null>(null);
  const [needs, setNeeds] = useState<QueueItemView[] | null>(null);
  const [sent, setSent] = useState<QueueItemView[] | null>(null);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [ready, setReady] = useState<{ killed: boolean; items: BrowserItem[] } | null>(null);
  const [claimed, setClaimed] = useState<QueueItemView[]>([]);
  const [checks, setChecks] = useState<RedditCheck[]>([]);
  const [killBusy, setKillBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setError(null);
    try {
      setSummary(await getSummary());
      setOff(false);
    } catch (e) {
      if (isOff(e)) {
        setOff(true);
        return;
      }
      setError(failText(e));
      return;
    }
    setNow(Date.now());
    const [p, n, s, c] = await Promise.allSettled([
      getQueue('pending'),
      getQueue('needs_owner'),
      getQueue('sent', 100),
      getContacts(),
    ]);
    if (p.status === 'fulfilled') setPending(p.value);
    if (n.status === 'fulfilled') setNeeds(n.value);
    if (s.status === 'fulfilled') setSent(s.value);
    if (c.status === 'fulfilled') setContacts(c.value);
    const failed = [p, n, s, c].find((r) => r.status === 'rejected') as
      | PromiseRejectedResult
      | undefined;
    if (failed) setError(failText(failed.reason));
    // The browser run's items (H1.3), and those claimed now (best effort: older Workers may
    // not list 'sending').
    const [b, k, ch] = await Promise.allSettled([getClaimable(), getQueue('sending'), getChecks()]);
    // Removal checks (H1.6): best effort, an older Worker has no /browser/checks.
    setChecks(ch.status === 'fulfilled' ? ch.value : []);
    if (b.status === 'fulfilled') setReady(b.value);
    else setError(failText(b.reason));
    setClaimed(
      k.status === 'fulfilled'
        ? k.value.filter((i) => (i.executor ?? 'browser') === 'browser')
        : [],
    );
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const kill = async () => {
    if (!summary) return;
    const on = !summary.killSwitch;
    const ask = on
      ? 'Turn the kill switch on? Nothing is sent and every draft waits for you until it’s off.'
      : 'Turn the kill switch off? Blocked items still need an approve or retry.';
    if (!window.confirm(ask)) return;
    setKillBusy(true);
    try {
      await setKill(on);
      setSummary({ ...summary, killSwitch: on });
    } catch (e) {
      setError(failText(e));
    } finally {
      setKillBusy(false);
    }
  };

  if (off) {
    return (
      <div className={PAGE}>
        <PageHeader title="Marketing" />
        <NoteLine text="The marketing Worker isn’t connected yet (docs: laststint-marketing setup.md)." />
      </div>
    );
  }

  const s = summary;
  return (
    <div className={PAGE}>
      <PageHeader
        title="Marketing"
        sub={
          s
            ? `PT day ${s.today_pt}.${s.lastRun ? ` Last agent run: ${s.lastRun.kind}, ${shortDate(s.lastRun.startedAt)}${s.lastRun.endedAt ? '' : ' (still running or stopped)'}.` : ' The agent hasn’t run yet.'}`
            : 'The approval queue for the marketing agent.'
        }
        right={
          s && (
            <>
              <span
                className="rounded-full border border-[var(--rule)] px-2.5 py-1 text-[12px] font-semibold"
                title="The marketing Worker's SENDER_MODE"
              >
                Sender: {s.senderMode}
              </span>
              <button
                type="button"
                aria-pressed={s.killSwitch}
                className={s.killSwitch ? danger : btn}
                disabled={killBusy}
                onClick={kill}
              >
                {s.killSwitch ? 'Kill switch is on' : 'Kill switch'}
              </button>
            </>
          )
        }
      />
      <ErrorLine text={error} />
      {!s && !error && <Loading />}
      {s && (
        <>
          {s.killSwitch && (
            <ErrorLine text="The kill switch is on: nothing is sent, and the agent stops at its next run." />
          )}
          <StatGrid cols={5}>
            <Tile label="Pending" value={s.pending} />
            <Tile label="Needs you" value={s.needsOwner} warn={s.needsOwner > 0} />
            <Tile label="Expiring today" value={s.expiringToday} />
            <Tile
              label="Budget this month"
              small
              value={`${usd(s.budget.spentUsd)} / ${usd(s.budget.monthUsd)}`}
              warn={budgetPercent(s.budget) >= 80}
              sub={
                <span className="flex flex-col gap-1">
                  <span
                    role="meter"
                    aria-label="Budget used"
                    aria-valuenow={budgetPercent(s.budget)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="block h-1.5 w-full overflow-hidden rounded-full bg-[var(--rule)]"
                  >
                    <span
                      className="block h-full bg-[var(--you)]"
                      style={{ width: `${budgetPercent(s.budget)}%` }}
                    />
                  </span>
                  {usd(s.budget.remainingUsd)} left
                </span>
              }
            />
            <Tile label="Connections" small value={<Connections s={s} />} />
          </StatGrid>
          <Section title="Today’s caps (PT)">
            <DataTable
              head={['Cap', 'Used', 'Max', '']}
              text={[0, 3]}
              empty="No caps reported."
              rows={s.caps.map((c) => [bucketLabel(c.bucket), c.used, c.max, capText(c)])}
            />
          </Section>
          {pending ? <Queue items={pending} now={now} reload={load} /> : <Loading />}
          {ready ? (
            <BrowserQueue
              ready={ready.items}
              claimed={claimed}
              killed={ready.killed}
              now={now}
              reload={load}
            />
          ) : (
            <Loading />
          )}
          <Section
            title="New draft"
            sub="Queue a draft for approval (the browser run uses this for tomorrow’s drafts). The marketing Worker runs every check and may refuse it."
          >
            <NewDraft onCreated={load} />
          </Section>
          <Section
            title="Needs you"
            sub="Things only you can send: a Reddit fallback, a modmail, a Discord, TikTok or Instagram message. Send it, then mark it sent with its link."
          >
            {!needs ? (
              <Loading />
            ) : needs.length === 0 ? (
              <Empty>Nothing to send by hand.</Empty>
            ) : (
              <div className="flex flex-col gap-3">
                {needs.map((i) => (
                  <NeedsYouCard key={i.id} item={i} />
                ))}
              </div>
            )}
          </Section>
          <Section title="Sent (7 days)">
            {!sent ? (
              <Loading />
            ) : (
              <DataTable
                head={['Sent', 'Platform', 'Target', 'Link', 'Latest stats']}
                text={[1, 2, 3, 4]}
                empty="Nothing sent this week."
                rows={recentSent(sent, now).map((i) => [
                  shortDate(i.sent_at ?? ''),
                  kindLabel(i.kind, i.platform),
                  i.target_label,
                  i.result_url ? (
                    <Out key="link" href={i.result_url}>
                      Open
                    </Out>
                  ) : (
                    i.status_reason || '—'
                  ),
                  statsText(i.latest_stats),
                ])}
              />
            )}
          </Section>
          <Section
            title="Reddit removal checks"
            sub="Open each posted Reddit item. If the mods or Reddit removed it, mark it removed: two removals in one subreddit and we never post there again."
          >
            {sent ? <RedditChecks due={checks} sent={sent} now={now} /> : <Loading />}
          </Section>
          <Section
            title="Email replies"
            sub="After reading the inbox, mark a creator who replied (or asked not to be emailed)."
          >
            {sent ? <EmailReplies items={sent} /> : <Loading />}
          </Section>
          <Section title="Settings">
            <SettingsForm onSaved={load} />
          </Section>
          <Section
            title="Contacts needing an email"
            sub="Creators whose email is behind YouTube’s captcha: open the channel’s About page, then paste the email here."
          >
            {!contacts ? (
              <Loading />
            ) : needsEmail(contacts).length === 0 ? (
              <Empty>None waiting.</Empty>
            ) : (
              <div className="flex flex-col">
                {needsEmail(contacts).map((c) => (
                  <ContactRow key={c.id} c={c} />
                ))}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
