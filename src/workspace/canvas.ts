/**
 * The visual architecture. It holds positions and links only; every parameter lives in the shared
 * experiment. A complete canvas always corresponds to exactly one supported topology.
 */
export type NodeKind = 'traffic' | 'balancer' | 'api' | 'database';

export interface CanvasNode {
  /** traffic, balancer, db, or api-1 to api-6 (the engine's resource names). */
  readonly id: string;
  readonly kind: NodeKind;
  readonly x: number;
  readonly y: number;
}
export interface CanvasLink {
  readonly source: string;
  readonly target: string;
}
export interface Canvas {
  readonly nodes: readonly CanvasNode[];
  readonly links: readonly CanvasLink[];
}

export type CanvasFix =
  | { readonly type: 'add'; readonly kind: NodeKind }
  | { readonly type: 'connect'; readonly source: string; readonly target: string };

export interface CanvasIssue {
  readonly message: string;
  readonly fixLabel: string;
  readonly fix: CanvasFix;
}

export const MAX_REPLICAS = 6;
export const NODE_WIDTH = 188;
export const NODE_HEIGHT = 96;
const COLUMN: Readonly<Record<NodeKind, number>> = { traffic: 0, balancer: 256, api: 512, database: 768 };
const ROW = 156;

export const NODE_LABELS: Readonly<Record<NodeKind, string>> = {
  traffic: 'Traffic source',
  balancer: 'Load balancer',
  api: 'API replica',
  database: 'PostgreSQL',
};
const SINGLE_ID = { traffic: 'traffic', balancer: 'balancer', database: 'db' } as const;

const replicaNumber = (id: string): number => Number(id.slice('api-'.length));
export const replicas = (canvas: Canvas): CanvasNode[] =>
  canvas.nodes.filter((n) => n.kind === 'api').sort((a, b) => replicaNumber(a.id) - replicaNumber(b.id));
const find = (canvas: Canvas, kind: NodeKind): CanvasNode | undefined => canvas.nodes.find((n) => n.kind === kind);
const linked = (canvas: Canvas, source: string, target: string): boolean =>
  canvas.links.some((l) => l.source === source && l.target === target);

export function nodeTitle(node: Pick<CanvasNode, 'id' | 'kind'>): string {
  return node.kind === 'api' ? `API replica ${replicaNumber(node.id)}` : NODE_LABELS[node.kind];
}

/** Left-to-right layout with the replicas centered vertically. */
export function autoLayout(replicaCount: number): Canvas {
  const middle = ((replicaCount - 1) * ROW) / 2;
  const nodes: CanvasNode[] = [
    { id: 'traffic', kind: 'traffic', x: COLUMN.traffic, y: middle },
    { id: 'balancer', kind: 'balancer', x: COLUMN.balancer, y: middle },
    { id: 'db', kind: 'database', x: COLUMN.database, y: middle },
  ];
  const links: CanvasLink[] = [{ source: 'traffic', target: 'balancer' }];
  for (let i = 1; i <= replicaCount; i += 1) {
    const id = `api-${i}`;
    nodes.push({ id, kind: 'api', x: COLUMN.api, y: (i - 1) * ROW });
    links.push({ source: 'balancer', target: id }, { source: id, target: 'db' });
  }
  return { nodes, links };
}

/** Null when a component of this kind can be added, otherwise the reason it cannot. */
export function addBlocked(canvas: Canvas, kind: NodeKind): string | null {
  if (kind === 'api') {
    return replicas(canvas).length >= MAX_REPLICAS ? `At most ${MAX_REPLICAS} API replicas are supported.` : null;
  }
  return find(canvas, kind) === undefined ? null : `Only one ${NODE_LABELS[kind].toLowerCase()} is supported.`;
}

function freePosition(canvas: Canvas, kind: NodeKind): { x: number; y: number } {
  const x = COLUMN[kind];
  let y = 0;
  while (canvas.nodes.some((n) => Math.abs(n.x - x) < NODE_WIDTH && Math.abs(n.y - y) < NODE_HEIGHT)) y += ROW;
  return { x, y };
}

export function addNode(canvas: Canvas, kind: NodeKind, position?: { x: number; y: number }): Canvas {
  if (addBlocked(canvas, kind) !== null) return canvas;
  const id = kind === 'api' ? `api-${replicas(canvas).length + 1}` : SINGLE_ID[kind];
  const { x, y } = position ?? freePosition(canvas, kind);
  return { ...canvas, nodes: [...canvas.nodes, { id, kind, x, y }] };
}

