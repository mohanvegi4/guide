import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { GuideListComponent } from './guide-list.component';
import { AuthService } from '../core/auth.service';
import { AppAnalytics, AppRole, Environment, GuideSummary } from '../core/models';

@Component({ template: 'editor' })
class EditorStub {}

const test: Environment = { id: 'env-test', name: 'Test', position: 1, websites: [], analyticsEnabled: true };
const production: Environment = { id: 'env-prod', name: 'Production', position: 2, websites: [], analyticsEnabled: true };

function guide(id: string, over: Partial<GuideSummary> = {}): GuideSummary {
  return {
    id,
    name: `Guide ${id}`,
    status: 'published',
    enabled: true,
    current_version_id: null,
    current_version_number: null,
    activation: null,
    updated_at: '2026-10-07T12:00:00Z',
    page_id: null,
    page_name: null,
    releases: [],
    ...over,
  };
}

/** Live in production, live in Test only, and released nowhere (and off). */
const welcome = guide('g1', {
  name: 'Welcome',
  current_version_id: 'v1',
  current_version_number: 1,
  activation: 'auto',
  page_id: 'p1',
  page_name: 'Team settings',
  releases: [
    { environmentId: 'env-test', versionNumber: 2 },
    { environmentId: 'env-prod', versionNumber: 1 },
  ],
});
const holds = guide('g2', { name: 'Clear the holds shelf', releases: [{ environmentId: 'env-test', versionNumber: 4 }] });
const draft = guide('g3', { name: 'Draft tour', status: 'draft', enabled: false });

const noEvents: AppAnalytics = { guides: [], visitors: 0, accounts: 0, windowDays: 30, environmentId: 'env-prod' };

