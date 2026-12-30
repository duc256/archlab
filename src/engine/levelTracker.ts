/** The measurement window [startUs, endUs), and the time-series bins covering [0, endUs). */
export interface Window {
  readonly startUs: number;
  readonly endUs: number;
  readonly binWidthUs: number;
}

export function makeWindow(startUs: number, endUs: number, maxBins: number, minBinWidthUs = 1): Window {
  return { startUs, endUs, binWidthUs: Math.max(minBinWidthUs, Math.ceil(endUs / maxBins)) };
}

/**
 * Exact time integral of a piecewise-constant level (busy slots, queue length).
 * Only time inside the window counts towards `area` and `peak`; drain is excluded.
 */
export class LevelTracker {
  private readonly window: Window;
  private readonly bins: Float64Array;
  private level = 0;
  private lastUs = 0;
  private areaValue = 0;
  private peakValue = 0;

  constructor(window: Window) {
    this.window = window;
    this.bins = new Float64Array(Math.ceil(window.endUs / window.binWidthUs));
  }

  /** Level-microseconds accumulated inside the window. */
  get areaUs(): number {
    return this.areaValue;
  }

  /** Highest level at any instant in the window, including one carried in from warmup. */
  get peak(): number {
    return this.peakValue;
  }

  set(nowUs: number, level: number): void {
    this.advance(nowUs);
    this.level = level;
    if (nowUs >= this.window.startUs && nowUs < this.window.endUs && level > this.peakValue) {
      this.peakValue = level;
    }
  }

  /** Integrates the current level up to `nowUs` (clipped to the window end). */
  advance(nowUs: number): void {
    const { startUs, endUs, binWidthUs } = this.window;
    const to = Math.min(nowUs, endUs);
    if (to > this.lastUs && this.level > 0) {
      const from = this.lastUs;
      if (to > startUs) {
        this.areaValue += this.level * (to - Math.max(from, startUs));
        if (this.level > this.peakValue) this.peakValue = this.level;
      }
      for (let bin = Math.floor(from / binWidthUs); bin * binWidthUs < to; bin += 1) {
        const lo = Math.max(from, bin * binWidthUs);
        const hi = Math.min(to, (bin + 1) * binWidthUs);
        this.bins[bin] = (this.bins[bin] ?? 0) + this.level * (hi - lo);
      }
    }
    if (nowUs > this.lastUs) this.lastUs = nowUs;
  }

  /** Mean level per bin. The last bin may be shorter than the others. */
  binMeans(): number[] {
    const { endUs, binWidthUs } = this.window;
    return Array.from(this.bins, (area, i) => area / (Math.min(endUs, (i + 1) * binWidthUs) - i * binWidthUs));
  }
}
