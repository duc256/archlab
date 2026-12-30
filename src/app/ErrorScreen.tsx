import { Component, type ReactNode } from 'react';
import { download } from './format.ts';
import { savedText } from './storage.ts';

/** Shown instead of an empty page if drawing the app fails. The saved workspace is left untouched. */
export class ErrorScreen extends Component<{ readonly children: ReactNode }, { readonly error: Error | null }> {
  override state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const saved = savedText();
    return (
      <main className="page" role="alert">
        <h1>ArchLab stopped working</h1>
        <p>
          Reload the page to continue from the last saved state. If this happens again, download your saved
          workspace first, so that you keep a copy.
        </p>
        <p className="muted">{error.message}</p>
        <div className="page-head">
          <button type="button" className="primary" onClick={() => { window.location.reload(); }}>Reload</button>
          {saved !== null && (
            <button type="button" onClick={() => { download('archlab-saved-workspace.json', saved); }}>Download saved workspace</button>
          )}
        </div>
      </main>
    );
  }
}
