import type {
  AdminChatMessageDto,
  AdminMatchDto,
  AdminOverviewDto,
  AdminUserDto,
  CreateMatchInput,
  UpdateMatchInput,
  UserRole,
} from '@krikbuzz/shared';
import {
  ArrowLeft,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AdminChatSection } from '../components/admin/AdminChatSection';
import { AdminMatchesSection } from '../components/admin/AdminMatchesSection';
import { AdminUsersSection } from '../components/admin/AdminUsersSection';
import {
  adminCardClass,
  adminInputClass,
  adminLabelClass,
  adminPrimaryButtonClass,
  adminSecondaryButtonClass,
} from '../components/admin/adminStyles';
import { useAuth } from '../context/useAuth';
import { apiClient } from '../lib/api';

type AdminTab = 'matches' | 'chat' | 'users';

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'matches', label: 'Matches' },
  { id: 'chat', label: 'Fan chat' },
  { id: 'users', label: 'Users' },
];

export function AdminLoginPage() {
  const { adminLogin, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (isAdmin) {
    return <Navigate to="/admin" replace />;
  }

  const handleSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await adminLogin({ email, password });
      await navigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin sign in failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex max-w-md flex-col justify-center px-4 py-12">
      <div className="rounded-xl border border-amber-500/25 bg-[#0d1713] p-6">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-white">Admin sign in</h1>
            <p className="text-xs text-slate-400">
              Match operations and moderation control room
            </p>
          </div>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-400">
          Use the administrator account configured for this deployment
          (ADMIN_EMAIL / ADMIN_PASSWORD). Fan accounts cannot access the admin
          tools.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="mt-5 space-y-4"
        >
          <div>
            <label htmlFor="admin-login-email" className={adminLabelClass}>
              Admin email
            </label>
            <input
              id="admin-login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              placeholder="admin@krikbuzz.live"
              className={adminInputClass}
            />
          </div>

          <div>
            <label htmlFor="admin-login-password" className={adminLabelClass}>
              Password
            </label>
            <input
              id="admin-login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              className={adminInputClass}
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className={`${adminPrimaryButtonClass} w-full py-2.5 text-sm`}
          >
            {isSubmitting ? 'Verifying...' : 'Enter admin control room'}
          </button>
        </form>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
          <Link
            to="/login"
            className="font-medium text-emerald-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Fan log in
          </Link>
          <Link
            to="/"
            className="text-slate-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            Back to matches
          </Link>
        </div>
      </div>
    </main>
  );
}

