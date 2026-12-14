import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService } from './core/auth.service';
import { ConfirmService } from './core/confirm.service';

@Component({ template: '' })
class Blank {}

describe('App shell navigation', () => {
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: Blank }]),
      ],
    });
    router = TestBed.inject(Router);
    TestBed.inject(AuthService).me.set({
      user: { id: 'u', email: 'o@oclc.test', name: 'Owner', platformAdmin: false },
      orgs: [
        {
          id: 'o1',
          name: 'OCLC',
          role: 'editor',
          suspendedAt: null,
          apps: [
            { id: 'a1', name: 'First app', role: 'editor' },
            { id: 'a2', name: 'Second app', role: 'editor' },
          ],
        },
      ],
    });
  });

  async function at(url: string) {
    const fixture = TestBed.createComponent(App);
    await router.navigateByUrl(url);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const tab = (el: HTMLElement, text: string) =>
    Array.from(el.querySelectorAll('nav.tabs a')).find((a) => a.textContent?.trim() === text) as
      HTMLAnchorElement | undefined;

  it('keeps the app tabs on organization pages, pointing at the first app by default', async () => {
    const el = await at('/o/o1/members');
    expect(tab(el, 'Guides')?.getAttribute('href')).toBe('/o/o1/apps/a1/guides');
    expect(tab(el, 'Pages')?.getAttribute('href')).toBe('/o/o1/apps/a1/pages');
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Application"]')?.value).toBe('a1');
  });

  it('remembers the app last visited in the organization', async () => {
    const fixture = TestBed.createComponent(App);
    const el = fixture.nativeElement as HTMLElement;
    await router.navigateByUrl('/o/o1/apps/a2/pages');
    fixture.detectChanges();
    await fixture.whenStable();
    await router.navigateByUrl('/o/o1/members');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(tab(el, 'Guides')?.getAttribute('href')).toBe('/o/o1/apps/a2/guides');
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Application"]')?.value).toBe('a2');
  });

  it('has no Home tab: the Guide Studio name leads home', async () => {
    const el = await at('/o/o1/apps/a1/guides');
    expect(tab(el, 'Home')).toBeUndefined();
    expect(tab(el, 'Apps')).toBeUndefined();
  });

  describe('Guide Studio name', () => {
    const brand = (el: HTMLElement) => el.querySelector<HTMLAnchorElement>('a.brand')!;

    beforeEach(() => {
      TestBed.inject(AuthService).me.update((me) => ({
        ...me!,
        orgs: [
          { id: 'o0', name: 'Alpha', role: 'viewer', suspendedAt: null, apps: [{ id: 'z1', name: 'Z', role: 'viewer' }] },
          ...me!.orgs,
        ],
      }));
    });

    it('leads to the welcome page of the current organization', async () => {
      const el = await at('/o/o1/apps/a1/guides');
      expect(brand(el).getAttribute('href')).toBe('/o/o1/apps');
    });

    it('leads to the landing page outside an organization', async () => {
      const el = await at('/operator');
      expect(brand(el).getAttribute('href')).toBe('/o/o0/apps');
    });

    it('is marked as the current page on the welcome page only', async () => {
      expect(brand(await at('/o/o1/apps')).getAttribute('aria-current')).toBe('page');
      expect(brand(await at('/o/o1/members')).getAttribute('aria-current')).toBeNull();
    });
  });

  it('leaves starting a new organization to the home page', async () => {
    TestBed.inject(AuthService).me.update((me) => ({ ...me!, orgs: [{ ...me!.orgs[0], role: 'owner' }] }));
    const el = await at('/o/o1/apps');
    expect(Array.from(el.querySelectorAll('a')).some((a) => a.textContent?.trim() === 'New org')).toBe(false);
  });

  it('hosts the confirmation dialog for every page', async () => {
    const fixture = TestBed.createComponent(App);
    await router.navigateByUrl('/o/o1/members');
    fixture.detectChanges();
    const answer = TestBed.inject(ConfirmService).ask('Remove Pat?', { confirmLabel: 'Remove', danger: true });
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="alertdialog"]')?.textContent).toContain('Remove Pat?');
    el.querySelector<HTMLButtonElement>('[role="alertdialog"] button.danger')!.click();
    expect(await answer).toBe(true);
  });

  it('shows no app tabs for an organization without apps', async () => {
    TestBed.inject(AuthService).me.update((me) => ({
      ...me!,
      orgs: [{ ...me!.orgs[0], apps: [] }],
    }));
    const el = await at('/o/o1/members');
    expect(tab(el, 'Guides')).toBeUndefined();
    expect(tab(el, 'Members')).toBeDefined();
  });
});
