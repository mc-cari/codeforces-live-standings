import UserHandle from '@/components/UserHandle';
import Veredict from '@/components/Veredict';
import type { JudgingRow } from '../domain/systemJudging';

export default function SystemJudgingLane({ rows, userRank }: { rows: JudgingRow[]; userRank: Map<string, string> }) {
  if (!rows.length) return null;

  return (
    <section aria-label="System judging" className="flex max-h-[40%] min-h-0 flex-col border-b border-[#25364d] bg-[#0d1b2a]">
      <h2 className="shrink-0 px-3 py-2 font-broadcast text-sm font-semibold uppercase tracking-wide text-[#91a3ba]">System judging</h2>
      <ul className="min-h-0 overflow-y-auto">
        {rows.map((row) => (
          <li
            key={row.id}
            data-judging-id={row.id}
            className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-[#25364d] px-3 py-1.5 text-sm"
          >
            <div className="min-w-0"><UserHandle author={row.author} userRank={userRank} /></div>
            <span className="font-semibold">{row.problem.index}</span>
            {row.status === 'progress' && row.verdict ? (
              <span className="min-w-10 overflow-hidden rounded-sm font-data font-semibold">
                <Veredict veredict={row.verdict} test={row.passedTestCount} />
              </span>
            ) : (
              <span className="text-[#91a3ba]">{row.status === 'hidden' ? 'Result hidden' : 'Judging'}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
