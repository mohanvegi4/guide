import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { AppsComponent } from './apps.component';
import { AuthService } from '../core/auth.service';
import { App, Me, MyOrg, OrgRole } from '../core/models';

function app(overrides: Partial<App> = {}): App {
  return {
    id: 'a1',
    org_id: 'o1',
    name: 'WISE Staff console',
    public_key: 'ge_pk_00000000000000000000000000000000',
    allowed_origins: ['https://staff.example.test'],
    identity_mode: 'optional',
    has_signing_secret: false,
    enabled: true,
    help_enabled: false,
    help_button_label: 'Help',
    help_button_color: '#4f46e5',
    help_position: 'bottom-right',
    route_mode: 'history',
    match_site_theme: false,
    created_at: '2026-12-01T00:00:00Z',
    role: 'app_admin',
    ...overrides,
  } as App;
}

function org(overrides: Partial<MyOrg> = {}): MyOrg {
  return {
    id: 'o1',
    name: 'OCLC',
    role: 'owner',
    suspendedAt: null,
    apps: [{ id: 'a1', name: 'WISE Staff console', role: 'app_admin' }],
    ...overrides,
  };
}

function me(overrides: Partial<Me['user']> = {}, orgs: MyOrg[] = [org()]): Me {
  return {
    user: { id: 'u1', email: 'mohan@example.test', name: 'Mohan Vegi', platformAdmin: false, ...overrides },
    orgs,
  };
}

function environments(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    name: `Stage ${i}`,
    position: i,
    websites: [],
    analyticsEnabled: true,
  }));
}

