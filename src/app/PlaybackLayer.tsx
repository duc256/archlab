import { useMemo, useSyncExternalStore } from 'react';
import { getBezierPath, Position, ViewportPortal } from '@xyflow/react';
import { NODE_HEIGHT, NODE_WIDTH, type Canvas } from '../workspace/canvas.ts';
import { frameAt, type Token } from '../workspace/playback.ts';
import type { PlaybackClock } from './playbackClock.ts';
import { useReducedMotion } from './useReducedMotion.ts';

interface Point {
  readonly x: number;
  readonly y: number;
}
type Curve = readonly [Point, Point, Point, Point];

/** The same Bezier curve React Flow draws for the link. */
function linkCurve(canvas: Canvas, source: string, target: string): Curve | null {
  const from = canvas.nodes.find((n) => n.id === source);
  const to = canvas.nodes.find((n) => n.id === target);
  if (from === undefined || to === undefined) return null;
  const [path] = getBezierPath({
    sourceX: from.x + NODE_WIDTH, sourceY: from.y + NODE_HEIGHT / 2, sourcePosition: Position.Right,
    targetX: to.x, targetY: to.y + NODE_HEIGHT / 2, targetPosition: Position.Left,
  });
  const n = (path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number);
  const at = (i: number): Point => ({ x: n[i] ?? 0, y: n[i + 1] ?? 0 });
  return [at(0), at(2), at(4), at(6)];
}

function pointOn([a, b, c, d]: Curve, t: number): Point {
  const u = 1 - t;
  const mix = (p: number, q: number, r: number, s: number): number =>
    u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
  return { x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) };
}

const PER_ROW = 11;
const GAP = 10;
const LABEL_WIDTH = 72;

export function PlaybackLayer({ canvas, clock }: { readonly canvas: Canvas; readonly clock: PlaybackClock }) {
  const state = useSyncExternalStore(clock.subscribe, clock.getState);
  const reducedMotion = useReducedMotion();
  const curves = useMemo(
    () => new Map(canvas.links.map((l) => [`${l.source}>${l.target}`, linkCurve(canvas, l.source, l.target)])),
    [canvas],
  );
  const frame = frameAt(clock.playback, state.timeUs, clock.lingerUs);

  const position = (token: Token): Point | null => {
    if (token.state === 'travel') {
      // Responses travel the same link backwards, drawn slightly below the requests.
      const forward = curves.get(`${token.source}>${token.target}`);
      const backward = curves.get(`${token.target}>${token.source}`);
      const curve = forward ?? backward;
      if (curve === undefined || curve === null) return null;
      const progress = reducedMotion ? 0.5 : token.progress;
      const p = pointOn(curve, forward !== undefined ? progress : 1 - progress);
      return { x: p.x, y: p.y + (forward !== undefined ? -5 : 5) };
    }
    const node = canvas.nodes.find((n) => n.id === token.node);
    if (node === undefined) return null;
    const column = token.slot % PER_ROW;
    const row = Math.floor(token.slot / PER_ROW);
    if (token.state === 'waiting') {
      return { x: node.x + LABEL_WIDTH + column * GAP, y: node.y + NODE_HEIGHT + 11 + row * GAP };
    }
    const lift = token.state === 'processing' ? 10 : 22;
    return { x: node.x + 8 + column * GAP, y: node.y - lift - row * GAP };
  };

  return (
    <ViewportPortal>
      <svg className="tokens" aria-hidden data-testid="tokens" data-count={frame.tokens.length}>
        {frame.tokens.map((token) => {
          const p = position(token);
          if (p === null) return null;
          const props = { key: token.requestId, className: `token token-${token.state}`, 'data-request': token.requestId };
          return token.state === 'timeout' ? (
            <path {...props} key={token.requestId} d={`M${p.x - 3},${p.y - 3}l6,6m0,-6l-6,6`} />
          ) : (
            <circle {...props} key={token.requestId} cx={p.x} cy={p.y} r={token.state === 'travel' ? 4.5 : 3.5} />
          );
        })}
        {[...frame.nodes].map(([id, counts]) => {
          const node = canvas.nodes.find((n) => n.id === id);
          return node === undefined || counts.waiting === 0 ? null : (
            <text key={id} x={node.x + 2} y={node.y + NODE_HEIGHT + 15}>
              {counts.waiting} waiting
            </text>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}
