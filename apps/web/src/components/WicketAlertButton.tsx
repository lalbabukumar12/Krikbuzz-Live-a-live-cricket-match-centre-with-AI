import { Bell, BellOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiClient } from '../lib/api';

interface WicketAlertButtonProps {
  matchId: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function WicketAlertButton({ matchId }: WicketAlertButtonProps) {
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const [isSupported] = useState<boolean>(
    () =>
      typeof Notification !== 'undefined' &&
      'serviceWorker' in navigator &&
      typeof PushManager !== 'undefined',
  );

  useEffect(() => {
    if (!isSupported) return;
    const abort = new AbortController();

    void apiClient
      .getVapidPublicKey()
      .then(async (res) => {
        if (abort.signal.aborted || !res.enabled || !res.publicKey) return;
        setVapidKey(res.publicKey);
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          setIsSubscribed(true);
        }
      })
      .catch(() => undefined);

    return () => {
      abort.abort();
    };
  }, [isSupported]);

  if (!isSupported || !vapidKey) {
    return null;
  }

  const handleToggle = async (): Promise<void> => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      if (isSubscribed) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await apiClient.unsubscribePush(sub.endpoint);
          await sub.unsubscribe();
        }
        setIsSubscribed(false);
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          return;
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
        const json = sub.toJSON();
        const p256dh = json.keys?.p256dh;
        const auth = json.keys?.auth;
        if (json.endpoint && p256dh && auth) {
          await apiClient.subscribePush(matchId, {
            endpoint: json.endpoint,
            keys: { p256dh, auth },
          });
          setIsSubscribed(true);
        }
      }
    } catch {
      // Ignore user cancellation / permission errors
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={isBusy}
      onClick={() => {
        void handleToggle();
      }}
      aria-pressed={isSubscribed}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        isSubscribed
          ? 'border-primary/40 bg-primary/15 text-primary'
          : 'border-border-strong bg-surface-2 text-muted hover:border-primary/50 hover:text-foreground'
      }`}
    >
      {isSubscribed ? (
        <>
          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Disable alerts</span>
        </>
      ) : (
        <>
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Wicket alerts</span>
        </>
      )}
    </button>
  );
}
