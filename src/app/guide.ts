/** The steps of the first-use guide. Each one moves on when its event happens; the user can also move on by hand. */
export type GuideEvent = 'opened' | 'selected' | 'completed' | 'read' | 'edited' | 'compared' | 'finished';

export const GUIDE_STEPS: readonly { readonly title: string; readonly event: GuideEvent; /** The event also counts from this earlier step on. */ readonly from: number }[] = [
  { title: 'Open an example', event: 'opened', from: 0 },
  { title: 'Read the architecture', event: 'selected', from: 0 },
  { title: 'Run it', event: 'completed', from: 0 },
  { title: 'Find the bottleneck', event: 'read', from: 3 },
  { title: 'Change something', event: 'edited', from: 3 },
  { title: 'Run it again', event: 'completed', from: 5 },
  { title: 'Compare the two runs', event: 'compared', from: 6 },
  { title: 'Keep your work', event: 'finished', from: 7 },
];

/** The step after an event, or null when the guide is closed or finished. Other events change nothing. */
export function nextStep(step: number | null, event: GuideEvent | 'next'): number | null {
  if (step === null) return null;
  // People do not always follow the order, so a step can be done early: running at once also covers opening and reading.
  const done = event === 'next' ? step : GUIDE_STEPS.findIndex((s, i) => i >= step && s.event === event && s.from <= step);
  if (done < 0) return step;
  return done + 1 < GUIDE_STEPS.length ? done + 1 : null;
}

const KEY = 'archlab.guide';

export function guideWasClosed(): boolean {
  try {
    return localStorage.getItem(KEY) === 'closed';
  } catch {
    return false;
  }
}
export function rememberGuideClosed(): void {
  try {
    localStorage.setItem(KEY, 'closed');
  } catch {
    // Without storage the guide simply shows again next time.
  }
}
