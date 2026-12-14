import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { ConfirmService } from '../core/confirm.service';

/** The one confirmation dialog, shown while ConfirmService has a question. */
@Component({
  selector: 'app-confirm-dialog',
  template: `
    @if (confirm.pending(); as q) {
      <div class="modal-backdrop" (click)="onBackdrop($event)">
        <div
          #panel
          class="modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          aria-describedby="confirm-message"
          (keydown)="onKey($event)"
        >
          <h2 id="confirm-title">Please confirm</h2>
          <p id="confirm-message">{{ q.message }}</p>
          <div class="toolbar modal-actions">
            <button #cancel type="button" (click)="confirm.answer(false)">Cancel</button>
            <button
              type="button"
              [class.primary]="!q.danger"
              [class.danger]="q.danger"
              [class.filled]="q.danger"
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
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly cancel = viewChild<ElementRef<HTMLButtonElement>>('cancel');
  private returnFocus: HTMLElement | null = null;

  constructor() {
    // Cancel gets focus when the dialog opens (the safe choice for destructive
    // actions); whatever had focus before gets it back when it closes.
    effect(() => {
      const cancel = this.cancel();
      if (cancel) {
        this.returnFocus ??= document.activeElement as HTMLElement | null;
        cancel.nativeElement.focus();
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
    const buttons = Array.from(this.panel()!.nativeElement.querySelectorAll('button'));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