describe('GuideListComponent', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  async function open(
    options: {
      url?: string;
      role?: AppRole;
      guides?: GuideSummary[];
      environments?: Environment[] | 'fail';
      analytics?: AppAnalytics | 'fail';
    } = {},
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(
          [
            { path: 'o/:orgId/apps/:appId/guides', component: GuideListComponent },
            { path: 'o/:orgId/apps/:appId/guides/:id', component: EditorStub },
          ],
          withComponentInputBinding(),
        ),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).me.set({
      user: { id: 'u', email: null, name: null, platformAdmin: false },
      orgs: [
        {
          id: 'o1',
          name: 'OCLC',
          role: 'editor',
          suspendedAt: null,
          apps: [{ id: 'a1', name: 'Web', role: options.role ?? 'app_admin' }],
        },
      ],
    });
    harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl(options.url ?? '/o/o1/apps/a1/guides');
    await settle();
    const envs = options.environments ?? [test, production];
    const envReq = http.expectOne('/api/v1/apps/a1/environments');
    if (envs === 'fail') envReq.flush('x', { status: 500, statusText: 'Server Error' });
    else envReq.flush(envs);
    http.expectOne('/api/v1/apps/a1/guides').flush(options.guides ?? [welcome, holds, draft]);
    const analytics = http.expectOne('/api/v1/apps/a1/analytics');
    if (options.analytics === 'fail') analytics.flush('x', { status: 500, statusText: 'Server Error' });
    else analytics.flush(options.analytics ?? noEvents);
    await navigation;
    await settle();
    // The analytics strip's environment picker loads its own list.
    http.match('/api/v1/apps/a1/environments').forEach((r) => r.flush(envs === 'fail' ? [] : envs));
    await settle();
    return el();
  }

  async function settle() {
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (e: Element | null | undefined) => e?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const texts = (selector: string) => Array.from(el().querySelectorAll(selector)).map((e) => text(e));
  const button = (label: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b) === label)!;
  const rows = () => Array.from(el().querySelectorAll<HTMLElement>('li.guide-row'));
  const names = () => texts('li.guide-row a.guide-name');
  const query = () => TestBed.inject(Router).url.split('?')[1] ?? '';

  afterEach(() => http.verify());

  describe('header', () => {
    it('says how many guides the app has', async () => {
      await open();
      expect(text(el().querySelector('h1'))).toBe('Guides');
      expect(text(el().querySelector('.guides-count'))).toBe('3 guides in Web');
      TestBed.resetTestingModule();
      await open({ guides: [welcome] });
      expect(text(el().querySelector('.guides-count'))).toBe('1 guide in Web');
    });

    it('opens the new guide form in place and closes it with Cancel', async () => {
      await open();
      expect(el().querySelector('form.new-guide')).toBeNull();
      button('+ New guide').click();
      await settle();
      expect(el().querySelector('form.new-guide')).not.toBeNull();
      button('Cancel').click();
      await settle();
      expect(el().querySelector('form.new-guide')).toBeNull();
    });

    it('creates a guide and opens it in the editor', async () => {
      await open();
      button('+ New guide').click();
      await settle();
      const name = el().querySelector<HTMLInputElement>('form.new-guide input')!;
      name.value = ' Tour ';
      name.dispatchEvent(new Event('input'));
      await settle();
      el().querySelector('form.new-guide')!.dispatchEvent(new Event('submit'));
      const req = http.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/apps/a1/guides');
      expect(req.request.body).toEqual({ name: 'Tour' });
      req.flush(guide('g9', { name: 'Tour' }));
      await settle();
      expect(TestBed.inject(Router).url).toBe('/o/o1/apps/a1/guides/g9');
    });

    it('shows why a guide could not be created', async () => {
      await open();
      button('+ New guide').click();
      await settle();
      const name = el().querySelector<HTMLInputElement>('form.new-guide input')!;
      name.value = 'Tour';
      name.dispatchEvent(new Event('input'));
      await settle();
      el().querySelector('form.new-guide')!.dispatchEvent(new Event('submit'));
      http
        .expectOne((r) => r.method === 'POST')
        .flush({ error: 'conflict' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text(el().querySelector('[role="alert"]'))).not.toBe('');
      expect(el().querySelector<HTMLButtonElement>('form.new-guide button.primary')!.disabled).toBe(false);
    });

    it('is read-only for viewers: no new guide, switches disabled', async () => {
      await open({ role: 'viewer' });
      expect(Array.from(el().querySelectorAll('button')).some((b) => text(b) === '+ New guide')).toBe(false);
      expect(el().querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    });
  });

  describe('analytics strip', () => {
    it('sums the last days in the chosen environment and lists the guides that were shown', async () => {
      await open({
        analytics: {
          guides: [
            { guideId: 'g1', name: 'Welcome', shown: 8, completed: 3, dismissed: 2, completionRate: 0.375 },
            { guideId: 'g2', name: 'Never shown', shown: 0, completed: 0, dismissed: 0, completionRate: 0 },
          ],
          visitors: 5,
          accounts: 2,
          windowDays: 30,
          environmentId: 'env-prod',
        },
      });
      const strip = el().querySelector('section.analytics-strip')!;
      expect(Array.from(strip.querySelectorAll('.stat b')).map((b) => text(b))).toEqual(['5', '8', '3', '38%']);
      expect(Array.from(strip.querySelectorAll('.stat span')).map((s) => text(s))).toEqual([
        'Visitors',
        'Guides shown',
        'Completed',
        'Completion rate',
      ]);
      expect(text(strip.querySelector('.window'))).toBe('Last 30 days');
      const tableRows = Array.from(strip.querySelectorAll('tbody tr')).map((r) =>
        Array.from(r.querySelectorAll('th, td'))
          .map((c) => text(c))
          .join(' ')
          .trim(),
      );
      expect(tableRows).toEqual(['Welcome 8 3 38%']);
    });

    it('shows zeros and no table before anything was shown, and hides itself if the rollup fails', async () => {
      await open();
      const strip = el().querySelector('section.analytics-strip')!;
      expect(Array.from(strip.querySelectorAll('.stat b')).map((b) => text(b))).toEqual(['0', '0', '0', '–']);
      expect(strip.querySelector('table')).toBeNull();
      TestBed.resetTestingModule();
      await open({ analytics: 'fail' });
      expect(el().querySelector('section.analytics-strip')).toBeNull();
      expect(names()).toContain('Welcome');
    });

    it('switches environment; production is the default', async () => {
      await open();
      const select = el().querySelector<HTMLSelectElement>('select[aria-label="Environment"]')!;
      expect(select.value).toBe('');
      select.value = 'env-test';
      select.dispatchEvent(new Event('change'));
      await settle();
      http.expectOne('/api/v1/apps/a1/analytics?environment=env-test').flush(noEvents);
    });
  });

  describe('filters and search', () => {
    it('counts each filter and marks the current one', async () => {
      await open();
      const chips = Array.from(el().querySelectorAll<HTMLButtonElement>('.filters button'));
      expect(chips.map((c) => text(c))).toEqual(['All 3', 'On 2', 'Off 1', 'In production 1', 'Not released 1']);
      expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    });

    it('filters by a chip, keeps it in the URL and starts at page 1', async () => {
      await open({ url: '/o/o1/apps/a1/guides?page=2' });
      button('Off 1').click();
      await settle();
      expect(query()).toBe('filter=off');
      expect(names()).toEqual(['Draft tour']);
      button('In production 1').click();
      await settle();
      expect(names()).toEqual(['Welcome']);
      button('Not released 1').click();
      await settle();
      expect(names()).toEqual(['Draft tour']);
      button('On 2').click();
      await settle();
      expect(names()).toEqual(['Welcome', 'Clear the holds shelf']);
      button('All 3').click();
      await settle();
      expect(query()).toBe('');
    });

    it('searches names regardless of case, counting only the matches', async () => {
      await open();
      const search = el().querySelector<HTMLInputElement>('input[type="search"][aria-label="Search guides"]')!;
      search.value = 'HOLDS';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(query()).toBe('q=HOLDS');
      expect(names()).toEqual(['Clear the holds shelf']);
      expect(texts('.filters button')).toEqual(['All 1', 'On 1', 'Off 0', 'In production 0', 'Not released 0']);
    });

    it('drops an emptied search from the URL', async () => {
      await open({ url: '/o/o1/apps/a1/guides?q=holds' });
      const search = el().querySelector<HTMLInputElement>('input[type="search"]')!;
      search.value = '';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(query()).toBe('');
      expect(names()).toHaveLength(3);
    });

    it('says when a filter alone matches nothing', async () => {
      await open({ guides: [holds], url: '/o/o1/apps/a1/guides?filter=production' });
      expect(text(el().querySelector('.empty p'))).toBe('No guides with this filter.');
    });

    it('says when nothing matches and clears search and filter', async () => {
      await open({ url: '/o/o1/apps/a1/guides?q=nothing&filter=on' });
      expect(el().querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('nothing');
      expect(text(el().querySelector('.empty'))).toContain('No guides match');
      button('Clear search and filters').click();
      await settle();
      expect(query()).toBe('');
      expect(names()).toHaveLength(3);
    });
  });

  describe('list', () => {
    it('shows each guide with where it is released, its switch and when it changed', async () => {
      await open();
      const [w, h, d] = rows();
      expect(w.querySelector('a.guide-name')!.getAttribute('href')).toBe('/o/o1/apps/a1/guides/g1');
      expect(texts('li.guide-row .guide-status')).toEqual([
        'Live in production · v1 · Team settings',
        'Not in production yet',
        'Not released',
      ]);
      const stages = (row: HTMLElement) =>
        Array.from(row.querySelectorAll('.stage')).map((s) => `${text(s)}${s.classList.contains('live') ? ' (live)' : ''}`);
      expect(stages(w)).toEqual(['Test v2 (live)', 'Production v1 (live)']);
      expect(stages(h)).toEqual(['Test v4 (live)', 'Production']);
      expect(stages(d)).toEqual(['Test', 'Production']);
      expect(text(w.querySelector('.guide-updated'))).toBe('Oct 7, 2026');
      expect(w.querySelector<HTMLInputElement>('input[role="switch"]')!.getAttribute('aria-label')).toBe('Enable Welcome');
    });

    it('says when a live guide has no saved page, and falls back to the live version without environments', async () => {
      await open({ guides: [{ ...welcome, page_name: null }, draft], environments: 'fail' });
      expect(texts('li.guide-row .guide-status')).toEqual(['Live in production · v1 · Custom route', 'Not released']);
      expect(texts('li.guide-row .stages')).toEqual(['v1', '—']);
    });

    it('never offers Delete (the editor does)', async () => {
      await open();
      expect(Array.from(el().querySelectorAll('button, a')).some((b) => /delete/i.test(text(b)))).toBe(false);
    });

    it('toggles enabled optimistically and reverts when the backend rejects it', async () => {
      await open();
      const toggle = rows()[2].querySelector<HTMLInputElement>('input[role="switch"]')!;
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      await settle();
      expect(text(rows()[2].querySelector('.switch-label'))).toBe('On');
      const req = http.expectOne('/api/v1/apps/a1/guides/g3/flag');
      expect(req.request.body).toEqual({ enabled: true });
      req.flush({ error: 'not_found' }, { status: 404, statusText: 'Not Found' });
      await settle();
      expect(rows()[2].querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(false);
      expect(text(rows()[2].querySelector('.switch-label'))).toBe('Off');
    });

    it('keeps a confirmed toggle', async () => {
      await open();
      const toggle = rows()[0].querySelector<HTMLInputElement>('input[role="switch"]')!;
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
      http.expectOne('/api/v1/apps/a1/guides/g1/flag').flush({ enabled: false });
      await settle();
      expect(rows()[0].querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(false);
      expect(rows()[0].querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(false);
    });

    it('invites editors to create the first guide', async () => {
      await open({ guides: [] });
      expect(text(el().querySelector('.empty'))).toBe('No guides yet. Create the first one with + New guide.');
      TestBed.resetTestingModule();
      await open({ guides: [], role: 'viewer' });
      expect(text(el().querySelector('.empty'))).toBe('No guides yet.');
    });
  });

  describe('pagination', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => guide(`m${i + 1}`, { name: `Guide ${i + 1}` }));
    const pager = () => el().querySelector('nav[aria-label="Pages"]')!;
    const pageButtons = () => Array.from(pager().querySelectorAll('button, span.gap')).map((b) => text(b));

    it('shows 10 per page and moves between pages', async () => {
      await open({ guides: many(22) });
      expect(rows()).toHaveLength(10);
      expect(text(el().querySelector('.pager-summary'))).toBe('Showing 1–10 of 22');
      expect(pageButtons()).toEqual(['‹ Previous', '1', '2', '3', 'Next ›']);
      expect(button('‹ Previous').disabled).toBe(true);
      expect(button('1').getAttribute('aria-current')).toBe('page');

      button('Next ›').click();
      await settle();
      expect(query()).toBe('page=2');
      expect(names()[0]).toBe('Guide 11');

      button('3').click();
      await settle();
      expect(names()).toEqual(['Guide 21', 'Guide 22']);
      expect(text(el().querySelector('.pager-summary'))).toBe('Showing 21–22 of 22');
      expect(button('Next ›').disabled).toBe(true);

      button('‹ Previous').click();
      await settle();
      expect(query()).toBe('page=2');
    });

    it('changes the page size and starts again at page 1', async () => {
      await open({ guides: many(22), url: '/o/o1/apps/a1/guides?page=3' });
      const size = el().querySelector<HTMLSelectElement>('select[aria-label="Rows per page"]')!;
      expect(Array.from(size.options).map((o) => o.value)).toEqual(['10', '25', '50']);
      size.value = '25';
      size.dispatchEvent(new Event('change'));
      await settle();
      expect(query()).toBe('size=25');
      expect(rows()).toHaveLength(22);
      expect(el().querySelector('nav[aria-label="Pages"]')).toBeNull();
    });

    it('restores search, filter, page and size from the URL, keeping the page in range', async () => {
      await open({ guides: many(30), url: '/o/o1/apps/a1/guides?q=guide&filter=on&page=9&size=25' });
      expect(el().querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('guide');
      expect(button('On 30').getAttribute('aria-pressed')).toBe('true');
      expect(el().querySelector<HTMLSelectElement>('select[aria-label="Rows per page"]')!.value).toBe('25');
      expect(text(el().querySelector('.pager-summary'))).toBe('Showing 26–30 of 30');
    });

    it('ignores a page size or filter it does not know', async () => {
      await open({ guides: many(12), url: '/o/o1/apps/a1/guides?size=7&filter=weird&page=x' });
      expect(rows()).toHaveLength(10);
      expect(button('All 12').getAttribute('aria-pressed')).toBe('true');
    });

    it('shortens a long run of pages around the current one', async () => {
      await open({ guides: many(120), url: '/o/o1/apps/a1/guides?page=6' });
      expect(pageButtons()).toEqual(['‹ Previous', '1', '…', '5', '6', '7', '…', '12', 'Next ›']);
      button('12').click();
      await settle();
      expect(pageButtons()).toEqual(['‹ Previous', '1', '…', '11', '12', 'Next ›']);
      button('1').click();
      await settle();
      expect(query()).toBe('');
      expect(pageButtons()).toEqual(['‹ Previous', '1', '2', '…', '12', 'Next ›']);
    });

    it('drops the default page size from the URL', async () => {
      await open({ guides: many(30), url: '/o/o1/apps/a1/guides?size=25' });
      const size = el().querySelector<HTMLSelectElement>('select[aria-label="Rows per page"]')!;
      size.value = '10';
      size.dispatchEvent(new Event('change'));
      await settle();
      expect(query()).toBe('');
      expect(rows()).toHaveLength(10);
    });

    it('has no pager when everything fits on one page', async () => {
      await open();
      expect(el().querySelector('nav[aria-label="Pages"]')).toBeNull();
      expect(text(el().querySelector('.pager-summary'))).toBe('Showing 1–3 of 3');
    });
  });

  it('says why the guides could not be loaded', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'o/:orgId/apps/:appId/guides', component: GuideListComponent }], withComponentInputBinding()),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/o/o1/apps/a1/guides');
    await settle();
    expect(text(el().querySelector('.loading'))).toBe('Loading…');
    http.expectOne('/api/v1/apps/a1/environments').flush([production]);
    http.expectOne('/api/v1/apps/a1/guides').flush({ error: 'forbidden' }, { status: 403, statusText: 'Forbidden' });
    http.expectOne('/api/v1/apps/a1/analytics').flush(noEvents);
    await navigation;
    await settle();
    http.match('/api/v1/apps/a1/environments').forEach((r) => r.flush([production]));
    expect(text(el().querySelector('[role="alert"]'))).not.toBe('');
    expect(rows()).toHaveLength(0);
  });
});
