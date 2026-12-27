import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[web] Unhandled render error:', error, info);
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#080d0b] px-4 text-slate-100">
          <div
            role="alert"
            className="w-full max-w-md rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center"
          >
            <h1 className="text-base font-semibold text-white">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-rose-200">
              The live match centre hit an unexpected error. Reload to try
              again.
            </p>
            <button
              type="button"
              onClick={() => {
                window.location.reload();
              }}
              className="mt-4 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
            >
              Reload
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
