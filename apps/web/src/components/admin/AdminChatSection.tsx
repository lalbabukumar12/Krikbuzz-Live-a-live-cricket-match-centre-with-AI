import { MessageSquareOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { AdminChatMessageDto, AdminMatchDto } from '@krikbuzz/shared';
import {
  adminCardClass,
  adminDangerButtonClass,
  adminInputClass,
  adminLabelClass,
  adminSecondaryButtonClass,
} from './adminStyles';

interface AdminChatSectionProps {
  messages: AdminChatMessageDto[];
  matches: AdminMatchDto[];
  onDelete: (messageId: string) => Promise<void>;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export function AdminChatSection({
  messages,
  matches,
  onDelete,
}: AdminChatSectionProps) {
  const [filterMatchId, setFilterMatchId] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const visibleMessages = filterMatchId
    ? messages.filter((message) => message.matchId === filterMatchId)
    : messages;

  const handleDelete = async (message: AdminChatMessageDto): Promise<void> => {
    if (confirmId !== message.id) {
      setConfirmId(message.id);
      return;
    }
    setError(null);
    setNotice(null);
    setBusyId(message.id);
    try {
      await onDelete(message.id);
      setConfirmId(null);
      setNotice('Message deleted from the match chat.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete message');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="admin-chat-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="admin-chat-heading"
            className="text-base font-semibold text-white"
          >
            Fan chat moderation
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Review the latest messages across matches and remove anything that
            slipped past moderation.
          </p>
        </div>
        <div className="w-full sm:w-56">
          <label htmlFor="admin-chat-filter" className={adminLabelClass}>
            Filter by match
          </label>
          <select
            id="admin-chat-filter"
            value={filterMatchId}
            onChange={(event) => {
              setFilterMatchId(event.target.value);
            }}
            className={adminInputClass}
          >
            <option value="">All matches</option>
            {matches.map((match) => (
              <option key={match.id} value={match.id}>
                {match.title}
              </option>
            ))}
          </select>
        </div>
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

      <p className="text-xs text-slate-400" aria-live="polite">
        Showing {visibleMessages.length} of {messages.length} recent messages.
      </p>

      {visibleMessages.length === 0 ? (
        <div className={`${adminCardClass} flex flex-col items-center gap-2 text-center`}>
          <MessageSquareOff
            className="h-5 w-5 text-slate-500"
            aria-hidden="true"
          />
          <p className="text-sm text-slate-400">
            No fan chat messages to moderate.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {visibleMessages.map((message) => (
            <li
              key={message.id}
              className="rounded-xl border border-slate-800 bg-[#0d1713] p-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="font-semibold text-slate-100">
                      {message.userName}
                    </span>
                    <span className="text-slate-500">{message.userEmail}</span>
                    <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-400">
                      {message.matchTitle}
                    </span>
                    <time
                      dateTime={message.createdAt}
                      className="text-[11px] text-slate-500"
                    >
                      {formatTimestamp(message.createdAt)}
                    </time>
                  </div>
                  <p className="mt-1.5 break-words text-sm text-slate-200">
                    {message.text}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === message.id}
                    onClick={() => {
                      void handleDelete(message);
                    }}
                    aria-label={
                      confirmId === message.id
                        ? `Confirm delete message from ${message.userName}`
                        : `Delete message from ${message.userName}`
                    }
                    className={adminDangerButtonClass}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {confirmId === message.id ? 'Confirm delete' : 'Delete'}
                    </span>
                  </button>
                  {confirmId === message.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmId(null);
                      }}
                      className={adminSecondaryButtonClass}
                    >
                      Keep
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