describe('AppsComponent (welcome page)', () => {
  let http: HttpTestingController;

  async function render(options: { me?: Me; apps?: App[]; orgId?: string; environments?: Record<string, number> } = {}) {
    TestBed.configureTestingModule({
      imports: [AppsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    const auth = TestBed.inject(AuthService);
    auth.token.set('t');
    auth.me.set(options.me ?? me());
    const orgId = options.orgId ?? 'o1';
    const apps = options.apps ?? [app()];
    const fixture = TestBed.createComponent(AppsComponent);
    fixture.componentRef.setInput('orgId', orgId);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne(`/api/v1/orgs/${orgId}/apps`).flush(apps);
    for (const a of apps) {
      http.expectOne(`/api/v1/apps/${a.id}/environments`).flush(environments(options.environments?.[a.id] ?? 1));
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const texts = (scope: Element, selector: string) => Array.from(scope.querySelectorAll(selector)).map((e) => text(e));
  const cards = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('article.app-card'));
  const link = (scope: Element, label: string) =>
    Array.from(scope.querySelectorAll<HTMLAnchorElement>('a')).find((a) => text(a).startsWith(label));

  afterEach(() => http.verify());

  describe('welcome header', () => {
    it('greets the user by first name', async () => {
      const el = (await render()).nativeElement as HTMLElement;
      expect(text(el.querySelector('h1'))).toBe('Welcome back, Mohan');
    });

    it('falls back to the email, then to a plain greeting', async () => {
      let el = (await render({ me: me({ name: null }) })).nativeElement as HTMLElement;
      expect(text(el.querySelector('h1'))).toBe('Welcome back, mohan@example.test');
      TestBed.resetTestingModule();
      el = (await render({ me: me({ name: '  ', email: null }) })).nativeElement as HTMLElement;
      expect(text(el.querySelector('h1'))).toBe('Welcome back');
    });

    it('counts the organizations and applications the user can reach', async () => {
      const orgs = [
        org({ apps: [{ id: 'a1', name: 'A', role: 'app_admin' }, { id: 'a2', name: 'B', role: 'viewer' }] }),
        org({ id: 'o2', name: 'Other', role: 'viewer', apps: [] }),
      ];
      let el = (await render({ me: me({}, orgs) })).nativeElement as HTMLElement;
      expect(texts(el, '.welcome-stats .stat b')).toEqual(['2', '2']);
      expect(texts(el, '.welcome-stats .stat span')).toEqual(['Organizations', 'Applications']);
      TestBed.resetTestingModule();
      el = (await render()).nativeElement as HTMLElement;
      expect(texts(el, '.welcome-stats .stat b')).toEqual(['1', '1']);
      expect(texts(el, '.welcome-stats .stat span')).toEqual(['Organization', 'Application']);
    });
  });

  describe('organizations panel', () => {
    const orgs = [
      org(),
      org({ id: 'o2', name: 'Paused library', role: 'editor', suspendedAt: '2026-12-01T00:00:00Z', apps: [] }),
    ];

    it('lists every organization with its role and app count, marking the current one', async () => {
      const el = (await render({ me: me({}, orgs) })).nativeElement as HTMLElement;
      const rows = Array.from(el.querySelectorAll<HTMLAnchorElement>('nav.org-list a.org-row'));
      expect(rows.map((r) => r.getAttribute('href'))).toEqual(['/o/o1/apps', '/o/o2/apps']);
      const row = (r: Element) => [
        text(r.querySelector('.avatar')),
        text(r.querySelector('.org-name')),
        text(r.querySelector('.org-text .muted')),
        text(r.querySelector('.count')),
      ];
      expect(row(rows[0])).toEqual(['O', 'OCLC', 'Owner', '1 applications']);
      expect(rows[0].getAttribute('aria-current')).toBe('page');
      expect(row(rows[1])).toEqual(['P', 'Paused library', 'Editor · Suspended', '0 applications']);
      expect(rows[1].getAttribute('aria-current')).toBeNull();
    });

    it('offers a new organization to owners only', async () => {
      let el = (await render({ me: me({}, orgs) })).nativeElement as HTMLElement;
      expect(link(el, '+ New organization')?.getAttribute('href')).toBe('/welcome');
      TestBed.resetTestingModule();
      el = (await render({ me: me({}, [org({ role: 'manager' })]) })).nativeElement as HTMLElement;
      expect(link(el, '+ New organization')).toBeUndefined();
    });
  });

  describe('application cards', () => {
    it('names the organization above its applications', async () => {
      const el = (await render()).nativeElement as HTMLElement;
      expect(text(el.querySelector('.section-head h2'))).toBe('OCLC applications');
    });

    it('shows the app, its environments, websites and status', async () => {
      const el = (
        await render({
          apps: [
            app({
              identity_mode: 'required',
              allowed_origins: ['https://a.example.test', 'https://b.example.test', 'https://c.example.test', 'https://d.example.test'],
            }),
          ],
          environments: { a1: 4 },
        })
      ).nativeElement as HTMLElement;
      const [card] = cards(el);
      expect(text(card.querySelector('.app-icon'))).toBe('W');
      expect(text(card.querySelector('h3'))).toBe('WISE Staff console');
      expect(text(card.querySelector('.app-environments'))).toBe('4 environments');
      expect(texts(card, '.app-sites .site')).toEqual(['https://a.example.test', 'https://b.example.test']);
      expect(texts(card, '.app-sites .more')).toEqual(['+2 more']);
      expect(texts(card, '.badge')).toEqual(['Guides on', 'Owner', 'Signed identity']);
    });

    it('says when an app is off, has no websites yet, or has one environment', async () => {
      const el = (
        await render({
          me: me({}, [org({ role: 'viewer' })]),
          apps: [app({ enabled: false, allowed_origins: [], role: 'viewer' })],
          environments: { a1: 1 },
        })
      ).nativeElement as HTMLElement;
      const [card] = cards(el);
      expect(text(card.querySelector('.app-environments'))).toBe('1 environment');
      expect(texts(card, '.app-sites li')).toEqual(['No websites yet']);
      expect(texts(card, '.badge')).toEqual(['Guides off', 'Viewer']);
    });

    it('leaves out the environment count when it cannot be loaded', async () => {
      TestBed.configureTestingModule({
        imports: [AppsComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
      });
      http = TestBed.inject(HttpTestingController);
      TestBed.inject(AuthService).me.set(me());
      const fixture = TestBed.createComponent(AppsComponent);
      fixture.componentRef.setInput('orgId', 'o1');
      fixture.detectChanges();
      await fixture.whenStable();
      http.expectOne('/api/v1/orgs/o1/apps').flush([app()]);
      http.expectOne('/api/v1/apps/a1/environments').flush('nope', { status: 500, statusText: 'Server Error' });
      await fixture.whenStable();
      fixture.detectChanges();
      const [card] = cards(fixture.nativeElement);
      expect(card.querySelector('.app-environments')).toBeNull();
      expect(text(card.querySelector('h3'))).toBe('WISE Staff console');
    });

    it('makes the whole card one link to the app\'s guides, named after the app', async () => {
      const el = (await render()).nativeElement as HTMLElement;
      const [card] = cards(el);
      const links = Array.from(card.querySelectorAll<HTMLAnchorElement>('a'));
      expect(links.map((a) => [text(a), a.getAttribute('href')])).toEqual([['WISE Staff console', '/o/o1/apps/a1/guides']]);
      expect(links[0].closest('h3')).not.toBeNull();
      expect(links[0].classList).toContain('card-link');
    });

    it('has no buttons on the card', async () => {
      const el = (await render()).nativeElement as HTMLElement;
      const [card] = cards(el);
      expect(card.querySelector('.app-actions')).toBeNull();
      expect(card.querySelectorAll('button').length).toBe(0);
    });

    it('shows the organization role, the same words as the side panel and Members page', async () => {
      // Editors are app_admin inside every app; the card must still say Editor.
      let el = (await render({ me: me({}, [org({ role: 'editor' })]), apps: [app({ role: 'app_admin' })] }))
        .nativeElement as HTMLElement;
      expect(texts(cards(el)[0], '.badge')).toEqual(['Guides on', 'Editor']);
      TestBed.resetTestingModule();
      el = (await render({ me: me({}, [org({ role: 'manager' })]) })).nativeElement as HTMLElement;
      expect(texts(cards(el)[0], '.badge')).toEqual(['Guides on', 'Manager']);
    });

    it('says so when the organization has no applications the user can see', async () => {
      const el = (await render({ me: me({}, [org({ role: 'editor', apps: [] })]), apps: [] })).nativeElement as HTMLElement;
      expect(cards(el)).toEqual([]);
      expect(text(el.querySelector('.app-grid'))).toContain("You don't have access to any applications in this organization yet.");
    });

    it('does not claim there are no applications while they are loading', async () => {
      TestBed.configureTestingModule({
        imports: [AppsComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
      });
      http = TestBed.inject(HttpTestingController);
      TestBed.inject(AuthService).me.set(me());
      const fixture = TestBed.createComponent(AppsComponent);
      fixture.componentRef.setInput('orgId', 'o1');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(text(el.querySelector('.app-grid'))).not.toContain("You don't have access");
      expect(el.querySelector('.app-grid')?.getAttribute('aria-busy')).toBe('true');
      http.expectOne('/api/v1/orgs/o1/apps').flush([]);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(text(el.querySelector('.app-grid'))).toContain("You don't have access");
      expect(el.querySelector('.app-grid')?.getAttribute('aria-busy')).toBe('false');
    });

    it('shows why the applications could not be loaded', async () => {
      TestBed.configureTestingModule({
        imports: [AppsComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
      });
      http = TestBed.inject(HttpTestingController);
      TestBed.inject(AuthService).me.set(me());
      const fixture = TestBed.createComponent(AppsComponent);
      fixture.componentRef.setInput('orgId', 'o1');
      fixture.detectChanges();
      await fixture.whenStable();
      http.expectOne('/api/v1/orgs/o1/apps').flush({ error: 'forbidden' }, { status: 403, statusText: 'Forbidden' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(text(fixture.nativeElement.querySelector('[role="alert"]'))).not.toBe('');
    });

    it('uses a plain heading for an organization missing from the list', async () => {
      const el = (await render({ orgId: 'gone', apps: [] })).nativeElement as HTMLElement;
      expect(text(el.querySelector('.section-head h2'))).toBe('Applications');
    });

    it('shows no organizations once the user is signed out', async () => {
      const fixture = await render();
      TestBed.inject(AuthService).me.set(null);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelectorAll('nav.org-list a.org-row').length).toBe(0);
      expect(text(el.querySelector('h1'))).toBe('Welcome back');
      expect(texts(el, '.welcome-stats .stat b')).toEqual(['0', '0']);
    });

    it('loads the other organization when the route changes', async () => {
      const fixture = await render({ me: me({}, [org(), org({ id: 'o2', name: 'Second', apps: [] })]) });
      fixture.componentRef.setInput('orgId', 'o2');
      fixture.detectChanges();
      await fixture.whenStable();
      http.expectOne('/api/v1/orgs/o2/apps').flush([]);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(text(fixture.nativeElement.querySelector('.section-head h2'))).toBe('Second applications');
      expect(cards(fixture.nativeElement)).toEqual([]);
    });
  });

  describe('new application card', () => {
    async function openForm(role: OrgRole = 'owner') {
      const fixture = await render({ me: me({}, [org({ role })]) });
      const el = fixture.nativeElement as HTMLElement;
      el.querySelector<HTMLButtonElement>('button.add-app')!.click();
      fixture.detectChanges();
      return fixture;
    }

    function fill(el: HTMLElement, name: string, websites: string) {
      const nameInput = el.querySelector<HTMLInputElement>('form.new-app input[formcontrolname="name"]')!;
      nameInput.value = name;
      nameInput.dispatchEvent(new Event('input'));
      const sites = el.querySelector<HTMLTextAreaElement>('form.new-app textarea[formcontrolname="websites"]')!;
      sites.value = websites;
      sites.dispatchEvent(new Event('input'));
    }

    it('is offered to managers and owners, not to editors', async () => {
      let el = (await render({ me: me({}, [org({ role: 'editor' })]) })).nativeElement as HTMLElement;
      expect(el.querySelector('button.add-app')).toBeNull();
      TestBed.resetTestingModule();
      el = (await render({ me: me({}, [org({ role: 'manager' })]) })).nativeElement as HTMLElement;
      expect(text(el.querySelector('button.add-app strong'))).toBe('New application');
    });

    it('opens the form in place and can be cancelled', async () => {
      const fixture = await openForm();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('button.add-app')).toBeNull();
      expect(el.querySelector('form.new-app')).not.toBeNull();
      Array.from(el.querySelectorAll<HTMLButtonElement>('form.new-app button')).find((b) => text(b) === 'Cancel')!.click();
      fixture.detectChanges();
      expect(el.querySelector('form.new-app')).toBeNull();
      expect(el.querySelector('button.add-app')).not.toBeNull();
    });

    it('rejects websites that are not URLs', async () => {
      const fixture = await openForm();
      const el = fixture.nativeElement as HTMLElement;
      fill(el, 'Admin console', 'not a url');
      fixture.detectChanges();
      el.querySelector<HTMLFormElement>('form.new-app')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      expect(text(el.querySelector('form.new-app [role="alert"]'))).toContain('"not a url" isn\'t a website URL');
    });

    it('creates the app and goes to its install settings', async () => {
      const fixture = await openForm();
      const el = fixture.nativeElement as HTMLElement;
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      fill(el, ' Admin console ', 'https://admin.example.test/path');
      fixture.detectChanges();
      el.querySelector<HTMLFormElement>('form.new-app')!.dispatchEvent(new Event('submit'));
      const req = http.expectOne('/api/v1/orgs/o1/apps');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ name: 'Admin console', websites: ['https://admin.example.test'] });
      req.flush(app({ id: 'a9', name: 'Admin console' }));
      await fixture.whenStable();
      http.expectOne('/api/v1/me').flush(me());
      await vi.waitFor(() =>
        expect(navigate).toHaveBeenCalledWith(['/o', 'o1', 'apps', 'a9', 'settings'], { queryParams: { new: 1 } }),
      );
    });

    it('shows the error when creating fails and lets the user try again', async () => {
      const fixture = await openForm();
      const el = fixture.nativeElement as HTMLElement;
      fill(el, 'Admin console', '');
      fixture.detectChanges();
      el.querySelector<HTMLFormElement>('form.new-app')!.dispatchEvent(new Event('submit'));
      http.expectOne('/api/v1/orgs/o1/apps').flush({ error: 'app_limit' }, { status: 409, statusText: 'Conflict' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(text(el.querySelector('form.new-app [role="alert"]'))).not.toBe('');
      expect(el.querySelector<HTMLButtonElement>('form.new-app button.primary')!.disabled).toBe(false);
    });
  });
});
