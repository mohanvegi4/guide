import { TestBed } from '@angular/core/testing';
import { ConfirmService } from './confirm.service';

describe('ConfirmService', () => {
  let confirm: ConfirmService;

  beforeEach(() => {
    confirm = TestBed.inject(ConfirmService);
  });

  it('asks a question and resolves with the answer', async () => {
    const yes = confirm.ask('Delete it?', { confirmLabel: 'Delete', danger: true });
    expect(confirm.pending()).toEqual({ message: 'Delete it?', confirmLabel: 'Delete', danger: true });
    confirm.answer(true);
    expect(await yes).toBe(true);
    expect(confirm.pending()).toBeNull();

    const no = confirm.ask('Leave?');
    expect(confirm.pending()).toEqual({ message: 'Leave?', confirmLabel: 'Confirm', danger: false });
    confirm.answer(false);
    expect(await no).toBe(false);
  });

  it('can require the user to type a name to confirm', () => {
    void confirm.ask('Delete Test?', { confirmLabel: 'Delete', danger: true, confirmText: 'Test' });
    expect(confirm.pending()).toEqual({ message: 'Delete Test?', confirmLabel: 'Delete', danger: true, confirmText: 'Test' });
    confirm.answer(false);
  });

  it('answers no to a question that a newer one replaces', async () => {
    const first = confirm.ask('First?');
    const second = confirm.ask('Second?');
    expect(await first).toBe(false);
    expect(confirm.pending()?.message).toBe('Second?');
    confirm.answer(true);
    expect(await second).toBe(true);
  });

  it('ignores an answer when nothing was asked', () => {
    expect(() => confirm.answer(true)).not.toThrow();
    expect(confirm.pending()).toBeNull();
  });
});
