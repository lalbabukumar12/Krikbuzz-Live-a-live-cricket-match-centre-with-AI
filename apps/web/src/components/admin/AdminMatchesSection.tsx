import { Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import type {
  AdminMatchDto,
  CreateMatchInput,
  MatchStatus,
  UpdateMatchInput,
} from '@krikbuzz/shared';
import {
  adminCardClass,
  adminDangerButtonClass,
  adminInputClass,
  adminLabelClass,
  adminPrimaryButtonClass,
  adminSecondaryButtonClass,
} from './adminStyles';

interface AdminMatchesSectionProps {
  matches: AdminMatchDto[];
  onCreate: (input: CreateMatchInput) => Promise<void>;
  onUpdate: (matchId: string, input: UpdateMatchInput) => Promise<void>;
  onDelete: (matchId: string) => Promise<void>;
  onSimulate: (matchId: string) => Promise<void>;
}

const STATUS_OPTIONS: MatchStatus[] = ['scheduled', 'live', 'completed'];

const STATUS_BADGE_CLASS: Record<MatchStatus, string> = {
  live: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  scheduled: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  completed: 'border-slate-600 bg-slate-800/60 text-slate-300',
};

interface CreateFormState {
  title: string;
  format: string;
  oversPerInnings: string;
  status: MatchStatus;
  teamAName: string;
  teamAShort: string;
  teamBName: string;
  teamBShort: string;
}

const EMPTY_CREATE_FORM: CreateFormState = {
  title: '',
  format: 'T20',
  oversPerInnings: '20',
  status: 'scheduled',
  teamAName: '',
  teamAShort: '',
  teamBName: '',
  teamBShort: '',
};

interface EditFormState {
  title: string;
  format: string;
  status: MatchStatus;
  oversPerInnings: string;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function AdminMatchesSection({
  matches,
  onCreate,
  onUpdate,
  onDelete,
  onSimulate,
}: AdminMatchesSectionProps) {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState<CreateFormState>(EMPTY_CREATE_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const editingMatch = matches.find((match) => match.id === editingId) ?? null;

  const handleCreate = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsCreating(true);
    try {
      await onCreate({
        title: createForm.title,
        format: createForm.format,
        status: createForm.status,
        teamAName: createForm.teamAName,
        teamAShort: createForm.teamAShort,
        teamBName: createForm.teamBName,
        teamBShort: createForm.teamBShort,
        oversPerInnings: Number(createForm.oversPerInnings),
      });
      setCreateForm(EMPTY_CREATE_FORM);
      setShowCreateForm(false);
      setNotice('Match created.');
    } catch (err) {
      setError(errorMessage(err, 'Failed to create match'));
    } finally {
      setIsCreating(false);
    }
  };

  const startEditing = (match: AdminMatchDto): void => {
    setEditingId(match.id);
    setEditForm({
      title: match.title,
      format: match.format,
      status: match.status,
      oversPerInnings: String(match.oversPerInnings),
    });
    setConfirmDeleteId(null);
    setError(null);
    setNotice(null);
  };

  const cancelEditing = (): void => {
    setEditingId(null);
    setEditForm(null);
  };

  const handleSaveEdit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (!editingId || !editForm || !editingMatch) {
      return;
    }
    setError(null);
    setNotice(null);
    setIsSavingEdit(true);
    try {
      const input: UpdateMatchInput = {
        title: editForm.title,
        format: editForm.format,
        status: editForm.status,
      };
      if (editingMatch.lastSeq === 0) {
        input.oversPerInnings = Number(editForm.oversPerInnings);
      }
      await onUpdate(editingId, input);
      cancelEditing();
      setNotice('Match updated.');
    } catch (err) {
      setError(errorMessage(err, 'Failed to update match'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSimulate = async (match: AdminMatchDto): Promise<void> => {
    setError(null);
    setNotice(null);
    setBusyId(match.id);
    try {
      await onSimulate(match.id);
      setNotice(`Bowled one delivery in ${match.title}.`);
    } catch (err) {
      setError(errorMessage(err, 'Failed to bowl a delivery'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (match: AdminMatchDto): Promise<void> => {
    if (confirmDeleteId !== match.id) {
      setConfirmDeleteId(match.id);
      return;
    }
    setError(null);
    setNotice(null);
    setBusyId(match.id);
    try {
      await onDelete(match.id);
      setConfirmDeleteId(null);
      if (editingId === match.id) {
        cancelEditing();
      }
      setNotice(`Deleted ${match.title}.`);
    } catch (err) {
      setError(errorMessage(err, 'Failed to delete match'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="admin-matches-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="admin-matches-heading"
            className="text-base font-semibold text-white"
          >
            Matches
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Create fixtures, control status, bowl manual deliveries, and remove
            test matches.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateForm((current) => !current);
            setError(null);
          }}
          aria-expanded={showCreateForm}
          aria-controls="admin-create-match-form"
          className={adminPrimaryButtonClass}
        >
          {showCreateForm ? (
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{showCreateForm ? 'Close' : 'New match'}</span>
        </button>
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

      {showCreateForm && (
        <form
          id="admin-create-match-form"
          onSubmit={(event) => {
            void handleCreate(event);
          }}
          className={`${adminCardClass} space-y-4`}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="create-match-title" className={adminLabelClass}>
                Match title
              </label>
              <input
                id="create-match-title"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={createForm.title}
                onChange={(event) => {
                  setCreateForm((form) => ({ ...form, title: event.target.value }));
                }}
                placeholder="Pune Panthers vs Delhi Dynamos"
                className={adminInputClass}
              />
            </div>

            <div>
              <label htmlFor="create-match-team-a" className={adminLabelClass}>
                Team A name
              </label>
              <input
                id="create-match-team-a"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={createForm.teamAName}
                onChange={(event) => {
                  setCreateForm((form) => ({
                    ...form,
                    teamAName: event.target.value,
                  }));
                }}
                placeholder="Pune Panthers"
                className={adminInputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="create-match-team-a-short" className={adminLabelClass}>
                  Team A short
                </label>
                <input
                  id="create-match-team-a-short"
                  type="text"
                  required
                  minLength={2}
                  maxLength={5}
                  value={createForm.teamAShort}
                  onChange={(event) => {
                    setCreateForm((form) => ({
                      ...form,
                      teamAShort: event.target.value.toUpperCase(),
                    }));
                  }}
                  placeholder="PUN"
                  className={adminInputClass}
                />
              </div>
              <div>
                <label htmlFor="create-match-format" className={adminLabelClass}>
                  Format
                </label>
                <input
                  id="create-match-format"
                  type="text"
                  required
                  maxLength={20}
                  value={createForm.format}
                  onChange={(event) => {
                    setCreateForm((form) => ({
                      ...form,
                      format: event.target.value,
                    }));
                  }}
                  placeholder="T20"
                  className={adminInputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor="create-match-team-b" className={adminLabelClass}>
                Team B name
              </label>
              <input
                id="create-match-team-b"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={createForm.teamBName}
                onChange={(event) => {
                  setCreateForm((form) => ({
                    ...form,
                    teamBName: event.target.value,
                  }));
                }}
                placeholder="Delhi Dynamos"
                className={adminInputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="create-match-team-b-short" className={adminLabelClass}>
                  Team B short
                </label>
                <input
                  id="create-match-team-b-short"
                  type="text"
                  required
                  minLength={2}
                  maxLength={5}
                  value={createForm.teamBShort}
                  onChange={(event) => {
                    setCreateForm((form) => ({
                      ...form,
                      teamBShort: event.target.value.toUpperCase(),
                    }));
                  }}
                  placeholder="DEL"
                  className={adminInputClass}
                />
              </div>
              <div>
                <label htmlFor="create-match-overs" className={adminLabelClass}>
                  Overs per innings
                </label>
                <input
                  id="create-match-overs"
                  type="number"
                  required
                  min={1}
                  max={50}
                  value={createForm.oversPerInnings}
                  onChange={(event) => {
                    setCreateForm((form) => ({
                      ...form,
                      oversPerInnings: event.target.value,
                    }));
                  }}
                  className={adminInputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor="create-match-status" className={adminLabelClass}>
                Initial status
              </label>
              <select
                id="create-match-status"
                value={createForm.status}
                onChange={(event) => {
                  setCreateForm((form) => ({
                    ...form,
                    status: event.target.value as MatchStatus,
                  }));
                }}
                className={adminInputClass}
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-xs text-slate-400">
            Default 11-player squads are generated for each team. You can bowl
            manual deliveries once the match is live.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={isCreating}
              className={adminPrimaryButtonClass}
            >
              {isCreating ? 'Creating...' : 'Create match'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false);
                setCreateForm(EMPTY_CREATE_FORM);
                setError(null);
              }}
              className={adminSecondaryButtonClass}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {matches.length === 0 ? (
        <div className={`${adminCardClass} text-center`}>
          <p className="text-sm text-slate-400">
            No matches yet. Create the first fixture above.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {matches.map((match) => {
            const isDemo = match.id === 'demo';
            const isBusy = busyId === match.id;
            const isEditing = editingId === match.id;
            return (
              <li key={match.id}>
                <article className={adminCardClass}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-white">
                          {match.title}
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE_CLASS[match.status]}`}
                        >
                          {match.status}
                        </span>
                        <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
                          {match.id}
                        </span>
                        {isDemo && (
                          <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-400">
                            Demo loop
                          </span>
                        )}
                      </div>
                      <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
                        <div className="flex gap-1">
                          <dt>Teams</dt>
                          <dd className="font-medium text-slate-200">
                            {match.teamAShort} vs {match.teamBShort}
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>Format</dt>
                          <dd className="font-medium text-slate-200">
                            {match.format} · {match.oversPerInnings} ov
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>Sequence</dt>
                          <dd className="font-medium tabular-nums text-emerald-400">
                            #{match.lastSeq}
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>Balls</dt>
                          <dd className="font-medium tabular-nums text-slate-200">
                            {match.counts.balls}
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>Chat</dt>
                          <dd className="font-medium tabular-nums text-slate-200">
                            {match.counts.chatMessages}
                          </dd>
                        </div>
                        <div className="flex gap-1">
                          <dt>Predictions</dt>
                          <dd className="font-medium tabular-nums text-slate-200">
                            {match.counts.predictions}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/matches/${match.id}`}
                        className={adminSecondaryButtonClass}
                      >
                        Open match
                      </Link>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleSimulate(match);
                        }}
                        className={adminPrimaryButtonClass}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isBusy ? 'Bowling...' : 'Bowl ball'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            cancelEditing();
                          } else {
                            startEditing(match);
                          }
                        }}
                        aria-label={`Edit ${match.title}`}
                        className={adminSecondaryButtonClass}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isEditing ? 'Close' : 'Edit'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDemo || isBusy}
                        title={
                          isDemo
                            ? 'The demo match is driven by the simulator and cannot be deleted'
                            : undefined
                        }
                        onClick={() => {
                          void handleDelete(match);
                        }}
                        aria-label={
                          confirmDeleteId === match.id
                            ? `Confirm delete ${match.title}`
                            : `Delete ${match.title}`
                        }
                        className={adminDangerButtonClass}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {confirmDeleteId === match.id
                            ? 'Confirm delete'
                            : 'Delete'}
                        </span>
                      </button>
                      {confirmDeleteId === match.id && !isDemo && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                          }}
                          className={adminSecondaryButtonClass}
                        >
                          Keep
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && editForm && (
                    <form
                      onSubmit={(event) => {
                        void handleSaveEdit(event);
                      }}
                      className="mt-4 border-t border-slate-800 pt-4"
                    >
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`edit-title-${match.id}`}
                            className={adminLabelClass}
                          >
                            Title
                          </label>
                          <input
                            id={`edit-title-${match.id}`}
                            type="text"
                            required
                            minLength={3}
                            maxLength={120}
                            value={editForm.title}
                            onChange={(event) => {
                              setEditForm((form) =>
                                form
                                  ? { ...form, title: event.target.value }
                                  : form,
                              );
                            }}
                            className={adminInputClass}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-format-${match.id}`}
                            className={adminLabelClass}
                          >
                            Format
                          </label>
                          <input
                            id={`edit-format-${match.id}`}
                            type="text"
                            required
                            maxLength={20}
                            value={editForm.format}
                            onChange={(event) => {
                              setEditForm((form) =>
                                form
                                  ? { ...form, format: event.target.value }
                                  : form,
                              );
                            }}
                            className={adminInputClass}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-status-${match.id}`}
                            className={adminLabelClass}
                          >
                            Status
                          </label>
                          <select
                            id={`edit-status-${match.id}`}
                            value={editForm.status}
                            disabled={isDemo}
                            onChange={(event) => {
                              setEditForm((form) =>
                                form
                                  ? {
                                      ...form,
                                      status: event.target.value as MatchStatus,
                                    }
                                  : form,
                              );
                            }}
                            className={adminInputClass}
                          >
                            {STATUS_OPTIONS.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-overs-${match.id}`}
                            className={adminLabelClass}
                          >
                            Overs per innings
                          </label>
                          <input
                            id={`edit-overs-${match.id}`}
                            type="number"
                            min={1}
                            max={50}
                            required
                            disabled={match.lastSeq > 0}
                            value={editForm.oversPerInnings}
                            onChange={(event) => {
                              setEditForm((form) =>
                                form
                                  ? {
                                      ...form,
                                      oversPerInnings: event.target.value,
                                    }
                                  : form,
                              );
                            }}
                            className={adminInputClass}
                          />
                          {match.lastSeq > 0 && (
                            <p className="mt-1 text-[11px] text-slate-500">
                              Locked once deliveries exist.
                            </p>
                          )}
                        </div>
                      </div>

                      {isDemo && (
                        <p className="mt-2 text-[11px] text-slate-500">
                          The demo match status is managed by the simulator.
                        </p>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={isSavingEdit}
                          className={adminPrimaryButtonClass}
                        >
                          {isSavingEdit ? 'Saving...' : 'Save changes'}
                        </button>
                        <button
                          type="button"
                          onClick={cancelEditing}
                          className={adminSecondaryButtonClass}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
