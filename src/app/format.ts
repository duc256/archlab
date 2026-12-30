/** Display rounding only; exports keep full precision. Undefined metrics are never shown as zero. */
export function formatNumber(value: number | null, unit = '', digits = 3): string {
  if (value === null) return 'Unavailable';
  const rounded = value.toLocaleString('en-US', { maximumFractionDigits: digits });
  // A tiny negative number would otherwise read "-0".
  const text = rounded === '-0' ? '0' : rounded;
  if (unit === '') return text;
  return unit === '%' ? `${text}%` : `${text} ${unit}`;
}

export function formatSigned(value: number | null, unit = '', digits = 3): string {
  return value !== null && value > 0 ? `+${formatNumber(value, unit, digits)}` : formatNumber(value, unit, digits);
}

/** Virtual time with a unit that suits its size. */
export function formatDuration(us: number): string {
  if (us < 1000) return `${us.toLocaleString('en-US', { maximumFractionDigits: 0 })} µs`;
  if (us < 1_000_000) return formatNumber(us / 1000, 'ms', 2);
  return formatNumber(us / 1_000_000, 's', 3);
}

/** Text safe for a file name on Windows. */
export function fileName(base: string, suffix: string): string {
  const safe = base.replace(/[^\p{L}\p{N}._ -]/gu, '_').trim().slice(0, 60) || 'archlab';
  return `${safe}${suffix}`;
}

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Revoking in the same task can abort the download in some browsers.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

export const toJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
