import { InvariantError } from './errors.ts';
import { LevelTracker, type Window } from './levelTracker.ts';

/** Anything that can wait for a slot. It waits in at most one resource at a time. */
export interface SlotJob<J> {
  readonly deadlineUs: number;
  waiting: WaitNode<J> | null;
}

export interface WaitNode<J> {
  readonly job: J;
  readonly resource: object;
  readonly sinceUs: number;
  previous: WaitNode<J> | null;
  next: WaitNode<J> | null;
}

export interface WaitStats {
  /** Visits arriving in the window. */
  arrivals: number;
  /** Of those, visits that got a slot (including zero waits, and grants made during drain). */
  granted: number;
  /** Of those, visits that timed out while queued. */
  abandoned: number;
  totalWaitUs: number;
  maxWaitUs: number;
}

/**
 * `slots` identical servers with one FIFO queue: CPU slots or a connection pool.
 *
 * The queue is a doubly linked list, so a timed-out waiter is unlinked in O(1). No tombstones
 * stay behind and no compaction is needed.
 */
export class SlotResource<J extends SlotJob<J>> {
  readonly id: string;
  readonly slots: number;
  readonly busy: LevelTracker;
  readonly queue: LevelTracker;
  readonly waits: WaitStats = { arrivals: 0, granted: 0, abandoned: 0, totalWaitUs: 0, maxWaitUs: 0 };
  private readonly window: Window;
  private readonly onGrant: (job: J, resource: SlotResource<J>) => void;
  private head: WaitNode<J> | null = null;
  private tail: WaitNode<J> | null = null;
  private busySlots = 0;
  private queueLength = 0;

  /** `onGrant` runs synchronously when a job gets a slot. It must not call back into the resource. */
  constructor(
    id: string,
    slots: number,
    window: Window,
    onGrant: (job: J, resource: SlotResource<J>) => void,
  ) {
    this.id = id;
    this.slots = slots;
    this.window = window;
    this.onGrant = onGrant;
    this.busy = new LevelTracker(window);
    this.queue = new LevelTracker(window);
  }

  get busyCount(): number {
    return this.busySlots;
  }
  get queuedCount(): number {
    return this.queueLength;
  }

  /** Takes a free slot now (true) or joins the back of the queue (false). */
  acquire(job: J, nowUs: number): boolean {
    if (job.waiting !== null) throw new InvariantError(`${this.id}: job is already queued`);
    if (this.inWindow(nowUs)) this.waits.arrivals += 1;
    if (this.busySlots < this.slots) {
      if (this.queueLength !== 0) throw new InvariantError(`${this.id}: idle slot with waiters`);
      this.grant(job, nowUs, nowUs);
      return true;
    }
    const node: WaitNode<J> = { job, resource: this, sinceUs: nowUs, previous: this.tail, next: null };
    if (this.tail === null) this.head = node;
    else this.tail.next = node;
    this.tail = node;
    job.waiting = node;
    this.setQueueLength(this.queueLength + 1, nowUs);
    return false;
  }

  /** Frees one slot and gives it to the oldest waiter whose deadline has not been reached. */
  release(nowUs: number): void {
    if (this.busySlots <= 0) throw new InvariantError(`${this.id}: released more slots than acquired`);
    this.setBusy(this.busySlots - 1, nowUs);
    while (this.head !== null) {
      const node = this.head;
      this.unlink(node, nowUs);
      if (node.job.deadlineUs > nowUs) {
        this.grant(node.job, node.sinceUs, nowUs);
        return;
      }
      // Its own deadline event at this same instant finalizes it.
      this.countAbandoned(node);
    }
  }

  /** Removes a queued job that timed out. */
  abandon(job: J, nowUs: number): void {
    const node = job.waiting;
    if (node === null || node.resource !== this) throw new InvariantError(`${this.id}: job is not queued here`);
    this.unlink(node, nowUs);
    this.countAbandoned(node);
  }

  private inWindow(timeUs: number): boolean {
    return timeUs >= this.window.startUs && timeUs < this.window.endUs;
  }

  private grant(job: J, sinceUs: number, nowUs: number): void {
    if (this.busySlots >= this.slots) throw new InvariantError(`${this.id}: over capacity`);
    this.setBusy(this.busySlots + 1, nowUs);
    if (this.inWindow(sinceUs)) {
      const wait = nowUs - sinceUs;
      this.waits.granted += 1;
      this.waits.totalWaitUs += wait;
      if (wait > this.waits.maxWaitUs) this.waits.maxWaitUs = wait;
    }
    this.onGrant(job, this);
  }

  private countAbandoned(node: WaitNode<J>): void {
    if (this.inWindow(node.sinceUs)) this.waits.abandoned += 1;
  }

  private unlink(node: WaitNode<J>, nowUs: number): void {
    if (node.previous === null) this.head = node.next;
    else node.previous.next = node.next;
    if (node.next === null) this.tail = node.previous;
    else node.next.previous = node.previous;
    node.previous = null;
    node.next = null;
    node.job.waiting = null;
    this.setQueueLength(this.queueLength - 1, nowUs);
  }

  private setBusy(value: number, nowUs: number): void {
    this.busySlots = value;
    this.busy.set(nowUs, value);
  }

  private setQueueLength(value: number, nowUs: number): void {
    this.queueLength = value;
    this.queue.set(nowUs, value);
  }
}
