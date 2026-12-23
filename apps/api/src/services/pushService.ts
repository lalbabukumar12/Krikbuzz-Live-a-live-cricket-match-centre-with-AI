import type { BallWsMessage } from '@krikbuzz/shared';
import { sendNotification, setVapidDetails } from 'web-push';
import { getEnv } from '../config/env.js';
import { prisma } from '../lib/prisma.js';

export type WebPushSender = (
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  },
  payload: string,
) => Promise<void>;

let senderOverride: WebPushSender | null = null;
let vapidConfigured = false;

export function setWebPushSenderOverride(sender: WebPushSender | null): void {
  senderOverride = sender;
}

export function isWebPushConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

function getSender(): WebPushSender | null {
  if (senderOverride) {
    return senderOverride;
  }

  const env = getEnv();
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return null;
  }

  if (!vapidConfigured) {
    setVapidDetails(
      env.VAPID_SUBJECT,
      env.VAPID_PUBLIC_KEY,
      env.VAPID_PRIVATE_KEY,
    );
    vapidConfigured = true;
  }

  return async (sub, payload) => {
    await sendNotification(sub, payload);
  };
}

export async function sendWicketPushNotifications(
  ball: BallWsMessage,
): Promise<{ sent: number; removed: number; skippedCooldown: number }> {
  if (!ball.isWicket) {
    return { sent: 0, removed: 0, skippedCooldown: 0 };
  }

  const sender = getSender();
  if (!sender) {
    return { sent: 0, removed: 0, skippedCooldown: 0 };
  }

  const env = getEnv();
  const now = new Date();
  const cutoff = new Date(now.getTime() - env.PUSH_COOLDOWN_MS);

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { matchId: ball.matchId },
  });

  if (subscriptions.length === 0) {
    return { sent: 0, removed: 0, skippedCooldown: 0 };
  }

  const outName = ball.dismissedPlayer ?? ball.striker;
  const sb = ball.scoreboard;
  const payload = JSON.stringify({
    title: `WICKET! ${outName} (${ball.wicketType ?? 'out'})`,
    body: `${sb.battingTeamShort} ${String(sb.runs)}/${String(sb.wickets)} (${sb.overs} ov) — ${ball.bowler}`,
    url: `/matches/${ball.matchId}`,
  });

  let sent = 0;
  let removed = 0;
  let skippedCooldown = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      if (sub.lastNotifiedAt && sub.lastNotifiedAt > cutoff) {
        skippedCooldown += 1;
        return;
      }

      try {
        await sender(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
        );
        sent += 1;
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { lastNotifiedAt: now },
        });
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await prisma.pushSubscription
            .delete({ where: { id: sub.id } })
            .catch(() => undefined);
        }
      }
    }),
  );

  return { sent, removed, skippedCooldown };
}
