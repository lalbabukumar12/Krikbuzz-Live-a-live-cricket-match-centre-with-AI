import type { InningsSummaryDto } from '@krikbuzz/shared';
import { Sparkles } from 'lucide-react';

interface SummaryCardProps {
  summaries: InningsSummaryDto[];
}

export function SummaryCard({ summaries }: SummaryCardProps) {
  if (summaries.length === 0) {
    return null;
  }

  return (
    <section aria-label="Innings summaries" className="space-y-3">
      {summaries.map((item) => (
        <div
          key={`${String(item.cycle)}-${String(item.innings)}`}
          className="rounded-xl border border-emerald-800/70 bg-[#0d1713] p-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white">
              Innings {String(item.innings)} Summary · {item.battingTeam}
            </h2>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-slate-200">
            {item.summary}
          </p>

          <ul className="mt-2.5 space-y-1 text-xs text-slate-300">
            {item.highlights.map((hl, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span>{hl}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