export function AdminPage() {
  const { user, isAuthenticated, isAdmin } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [matches, setMatches] = useState<AdminMatchDto[]>([]);
  const [chatMessages, setChatMessages] = useState<AdminChatMessageDto[]>([]);
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>('matches');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async (): Promise<void> => {
    setIsRefreshing(true);
    setError(null);
    try {
      const [overviewRes, matchesRes, chatRes, usersRes] = await Promise.all([
        apiClient.adminOverview(),
        apiClient.adminListMatches(),
        apiClient.adminListChat(),
        apiClient.adminListUsers(),
      ]);
      setOverview(overviewRes);
      setMatches(matchesRes.matches);
      setChatMessages(chatRes.messages);
      setUsers(usersRes.users);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load admin data',
      );
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && isAdmin) {
      void loadAll();
    }
  }, [isAuthenticated, isAdmin, loadAll]);

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    if (nextTab) {
      setActiveTab(nextTab.id);
      if (nextTab.id !== activeTab) {
        void loadAll();
      }
    }
  };

  const handleCreateMatch = useCallback(
    async (input: CreateMatchInput): Promise<void> => {
      await apiClient.adminCreateMatch(input);
      await loadAll();
    },
    [loadAll],
  );

  const handleUpdateMatch = useCallback(
    async (matchId: string, input: UpdateMatchInput): Promise<void> => {
      await apiClient.adminUpdateMatch(matchId, input);
      await loadAll();
    },
    [loadAll],
  );

  const handleDeleteMatch = useCallback(
    async (matchId: string): Promise<void> => {
      await apiClient.adminDeleteMatch(matchId);
      await loadAll();
    },
    [loadAll],
  );

  const handleSimulate = useCallback(
    async (matchId: string): Promise<void> => {
      await apiClient.simulateBall(matchId);
      await loadAll();
    },
    [loadAll],
  );

  const handleDeleteChatMessage = useCallback(
    async (messageId: string): Promise<void> => {
      await apiClient.adminDeleteChatMessage(messageId);
      await loadAll();
    },
    [loadAll],
  );

  const handleUpdateUserRole = useCallback(
    async (userId: string, role: UserRole): Promise<void> => {
      await apiClient.adminUpdateUserRole(userId, { role });
      await loadAll();
    },
    [loadAll],
  );

  if (!isAuthenticated) {
    return <Navigate to="/admin/login" replace />;
  }

  if (!isAdmin || !user) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12">
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6"
        >
          <div className="flex items-center gap-2 text-rose-200">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            <h1 className="text-lg font-bold">Admin access required</h1>
          </div>
          <p className="mt-2 text-sm text-rose-100/80">
            Your account does not have the admin role. If you were recently
            demoted, the change is already in effect.
          </p>
          <p className="mt-1 text-xs text-rose-200/70">
            Signed in as {user?.email ?? 'your account'}
          </p>
          <Link
            to="/"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to matches</span>
          </Link>
        </div>
      </main>
    );
  }

  const counts = overview?.counts;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 pb-12">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Admin control room
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Manage fixtures, moderate fan chat, and control access. Every action
            is verified against your admin role on the server.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Signed in as {overview?.admin.name ?? user.name} (
            {overview?.admin.email ?? user.email})
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadAll();
          }}
          disabled={isRefreshing}
          className={adminSecondaryButtonClass}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              void loadAll();
            }}
            className="rounded-md border border-rose-400/40 px-2 py-1 font-semibold text-rose-100 hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading && !overview ? (
        <div
          aria-busy="true"
          aria-label="Loading admin dashboard"
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="h-20 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713]"
              />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713]" />
        </div>
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className={adminCardClass}>
              <dt className="text-xs text-slate-400">Matches</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-white">
                {counts?.matches ?? matches.length}
              </dd>
              <p className="mt-0.5 text-[11px] text-emerald-400">
                {counts?.liveMatches ?? 0} live now
              </p>
            </div>
            <div className={adminCardClass}>
              <dt className="text-xs text-slate-400">Users</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-white">
                {counts?.users ?? users.length}
              </dd>
              <p className="mt-0.5 text-[11px] text-amber-300">
                {counts?.admins ?? 0} admin{(counts?.admins ?? 0) === 1 ? '' : 's'}
              </p>
            </div>
            <div className={adminCardClass}>
              <dt className="text-xs text-slate-400">Chat messages</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-white">
                {counts?.chatMessages ?? chatMessages.length}
              </dd>
              <p className="mt-0.5 text-[11px] text-slate-500">
                stored across matches
              </p>
            </div>
            <div className={adminCardClass}>
              <dt className="text-xs text-slate-400">Deliveries</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-white">
                {counts?.balls ?? 0}
              </dd>
              <p className="mt-0.5 text-[11px] text-slate-500">
                balls recorded
              </p>
            </div>
          </dl>

          <div
            role="tablist"
            aria-label="Admin sections"
            className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-[#0d1713] p-1 sm:max-w-md"
          >
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`admin-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`admin-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id !== activeTab) {
                      void loadAll();
                    }
                  }}
                  onKeyDown={(event) => {
                    handleTabKeyDown(event, index);
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 sm:text-sm ${
                    selected
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div
            id="admin-panel-matches"
            role="tabpanel"
            aria-labelledby="admin-tab-matches"
            hidden={activeTab !== 'matches'}
          >
            {activeTab === 'matches' && (
              <AdminMatchesSection
                matches={matches}
                onCreate={handleCreateMatch}
                onUpdate={handleUpdateMatch}
                onDelete={handleDeleteMatch}
                onSimulate={handleSimulate}
              />
            )}
          </div>

          <div
            id="admin-panel-chat"
            role="tabpanel"
            aria-labelledby="admin-tab-chat"
            hidden={activeTab !== 'chat'}
          >
            {activeTab === 'chat' && (
              <AdminChatSection
                messages={chatMessages}
                matches={matches}
                onDelete={handleDeleteChatMessage}
              />
            )}
          </div>

          <div
            id="admin-panel-users"
            role="tabpanel"
            aria-labelledby="admin-tab-users"
            hidden={activeTab !== 'users'}
          >
            {activeTab === 'users' && (
              <AdminUsersSection
                users={users}
                currentAdminId={user.id}
                onUpdateRole={handleUpdateUserRole}
              />
            )}
          </div>
        </div>
      )}
    </main>
  );
}
