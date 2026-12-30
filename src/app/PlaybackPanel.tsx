import { useEffect, useSyncExternalStore } from 'react';
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import type { TraceSummary } from '../engine/trace.ts';
import { frameAt, SPEEDS_US } from '../workspace/playback.ts';
import { formatDuration, formatNumber } from './format.ts';
import type { PlaybackClock } from './playbackClock.ts';
import { useReducedMotion } from './useReducedMotion.ts';

const REDUCED_MOTION_STEP_MS = 500;

interface Props {
  readonly clock: PlaybackClock;
  readonly summary: TraceSummary;
  readonly attempts: number;
  readonly runNumber: number;
}

export function PlaybackPanel({ clock, summary, attempts, runNumber }: Props) {
  const state = useSyncExternalStore(clock.subscribe, clock.getState);
  const reducedMotion = useReducedMotion();
  const { playback } = clock;
  const frame = frameAt(playback, state.timeUs, clock.lingerUs);

  useEffect(() => {
    if (!state.playing) return;
    if (reducedMotion) {
      const timer = setInterval(() => {
        clock.advance(REDUCED_MOTION_STEP_MS);
      }, REDUCED_MOTION_STEP_MS);
      return () => {
        clearInterval(timer);
      };
    }
    let last = performance.now();
    let request = requestAnimationFrame(function tick(now) {
      clock.advance(Math.max(0, now - last));
      last = now;
      request = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(request);
    };
  }, [clock, reducedMotion, state.playing]);

  return (
    <section className="playback" aria-label="Request replay" data-testid="playback">
      <div className="playback-controls">
        <button
          type="button"
          className="icon-button"
          aria-label="Restart replay"
          title="Restart"
          onClick={() => {
            clock.restart();
          }}
        >
          <RotateCcw aria-hidden size={16} />
        </button>
        <button
          type="button"
          className="play"
          onClick={() => {
            if (state.playing) clock.pause();
            else clock.play();
          }}
        >
          {state.playing ? <Pause aria-hidden size={16} /> : <Play aria-hidden size={16} />}
          {state.playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Jump to the next sampled request"
          title="Next sampled request"
          onClick={() => {
            clock.nextRequest();
          }}
        >
          <SkipForward aria-hidden size={16} />
        </button>
        <input
          type="range"
          aria-label="Virtual time"
          aria-valuetext={formatDuration(state.timeUs)}
          min={0}
          max={playback.durationUs}
          step="any"
          value={state.timeUs}
          onChange={(e) => {
            clock.seek(Math.round(Number(e.target.value)));
          }}
        />
        <span className="playback-time" data-testid="playback-time">
          {formatDuration(state.timeUs)} of {formatDuration(playback.durationUs)}
        </span>
        <label className="inline">
          Speed
          <select
            value={state.speedUs}
            onChange={(e) => {
              clock.setSpeed(Number(e.target.value));
            }}
          >
            {SPEEDS_US.map((s) => (
              <option key={s} value={s}>
                {formatDuration(s)} per second
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={state.skipIdle}
            onChange={(e) => {
              clock.setSkipIdle(e.target.checked);
            }}
          />
          Skip gaps
        </label>
      </div>
      <div className="playback-notes">
      <ul className="legend" data-testid="playback-counts">
        <li><i className="key key-travel" />{formatNumber(frame.inFlight)} in flight</li>
        <li><i className="key key-waiting" />Waiting</li>
        <li><i className="key key-processing" />Processing</li>
        <li><i className="key key-success" />{formatNumber(frame.completed)} succeeded</li>
        <li><i className="key key-timeout" />{formatNumber(frame.timedOut)} timed out</li>
        {frame.hidden > 0 && <li>{formatNumber(frame.hidden)} more not drawn</li>}
      </ul>
      <p className="hint" data-testid="sampling">
        Run {runNumber}.{' '}
        {summary.sample_every === 1
          ? `All ${formatNumber(attempts)} requests were recorded.`
          : `Only sampled requests are shown: ${formatNumber(summary.sampled_requests)} of ${formatNumber(attempts)} (about 1 in ${formatNumber(summary.sample_every)}). Real queues are longer than they look here; see Results for exact lengths.`}
        {summary.truncated &&
          ` The trace filled up: ${formatNumber(summary.dropped_events)} events are missing and ${formatNumber(playback.incomplete)} requests stop early.`}
      </p>
      </div>
    </section>
  );
}
