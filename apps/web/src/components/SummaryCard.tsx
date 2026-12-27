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
        <article
          key={`${String(item.cycle)}-${String(item.innings)}`}
          className="rounded-2xl border border-primary/25 bg-surface p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">
                Innings {String(item.innings)} summary
              </h2>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-subtle">
                {item.battingTeam} vs {item.bowlingTeam}
              </p>
            </div>
            <span className="ml-auto rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">
              AI generated
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-foreground/90">
            {item.summary}
          </p>

          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {item.highlights.map((hl, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 rounded-xl border border-border/80 bg-background/50 px-3 py-2.5 text-xs leading-relaxed text-muted"
              >
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                  aria-hidden="true"
                />
                <span>{hl}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
