import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { formatNumber } from './format.ts';
import { GUIDE_STEPS } from './guide.ts';

interface Props {
  readonly step: number;
  readonly users: number;
  /** The likely bottleneck of the run on screen: a name, null if none was found, undefined without a run. */
  readonly bottleneck: string | null | undefined;
  readonly onOpenExample: () => void;
  readonly onOpenCompare: () => void;
  readonly onNext: () => void;
  readonly onClose: () => void;
}

/** One step at a time, beside the real controls. It blocks nothing and can be closed at any point. */
export function Guide({ step, users, bottleneck, onOpenExample, onOpenCompare, onNext, onClose }: Props) {
  const ref = useRef<HTMLElement>(null);
  // Some steps have a button of their own, which disappears when used. Keep the keyboard here.
  const hadFocus = useRef(false);
  useEffect(() => {
    if (hadFocus.current && document.activeElement === document.body) ref.current?.focus();
  }, [step]);

  const found = bottleneck === undefined ? 'After a run, the component that limits the system is marked on the canvas.'
    : bottleneck === null ? 'No component was both busy and queueing in this run, so none is marked. The load may simply be low.'
      : `Marked on the canvas: ${bottleneck}. It is busy almost all the time and requests wait for it. That is strong evidence, not proof.`;
  const texts: readonly ReactNode[] = [
    'ArchLab predicts how a small web system copes with load. Start with one whose API is too small. Your own scenarios stay as they are.',
    'Requests go from left to right: users, load balancer, API replicas, PostgreSQL. Select a component to see its settings.',
    `${formatNumber(users)} modeled users each send a request, wait for the answer, pause and repeat. Use Run simulation to see whether the design keeps up.`,
    found,
    'Give the limiting component more capacity. For the API, select a replica, then add another one or raise its CPU limit.',
    'Run the changed design. The first run is kept, so you can compare them.',
    'See the two runs side by side.',
    'Your work is saved in this browser. To keep a copy or share it, use Export workspace, or Export result under Results.',
  ];
  const last = step === GUIDE_STEPS.length - 1;
  return (
    <section className="guide" aria-label="Getting started" data-testid="guide" ref={ref} tabIndex={-1}
      onFocus={() => { hadFocus.current = true; }} onBlur={(e) => { hadFocus.current = e.relatedTarget === null; }}>
      <span className="guide-count">Step {step + 1} of {GUIDE_STEPS.length}</span>
      <p aria-live="polite"><strong>{GUIDE_STEPS[step]?.title}.</strong> {texts[step]}</p>
      <span className="guide-actions">
        {step === 0 && <button type="button" className="secondary" onClick={onOpenExample}>Open the example</button>}
        {step === 6 && <button type="button" className="secondary" onClick={onOpenCompare}>Open the comparison</button>}
        <button type="button" className={last || step === 3 ? 'secondary' : 'quiet'} onClick={onNext}>{last ? 'Finish' : step === 3 ? 'Next' : 'Skip step'}</button>
        <button type="button" className="icon-button" aria-label="Close the guide" title="Close the guide" onClick={onClose}><X aria-hidden size={16} /></button>
      </span>
    </section>
  );
}
