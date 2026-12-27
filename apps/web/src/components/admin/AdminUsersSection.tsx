import { ShieldCheck, ShieldOff, User } from 'lucide-react';
import { useState } from 'react';
import type { AdminUserDto, UserRole } from '@krikbuzz/shared';
import {
  adminCardClass,
  adminDangerButtonClass,
  adminPrimaryButtonClass,
  adminSecondaryButtonClass,
} from './adminStyles';

interface AdminUsersSectionProps {
  users: AdminUserDto[];
  currentAdminId: string;
  onUpdateRole: (userId: string, role: UserRole) => Promise<void>;
}

function formatJoinDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
}

export function AdminUsersSection({
  users,
  currentAdminId,
  onUpdateRole,
}: AdminUsersSectionProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDemoteId, setConfirmDemoteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleRoleChange = async (
    user: AdminUserDto,
    nextRole: UserRole,
  ): Promise<void> => {
    if (nextRole === 'fan' && confirmDemoteId !== user.id) {
      setConfirmDemoteId(user.id);
      return;
    }
    setError(null);
    setNotice(null);
    setBusyId(user.id);
    try {
      await onUpdateRole(user.id, nextRole);
      setConfirmDemoteId(null);
      setNotice(
        nextRole === 'admin'
          ? `${user.name} is now an admin.`
          : `${user.name} is back to a fan account.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="admin-users-heading" className="space-y-3">
      <div>
        <h2
          id="admin-users-heading"
          className="text-base font-semibold text-white"
        >
          Users and roles
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Promote or demote accounts. Role changes apply immediately and are
          re-checked on every request.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
        >
          {notice}
        </div>
      )}

      {users.length === 0 ? (
        <div className={`${adminCardClass} text-center`}>
          <p className="text-sm text-slate-400">No registered users yet.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {users.map((user) => {
            const isSelf = user.id === currentAdminId;
            const isAdmin = user.role === 'admin';
            const isBusy = busyId === user.id;
            return (
              <li
                key={user.id}
                className="rounded-xl border border-slate-800 bg-[#0d1713] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold uppercase ${
                        isAdmin
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      }`}
                    >
                      {user.name.slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-100">
                          {user.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            isAdmin
                              ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          {isAdmin ? (
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <User className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{user.role}</span>
                        </span>
                        {isSelf && (
                          <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-400">
                            You
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-400">
                        {user.email}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Joined {formatJoinDate(user.createdAt)} ·{' '}
                        {user.counts.predictions} predictions ·{' '}
                        {user.counts.chatMessages} chat messages
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin ? (
                      <button
                        type="button"
                        disabled={isSelf || isBusy}
                        title={
                          isSelf
                            ? 'You cannot remove your own admin role'
                            : undefined
                        }
                        onClick={() => {
                          void handleRoleChange(user, 'fan');
                        }}
                        aria-label={
                          confirmDemoteId === user.id
                            ? `Confirm removing admin role from ${user.name}`
                            : `Remove admin role from ${user.name}`
                        }
                        className={adminDangerButtonClass}
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {confirmDemoteId === user.id
                            ? 'Confirm remove'
                            : 'Remove admin'}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleRoleChange(user, 'admin');
                        }}
                        aria-label={`Make ${user.name} an admin`}
                        className={adminPrimaryButtonClass}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Make admin</span>
                      </button>
                    )}
                    {confirmDemoteId === user.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDemoteId(null);
                        }}
                        className={adminSecondaryButtonClass}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
