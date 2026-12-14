import { Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ConfirmService } from '../core/confirm.service';

/** The one confirmation dialog, shown while ConfirmService has a question. */
@Component({
  selector: 'app-confirm-dialog',
  template: `
    @if (confirm.pending(); as q) {
      <div class="modal-backdrop" (click)="onBackdrop($event)">
        <div
          class="modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          aria-describedby="confirm-message"
          (keydown)="onKey($event)"
        >
          <h2 id="confirm-title">Please confirm</h2>
          <p id="confirm-message">{{ q.message }}</p>
          @if (q.confirmText !== undefined) {
            <label class="confirm-text" for="confirm-typed">Type “{{ q.confirmText }}” to confirm</label>
            <input
              #typedInput
              id="confirm-typed"
              type="text"
              autocomplete="off"
              spellcheck="false"
              [value]="typed()"
              (input)="typed.set($any($event.target).value)"
            />
          }
          <div class="toolbar modal-actions">
            <button #cancel type="button" (click)="confirm.answer(false)">Cancel</button>
            <button
              type="button"
              [class.primary]="!q.danger"
              [class.danger]="q.danger"
              [class.filled]="q.danger"
              [disabled]="q.confirmText !== undefined && typed() !== q.confirmText"
              (click)="confirm.answer(true)"
            >
              {{ q.confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ConfirmDialogComponent {
  protected readonly confirm = inject(ConfirmService);
  private readonly cancel = viewChild<ElementRef<HTMLButtonElement>>('cancel');
  private readonly typedInput = viewChild<ElementRef<HTMLInputElement>>('typedInput');
  protected readonly typed = signal('');
  private returnFocus: HTMLElement | null = null;

  constructor() {
    // Cancel gets focus when the dialog opens (the safe choice for destructive
    // actions); whatever had focus before gets it back when it closes.
    effect(() => {
      this.confirm.pending();
      untracked(() => this.typed.set(''));
    });
    effect(() => {
      const cancel = this.cancel();
      if (cancel) {
        this.returnFocus ??= document.activeElement as HTMLElement | null;
        (this.typedInput() ?? cancel).nativeElement.focus();
      } else if (this.returnFocus) {
        this.returnFocus.focus();
        this.returnFocus = null;
      }
    });
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.confirm.answer(false);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.confirm.answer(false);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input, button:not(:disabled)'),
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
