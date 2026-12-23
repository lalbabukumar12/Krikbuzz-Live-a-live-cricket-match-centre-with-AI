import { EventEmitter } from 'node:events';
import type { BallWsMessage, MatchWsEvent } from '@krikbuzz/shared';

type BallListener = (ball: BallWsMessage) => void;
type EventListener = (event: MatchWsEvent) => void;

class MatchEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public emitBall(ball: BallWsMessage): void {
    this.emitter.emit(`ball:${ball.matchId}`, ball);
    this.emitter.emit('ball:*', ball);
    this.emitter.emit(`event:${ball.matchId}`, ball);
  }

  public emitEvent(event: MatchWsEvent): void {
    if (event.type === 'ball') {
      this.emitBall(event);
      return;
    }
    this.emitter.emit(`event:${event.matchId}`, event);
  }

  public onBall(matchId: string, listener: BallListener): () => void {
    const channel = `ball:${matchId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }

  public onEvent(matchId: string, listener: EventListener): () => void {
    const channel = `event:${matchId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }

  public onAnyBall(listener: BallListener): () => void {
    this.emitter.on('ball:*', listener);
    return () => {
      this.emitter.off('ball:*', listener);
    };
  }
}

export const matchEventBus = new MatchEventBus();
