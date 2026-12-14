import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { ConfirmService } from '../core/confirm.service';

@Component({
  imports: [ConfirmDialogComponent],
  template: `<button type="button" id="opener">Delete</button><app-confirm-dialog />`,
})
class Host {}

describe('ConfirmDialogComponent', () => {
  let confirm: ConfirmService;

  async function render() {
    TestBed.configureTestingModule({ imports: [Host] });
    confirm = TestBed.inject(ConfirmService);
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  async function ask(fixture: Awaited<ReturnType<typeof render>>, ...args: Parameters<ConfirmService['ask']>) {
    const opener = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    const answer = confirm.ask(...args);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { answer, opener };
  }

  const dialog = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="alertdialog"]');
  const button = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(
      (b) => b.textContent?.trim() === label,
    )!;
  const key = (target: HTMLElement, k: string, shiftKey = false) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

  afterEach(() => document.body.innerHTML = '');

  it('shows nothing until something is asked', async () => {
    const fixture = await render();
    expect(dialog(fixture.nativeElement)).toBeNull();
  });

  it('shows the question as an accessible modal dialog with Cancel focused', async () => {
    const fixture = await render();
    await ask(fixture, 'Close support access now?', { confirmLabel: 'Close access', danger: true });
    const el = fixture.nativeElement as HTMLElement;
    const d = dialog(el)!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    const title = el.querySelector(`#${d.getAttribute('aria-labelledby')}`);
    const message = el.querySelector(`#${d.getAttribute('aria-describedby')}`);
    expect(title?.textContent?.trim()).toBe('Please confirm');
    expect(message?.textContent?.trim()).toBe('Close support access now?');
    expect(document.activeElement).toBe(button(el, 'Cancel'));
    expect(button(el, 'Close access').classList).toContain('danger');
    expect(button(el, 'Close access').classList).toContain('filled');
  });

  it('uses a primary button for questions that are not destructive', async () => {
    const fixture = await render();
    await ask(fixture, 'Make v3 live?', { confirmLabel: 'Make live' });
    const confirmButton = button(fixture.nativeElement, 'Make live');
    expect(confirmButton.classList).toContain('primary');
    expect(confirmButton.classList).not.toContain('danger');
  });

  it('confirms, closes and gives focus back', async () => {
    const fixture = await render();
    const { answer, opener } = await ask(fixture, 'Delete?', { confirmLabel: 'Delete', danger: true });
    button(fixture.nativeElement, 'Delete').click();
    fixture.detectChanges();
    expect(await answer).toBe(true);
    expect(dialog(fixture.nativeElement)).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('cancels with the Cancel button, Escape or a click outside', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;

    let { answer } = await ask(fixture, 'One?');
    button(el, 'Cancel').click();
    expect(await answer).toBe(false);

    ({ answer } = await ask(fixture, 'Two?'));
    key(dialog(el)!, 'Escape');
    expect(await answer).toBe(false);

    ({ answer } = await ask(fixture, 'Three?'));
    el.querySelector<HTMLElement>('.modal-backdrop')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(await answer).toBe(false);
  });

  it('ignores clicks inside the dialog that are not on a button', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    await ask(fixture, 'Stay?');
    dialog(el)!.click();
    fixture.detectChanges();
    expect(dialog(el)).not.toBeNull();
    expect(confirm.pending()?.message).toBe('Stay?');
  });

  describe('type to confirm', () => {
    const field = (el: HTMLElement) => el.querySelector<HTMLInputElement>('[role="alertdialog"] input')!;
    const type = (fixture: Awaited<ReturnType<typeof render>>, value: string) => {
      const input = field(fixture.nativeElement);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };

    it('asks for the exact name before the action is enabled, with the field focused', async () => {
      const fixture = await render();
      const el = fixture.nativeElement as HTMLElement;
      const { answer } = await ask(fixture, 'Delete the environment “Test”?', {
        confirmLabel: 'Delete environment',
        danger: true,
        confirmText: 'Test',
      });
      const input = field(el);
      expect(document.activeElement).toBe(input);
      expect(el.querySelector(`label[for="${input.id}"]`)?.textContent?.trim()).toBe('Type “Test” to confirm');
      const go = button(el, 'Delete environment');
      expect(go.disabled).toBe(true);
      type(fixture, 'test');
      expect(go.disabled).toBe(true);
      type(fixture, 'Test');
      expect(go.disabled).toBe(false);
      go.click();
      expect(await answer).toBe(true);
    });

    it('starts empty for every new question', async () => {
      const fixture = await render();
      await ask(fixture, 'One?', { confirmText: 'A' });
      type(fixture, 'A');
      confirm.answer(false);
      fixture.detectChanges();
      await ask(fixture, 'Two?', { confirmText: 'B', confirmLabel: 'Go' });
      expect(field(fixture.nativeElement).value).toBe('');
      expect(button(fixture.nativeElement, 'Go').disabled).toBe(true);
    });

    it('keeps the field inside the Tab loop', async () => {
      const fixture = await render();
      const el = fixture.nativeElement as HTMLElement;
      await ask(fixture, 'Delete?', { confirmText: 'X', confirmLabel: 'Delete' });
      type(fixture, 'X');
      const input = field(el);
      const go = button(el, 'Delete');
      go.focus();
      key(go, 'Tab');
      expect(document.activeElement).toBe(input);
      key(input, 'Tab', true);
      expect(document.activeElement).toBe(go);
    });
  });

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    await ask(fixture, 'Trap?', { confirmLabel: 'Go' });
    const cancel = button(el, 'Cancel');
    const go = button(el, 'Go');

    go.focus();
    key(go, 'Tab');
    expect(document.activeElement).toBe(cancel);

    key(cancel, 'Tab', true);
    expect(document.activeElement).toBe(go);

    cancel.focus();
    key(cancel, 'Tab');
    expect(document.activeElement).toBe(cancel);
    key(cancel, 'Enter');
    expect(dialog(el)).not.toBeNull();
  });
});
