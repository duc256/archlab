import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { MAX_INPUT_BYTES } from '../domain/strictJson.ts';
import { describeLimits, fieldProblem, type Limits } from './fields.ts';

interface NumberFieldProps {
  readonly label: string;
  readonly unit?: string;
  readonly value: number;
  readonly limits: Limits;
  readonly help?: ReactNode;
  readonly onChange: (value: number) => void;
}

/** Commits every parseable number; validation then blocks runs until it is in range. */
export function NumberField({ label, unit, value, limits, help, onChange }: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
  const problem = fieldProblem(text, limits);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <span className="field-input">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            setDraft(e.target.value);
            if (/^-?\d+(\.\d+)?$/.test(e.target.value.trim())) onChange(Number(e.target.value));
          }}
          onBlur={() => {
            setDraft(null);
          }}
        />
        {unit !== undefined && <span className="unit">{unit}</span>}
      </span>
      <p id={`${id}-hint`} className={problem === null ? 'hint' : 'hint error'}>
        {problem ?? describeLimits(limits)}
      </p>
      {help !== undefined && <p className="hint">{help}</p>}
    </div>
  );
}

interface FileButtonProps {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly onText: (text: string, fileName: string) => void;
  readonly onError: (message: string) => void;
}

/** Reads a local file. Size and UTF-8 validity are checked before any parsing. */
export function FileButton({ label, icon, onText, onError }: FileButtonProps) {
  const read = async (file: File): Promise<void> => {
    if (file.size > MAX_INPUT_BYTES) {
      onError(`${file.name} is larger than the 2 MiB limit.`);
      return;
    }
    try {
      onText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()), file.name);
    } catch {
      onError(`${file.name} could not be read as UTF-8 text.`);
    }
  };
  return (
    <label className="button file-button">
      {icon}
      {label}
      <input
        type="file"
        className="visually-hidden"
        accept=".json,application/json"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file !== undefined) void read(file);
          // Lets the same file be chosen again after it is fixed on disk.
          e.target.value = '';
        }}
      />
    </label>
  );
}

interface ScrollAreaProps {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A wide or tall table that scrolls on its own. The keyboard can reach it only while there is something to scroll. */
export function ScrollArea({ label, className, children }: ScrollAreaProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      setScrolls(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    if (element.firstElementChild !== null) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className={className === undefined ? 'scroll' : `scroll ${className}`}
      {...(scrolls ? { role: 'region', 'aria-label': label, tabIndex: 0 } : {})}>
      {children}
    </div>
  );
}

interface ModalProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function Modal({ title, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // A layout effect closes the dialog while it is still in the page, so focus returns to the opener.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X aria-hidden size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
