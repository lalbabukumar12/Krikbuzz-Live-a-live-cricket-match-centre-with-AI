import { MessageSquare, Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { useRef, useState, type SyntheticEvent } from 'react';
import { apiClient } from '../lib/api';

interface AskPanelProps {
  matchId: string;
}

interface AskHistoryItem {
  id: string;
  question: string;
  answer: string;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string } | undefined;
}

interface BrowserSpeechRecognitionEvent {
  readonly results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

const SUGGESTED_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who has the most wickets?',
  'Show batting card',
  'How many extras?',
  'Sabse zyada run kisne banaye?',
];

export function AskPanel({ matchId }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<AskHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [isListening, setIsListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const speakText = (text: string): void => {
    if (!readAloud || !ttsSupported) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voiceLang;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore TTS errors
    }
  };

  const submitQuestion = async (rawQuestion: string): Promise<void> => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || isLoading) {
      return;
    }

    setError(null);
    setIsLoading(true);
    try {
      const res = await apiClient.askMatch(matchId, { question: trimmed });
      setHistory((prev) => [
        {
          id: `${String(Date.now())}-${String(prev.length)}`,
          question: trimmed,
          answer: res.answer,
        },
        ...prev,
      ]);
      setQuestion('');
      speakText(res.answer);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to ask the match',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleVoiceToggle = (): void => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = voiceLang;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;

    let latestTranscript = '';

    rec.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const part = res?.[0]?.transcript ?? '';
        combined += part;
      }
      latestTranscript = combined.trim();
      setQuestion(latestTranscript);
    };

    rec.onerror = () => {
      setIsListening(false);
    };

    rec.onend = () => {
      setIsListening(false);
      if (latestTranscript) {
        void submitQuestion(latestTranscript);
      }
    };

    setIsListening(true);
    rec.start();
  };

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitQuestion(question);
  };

  return (
    <section
      aria-label="Ask the match"
      className="space-y-4 rounded-2xl border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Ask the match
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Answers are computed strictly from stored ball-by-ball match data.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {speechSupported && (
            <button
              type="button"
              onClick={() => {
                setVoiceLang((prev) => (prev === 'en-IN' ? 'hi-IN' : 'en-IN'));
              }}
              className="rounded-full border border-border-strong bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              title="Toggle voice recognition language"
            >
              {voiceLang}
            </button>
          )}
          {ttsSupported && (
            <button
              type="button"
              onClick={() => {
                setReadAloud((prev) => !prev);
              }}
              aria-pressed={readAloud}
              title="Read answers aloud"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                readAloud
                  ? 'border-primary/40 bg-primary/15 text-primary'
                  : 'border-border-strong bg-surface-2 text-muted hover:border-primary/50 hover:text-foreground'
              }`}
            >
              {readAloud ? (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Aloud</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={isLoading}
            onClick={() => {
              void submitQuestion(q);
            }}
            className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-primary/50 hover:text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {q}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={500}
          value={question}
          onChange={(e) => {
            setQuestion(e.target.value);
          }}
          placeholder={
            isListening
              ? `Listening (${voiceLang})...`
              : 'Ask about score, top scorer, bowling, overs...'
          }
          className="min-w-0 flex-1 rounded-full border border-border-strong bg-background px-4 py-2 text-sm text-foreground placeholder:text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
        {speechSupported && (
          <button
            type="button"
            onClick={handleVoiceToggle}
            aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={isListening}
            className={`inline-flex shrink-0 items-center justify-center rounded-full border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              isListening
                ? 'border-danger/50 bg-danger/20 text-danger'
                : 'border-border-strong bg-surface-2 text-muted hover:border-primary/50 hover:text-foreground'
            }`}
          >
            {isListening ? (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="submit"
          disabled={isLoading || question.trim().length === 0}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isLoading ? 'Asking…' : 'Ask'}</span>
        </button>
      </form>

      {isLoading && history.length === 0 && (
        <div
          aria-busy="true"
          className="h-20 animate-pulse rounded-xl border border-border bg-background/60"
        />
      )}

      {!isLoading && history.length === 0 ? (
        <div className="rounded-xl border border-border bg-background/50 p-6 text-center">
          <MessageSquare
            className="mx-auto h-5 w-5 text-subtle"
            aria-hidden="true"
          />
          <p className="mt-2 text-xs text-muted">
            Tap a suggested question or type your own above.
          </p>
        </div>
      ) : (
        <div className="space-y-3" data-testid="ask-history">
          {history.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-border bg-background/60 p-3.5"
            >
              <p className="text-xs font-semibold text-primary">
                Q: {item.question}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-foreground">
                {item.answer}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
