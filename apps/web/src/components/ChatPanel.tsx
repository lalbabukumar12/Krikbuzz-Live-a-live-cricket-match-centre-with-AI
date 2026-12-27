import { ArrowDown, Send } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type SyntheticEvent,
} from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import type { ChatItem } from '../hooks/useLiveMatch';
import { ApiError, apiClient } from '../lib/api';

interface ChatPanelProps {
  matchId: string;
  messages: ChatItem[];
}

const MAX_LENGTH = 300;

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ChatPanel({ matchId, messages }: ChatPanelProps) {
  const { isAuthenticated } = useAuth();
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [hasNewWhileScrolledUp, setHasNewWhileScrolledUp] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef<number>(messages.length);

  const scrollToBottom = (): void => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setIsAtBottom(true);
    setHasNewWhileScrolledUp(false);
  };

  useEffect(() => {
    const newArrived = messages.length > prevCountRef.current;
    prevCountRef.current = messages.length;

    if (isAtBottom) {
      const el = listRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    } else if (newArrived) {
      setHasNewWhileScrolledUp(true);
    }
  }, [messages, isAtBottom]);

  const handleScroll = (): void => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 24;
    setIsAtBottom(nearBottom);
    if (nearBottom) {
      setHasNewWhileScrolledUp(false);
    }
  };

  const handleSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > MAX_LENGTH || isSending) {
      return;
    }

    setError(null);
    setIsSending(true);
    try {
      await apiClient.sendChatMessage(matchId, { text: trimmed });
      setText('');
      scrollToBottom();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(err.message);
        } else if (err.status === 429) {
          setError(err.message);
        } else {
          setError(err.message);
        }
      } else {
        setError('Failed to send message');
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-foreground">Fan chat</h2>
        <span className="text-xs text-muted tabular-nums">
          {String(messages.length)} messages
        </span>
      </div>

      <div className="relative">
        <div
          ref={listRef}
          onScroll={handleScroll}
          className="scrollbar-slim h-80 space-y-2.5 overflow-y-auto p-4 sm:h-96 sm:p-5"
          data-testid="chat-messages"
        >
          {messages.length === 0 ? (
            <p className="py-12 text-center text-xs text-subtle">
              No chat messages yet. Say hello to fellow fans!
            </p>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className="rounded-xl border border-border/80 bg-background/60 px-3 py-2"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-primary">
                    {msg.name}
                  </span>
                  <time
                    dateTime={msg.time}
                    className="text-[11px] text-subtle tabular-nums"
                  >
                    {formatTime(msg.time)}
                  </time>
                </div>
                <p className="mt-1 break-words text-sm leading-relaxed text-foreground">
                  {msg.text}
                </p>
              </div>
            ))
          )}
        </div>

        {hasNewWhileScrolledUp && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary shadow-lg transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New messages</span>
          </button>
        )}
      </div>

      <div className="border-t border-border p-3 sm:p-4">
        {error && (
          <div
            role="alert"
            className="mb-2.5 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs font-medium text-danger"
          >
            {error}
          </div>
        )}

        {!isAuthenticated ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3.5 py-3 text-xs">
            <span className="text-muted">Log in to join the fan chat.</span>
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-full bg-primary px-3.5 py-1.5 font-semibold text-on-primary transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-full border border-border-strong bg-surface-2 px-3.5 py-1.5 font-semibold text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Sign up
              </Link>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              void handleSubmit(e);
            }}
            className="space-y-1.5"
          >
            <div className="flex items-center gap-2">
              <label htmlFor="chat-input" className="sr-only">
                Chat message
              </label>
              <input
                id="chat-input"
                type="text"
                maxLength={MAX_LENGTH}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                }}
                placeholder="Share your reaction..."
                className="min-w-0 flex-1 rounded-full border border-border-strong bg-background px-4 py-2 text-sm text-foreground placeholder:text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
              <button
                type="submit"
                disabled={isSending || text.trim().length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isSending ? 'Sending' : 'Send'}</span>
              </button>
            </div>
            <div className="flex justify-end">
              <span
                className={`text-[11px] tabular-nums ${
                  text.length >= MAX_LENGTH ? 'text-warning' : 'text-subtle'
                }`}
              >
                {String(text.length)}/{String(MAX_LENGTH)}
              </span>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
