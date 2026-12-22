import type { HealthResponse } from '@krikbuzz/shared';

export function App() {
  const placeholderHealth: HealthResponse = { status: 'ok' };

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-4 py-12">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <p className="text-sm font-medium text-emerald-400">
          Krikbuzz Live · Foundation
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white">
          Match Centre
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Step 1 foundation is ready (API health contract: {placeholderHealth.status}).
        </p>
      </div>
    </main>
  );
}
