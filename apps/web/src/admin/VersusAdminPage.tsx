// The admin page's Versus tab (/admin/versus, docs/admin-v2-spec.md A7): the rooms open now
// (code, phase, players, lap) and the recent finished matches. Both are written by the rooms
// themselves (apps/worker/src/versus.ts); this only reads them.

import { useCallback, useEffect, useState } from 'react';
import { ErrorLine } from './Notice.js';
import { Empty, Loading, PAGE, PageHeader, Section } from './kit.js';
import { errorText } from './tickets.js';
import { btn } from './ui.js';
import {
  type LiveRoom,
  type VersusMatch,
  carName,
  getVersus,
  matchResult,
  phaseText,
  trackName,
} from './v2.js';

const time = (iso: string) => iso.replace('T', ' ').slice(0, 16);

export function VersusAdminPage() {
  const [data, setData] = useState<{ matches: VersusMatch[]; rooms: LiveRoom[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getVersus());
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className={PAGE}>
      <PageHeader
        title="Versus"
        sub="Held back from the first release: in production these stay empty."
        right={
          <button type="button" className={btn} onClick={load}>
            Refresh
          </button>
        }
      />
      <ErrorLine text={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <Section title={`Live rooms (${data.rooms.length})`}>
            {data.rooms.length === 0 ? (
              <Empty>No rooms open now.</Empty>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[var(--rule)]">
                <table className="w-full min-w-[36rem] text-left text-[13px]">
                  <thead className="text-[var(--muted)]">
                    <tr className="border-b border-[var(--rule)]">
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Code</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Track</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Phase</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Players</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Lap</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Opened (UTC)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rooms.map((r) => (
                      <tr key={r.code} className="border-b border-[var(--rule)] last:border-b-0">
                        <td className="px-3 py-2 font-semibold">{r.code}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{trackName(r.track)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{phaseText(r.phase)}</td>
                        <td className="px-3 py-2">{r.players.join(', ') || '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.lap}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{time(r.openedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Recent matches">
            {data.matches.length === 0 ? (
              <Empty>No finished matches yet.</Empty>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[var(--rule)]">
                <table className="w-full min-w-[44rem] text-left text-[13px]">
                  <thead className="text-[var(--muted)]">
                    <tr className="border-b border-[var(--rule)]">
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Finished (UTC)</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Code</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Track</th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">
                        Players and cars
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 font-semibold">Result</th>
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                        Battles
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.matches.map((m) => (
                      <tr key={m.id} className="border-b border-[var(--rule)] last:border-b-0">
                        <td className="px-3 py-2 whitespace-nowrap">{time(m.finishedAt)}</td>
                        <td className="px-3 py-2 font-semibold">{m.code}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{trackName(m.track)}</td>
                        <td className="min-w-[14rem] px-3 py-2">
                          {m.players
                            .map((p, i) => {
                              const car = m.cars[i];
                              return car
                                ? `${p} (${carName(car.car)}, ${car.startTyre.toLowerCase()})`
                                : p;
                            })
                            .join(' vs ')}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{matchResult(m)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{m.battles}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
