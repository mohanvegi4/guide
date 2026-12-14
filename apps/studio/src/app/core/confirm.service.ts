import { Injectable, signal } from '@angular/core';

export interface ConfirmRequest {
  message: string;
  confirmLabel: string;
  /** Destructive: the confirm button is red. */
  danger: boolean;
}

/**
 * Asks the user to confirm an action in the Studio's own dialog
 * (ConfirmDialogComponent, in the app shell). Replaces window.confirm(),
 * which embedded browsers may block, answering "no" without showing anything.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly pending = signal<ConfirmRequest | null>(null);
  private resolve: ((ok: boolean) => void) | null = null;

  ask(message: string, options: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
    this.answer(false);
    this.pending.set({ message, confirmLabel: options.confirmLabel ?? 'Confirm', danger: options.danger ?? false });
    return new Promise((resolve) => (this.resolve = resolve));
  }

  answer(ok: boolean): void {
    const resolve = this.resolve;
    this.resolve = null;
    this.pending.set(null);
    resolve?.(ok);
  }
}
