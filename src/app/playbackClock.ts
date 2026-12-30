import { nextActivity, SPEEDS_US, suggestedSpeed, type Playback } from '../workspace/playback.ts';

export interface PlaybackState {
  readonly timeUs: number;
  readonly playing: boolean;
  /** Virtual microseconds per real second. */
  readonly speedUs: number;
  readonly skipIdle: boolean;
}

/** Longest real time one tick may represent, so a stalled tab does not jump ahead. */
const MAX_TICK_MS = 1000;
const LINGER_SECONDS = 0.35;

/** Virtual playback clock. It reads the finished trace and cannot influence a simulation. */
export class PlaybackClock {
  readonly playback: Playback;
  private state: PlaybackState;
  private readonly listeners = new Set<() => void>();

  constructor(playback: Playback) {
    this.playback = playback;
    this.state = { timeUs: 0, playing: false, speedUs: suggestedSpeed(playback), skipIdle: true };
  }

  readonly getState = (): PlaybackState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** How long finished requests stay visible. */
  get lingerUs(): number {
    return this.state.speedUs * LINGER_SECONDS;
  }

  play(): void {
    const ended = this.state.timeUs >= this.playback.durationUs;
    this.update({ playing: true, timeUs: ended ? 0 : this.state.timeUs });
  }
  pause(): void {
    this.update({ playing: false });
  }
  restart(): void {
    this.update({ timeUs: 0 });
  }
  seek(timeUs: number): void {
    this.update({ timeUs: Math.min(this.playback.durationUs, Math.max(0, timeUs)) });
  }
  setSpeed(speedUs: number): void {
    if ((SPEEDS_US as readonly number[]).includes(speedUs)) this.update({ speedUs });
  }
  setSkipIdle(skipIdle: boolean): void {
    this.update({ skipIdle });
  }
  nextRequest(): void {
    const next = this.playback.timelines.find((t) => t.startUs > this.state.timeUs);
    if (next !== undefined) this.seek(next.startUs);
  }

  advance(elapsedMs: number): void {
    const { playing, speedUs, skipIdle } = this.state;
    if (!playing) return;
    let timeUs = this.state.timeUs + (speedUs * Math.min(MAX_TICK_MS, elapsedMs)) / 1000;
    if (skipIdle) timeUs = nextActivity(this.playback, timeUs, this.lingerUs) ?? timeUs;
    const ended = timeUs >= this.playback.durationUs;
    this.update({ timeUs: ended ? this.playback.durationUs : timeUs, playing: !ended });
  }

  private update(change: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}