export function moveNode(canvas: Canvas, id: string, x: number, y: number): Canvas {
  return { ...canvas, nodes: canvas.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) };
}

/** Removes nodes and their links, then renumbers replicas so they stay api-1 to api-n. */
export function removeNodes(canvas: Canvas, ids: readonly string[]): Canvas {
  const kept = { ...canvas, nodes: canvas.nodes.filter((n) => !ids.includes(n.id)) };
  const renamed = new Map(replicas(kept).map((n, i) => [n.id, `api-${i + 1}`]));
  const rename = (id: string): string => renamed.get(id) ?? id;
  return {
    nodes: kept.nodes.map((n) => ({ ...n, id: rename(n.id) })),
    links: canvas.links
      .filter((l) => !ids.includes(l.source) && !ids.includes(l.target))
      .map((l) => ({ source: rename(l.source), target: rename(l.target) })),
  };
}

/** Null when the link is allowed, otherwise an explanation for the user. */
export function connectBlocked(canvas: Canvas, source: string, target: string): string | null {
  const from = canvas.nodes.find((n) => n.id === source);
  const to = canvas.nodes.find((n) => n.id === target);
  if (from === undefined || to === undefined) return 'Both ends of a connection must be components.';
  if (linked(canvas, source, target)) return 'These components are already connected.';
  const route = `${from.kind}>${to.kind}`;
  if (route === 'traffic>balancer' || route === 'balancer>api' || route === 'api>database') return null;
  return (
    `${nodeTitle(from)} cannot send requests to ${nodeTitle(to)}. ` +
    'The supported route is traffic source, load balancer, API replica, PostgreSQL.'
  );
}

export function connect(canvas: Canvas, source: string, target: string): Canvas {
  if (connectBlocked(canvas, source, target) !== null) return canvas;
  return { ...canvas, links: [...canvas.links, { source, target }] };
}

export function disconnect(canvas: Canvas, removed: readonly CanvasLink[]): Canvas {
  return {
    ...canvas,
    links: canvas.links.filter((l) => !removed.some((r) => r.source === l.source && r.target === l.target)),
  };
}

export function applyFix(canvas: Canvas, fix: CanvasFix): Canvas {
  return fix.type === 'add' ? addNode(canvas, fix.kind) : connect(canvas, fix.source, fix.target);
}

/** Everything that stops the canvas from being a runnable architecture. */
export function canvasIssues(canvas: Canvas): CanvasIssue[] {
  const issues: CanvasIssue[] = [];
  const missing = (['traffic', 'balancer', 'api', 'database'] as const).filter((k) => find(canvas, k) === undefined);
  for (const kind of missing) {
    const name = NODE_LABELS[kind];
    const article = kind === 'api' ? 'An' : 'A';
    issues.push({
      message: `${kind === 'database' ? name : `${article} ${name.toLowerCase().replace('api', 'API')}`} is required.`,
      fixLabel: `Add ${kind === 'database' ? name : name.toLowerCase().replace('api', 'API')}`,
      fix: { type: 'add', kind },
    });
  }
  const need = (source: CanvasNode | undefined, target: CanvasNode | undefined): void => {
    if (source === undefined || target === undefined || linked(canvas, source.id, target.id)) return;
    issues.push({
      message: `${nodeTitle(source)} is not connected to ${nodeTitle(target)}.`,
      fixLabel: 'Connect',
      fix: { type: 'connect', source: source.id, target: target.id },
    });
  };
  const balancer = find(canvas, 'balancer');
  need(find(canvas, 'traffic'), balancer);
  for (const api of replicas(canvas)) {
    need(balancer, api);
    need(api, find(canvas, 'database'));
  }
  return issues;
}

/** Adds connected replicas or removes the last ones, keeping every other position. */
export function withReplicas(canvas: Canvas, count: number): Canvas {
  let next = canvas;
  while (replicas(next).length > count) {
    next = removeNodes(next, [replicas(next).at(-1)?.id ?? '']);
  }
  while (replicas(next).length < count) {
    next = addNode(next, 'api');
    const id = replicas(next).at(-1)?.id ?? '';
    next = connect(connect(next, 'balancer', id), id, 'db');
  }
  return next;
}
