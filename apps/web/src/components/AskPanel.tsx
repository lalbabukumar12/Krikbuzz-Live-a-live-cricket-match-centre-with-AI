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
      className="space-y-4 rounded-xl border border-slate-800 bg-[#0d1713] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-white">Ask the Match</h2>
          <p className="mt-0.5 text-xs text-slate-400">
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
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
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
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                readAloud
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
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
            className="rounded-full border border-emerald-900/80 bg-emerald-950/40 px-3 py-1 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-500/60 hover:bg-emerald-900/50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {q}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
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
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        />
        {speechSupported && (
          <button
            type="button"
            onClick={handleVoiceToggle}
            aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={isListening}
            className={`inline-flex shrink-0 items-center justify-center rounded-lg border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              isListening
                ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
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
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isLoading ? 'Asking...' : 'Ask'}</span>
        </button>
      </form>

      {isLoading && history.length === 0 && (
        <div
          aria-busy="true"
          className="h-20 animate-pulse rounded-lg border border-slate-800 bg-slate-950/60"
        />
      )}

      {!isLoading && history.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-6 text-center">
          <MessageSquare
            className="mx-auto h-5 w-5 text-slate-500"
            aria-hidden="true"
          />
          <p className="mt-2 text-xs text-slate-400">
            Tap a suggested question or type your own above.
          </p>
        </div>
      ) : (
        <div className="space-y-3" data-testid="ask-history">
          {history.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
            >
              <p className="text-xs font-semibold text-emerald-300">
                Q: {item.question}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-100">
                {item.answer}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
