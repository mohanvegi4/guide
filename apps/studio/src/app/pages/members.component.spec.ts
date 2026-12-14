import { TestBed } from '@angular/core/testing';
import { HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { MembersComponent } from './members.component';
import { AuthService } from '../core/auth.service';
import { ConfirmService } from '../core/confirm.service';
import { OrgRole } from '../core/models';

/** The Members page's danger zone: export and delete the organization (owners only). */
describe('MembersComponent danger zone', () => {
  let http: HttpTestingController;

  async function render(role: OrgRole) {
    TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    const auth = TestBed.inject(AuthService);
    auth.token.set('t');
    auth.me.set({
      user: { id: 'u1', email: 'owner@oclc.test', name: 'Owner', platformAdmin: false },
      orgs: [
        {
          id: 'o1',
          name: 'OCLC',
          role,
          suspendedAt: null,
          apps: [{ id: 'a1', name: 'Web', role: 'app_admin' }],
        },
      ],
    });
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.componentRef.setInput('orgId', 'o1');
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/v1/orgs/o1/members').flush([]);
    http.expectOne('/api/v1/orgs/o1/invitations').flush([]);
    http
      .expectOne('/api/v1/orgs/o1/support-access')
      .flush({ active: false, until: null, grantedBy: null, maxDays: 90, log: [] });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const dangerZone = (el: HTMLElement) => el.querySelector('section.danger-zone');
  const button = (scope: Element, label: string) =>
    Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;

  afterEach(() => http.verify());

  it('is shown to owners only', async () => {
    expect(dangerZone((await render('manager')).nativeElement)).toBeNull();
    TestBed.resetTestingModule();
    expect(dangerZone((await render('owner')).nativeElement)).not.toBeNull();
  });

  it('downloads the export under the name the backend gives it', async () => {
    const fixture = await render('owner');
    const el = fixture.nativeElement as HTMLElement;
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    button(dangerZone(el)!, 'Export organization data').click();
    const req = http.expectOne('/api/v1/orgs/o1/export');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['{}'], { type: 'application/json' }), {
      headers: new HttpHeaders({
        'content-disposition': 'attachment; filename="guide-engine-oclc-2026-10-19.json"',
      }),
    });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(anchorClick).toHaveBeenCalledTimes(1);
    const anchor = anchorClick.mock.instances[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('guide-engine-oclc-2026-10-19.json');
    expect(dangerZone(el)!.textContent).toContain('Downloaded guide-engine-oclc-2026-10-19.json');
  });

  it('deletes only after the exact name is typed, then leaves the organization', async () => {
    const fixture = await render('owner');
    const el = fixture.nativeElement as HTMLElement;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const zone = dangerZone(el)!;
    const input = zone.querySelector<HTMLInputElement>('input[name="confirmName"]')!;
    const submit = button(zone, 'Delete organization');
    expect(submit.disabled).toBe(true);

    input.value = 'oclc';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(submit.disabled).toBe(true);

    input.value = 'OCLC';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(submit.disabled).toBe(false);
    zone.querySelector('form')!.dispatchEvent(new Event('submit'));
    const req = http.expectOne('/api/v1/orgs/o1');
    expect(req.request.method).toBe('DELETE');
    expect(req.request.body).toEqual({ confirmName: 'OCLC' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    // /me is re-read before leaving, so the home path no longer points at the deleted org.
    http
      .expectOne('/api/v1/me')
      .flush({ user: { id: 'u1', email: null, name: null, platformAdmin: false }, orgs: [] });
    await new Promise((resolve) => setTimeout(resolve)); // let the refresh() continuation run
    expect(navigate).toHaveBeenCalledWith('/welcome');
  });
});

describe('MembersComponent confirmations', () => {
  let http: HttpTestingController;
  let ask: ReturnType<typeof vi.spyOn>;

  async function render(answer: boolean) {
    TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(answer);
    const auth = TestBed.inject(AuthService);
    auth.token.set('t');
    auth.me.set({
      user: { id: 'u1', email: 'owner@oclc.test', name: 'Owner', platformAdmin: false },
      orgs: [{ id: 'o1', name: 'OCLC', role: 'owner', suspendedAt: null, apps: [] }],
    });
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.componentRef.setInput('orgId', 'o1');
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/v1/orgs/o1/members').flush([
      { userId: 'u1', email: 'owner@oclc.test', name: 'Owner', orgRole: 'owner' },
      { userId: 'u2', email: 'pat@oclc.test', name: 'Pat', orgRole: 'editor' },
    ]);
    http.expectOne('/api/v1/orgs/o1/invitations').flush([]);
    http.expectOne('/api/v1/orgs/o1/support-access').flush({
      active: true,
      until: '2026-12-21T00:00:00Z',
      grantedBy: { name: 'Owner', email: 'owner@oclc.test' },
      maxDays: 90,
      log: [],
    });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const button = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;

  afterEach(() => http.verify());

  it('closes support access only after the owner confirms in the dialog', async () => {
    const fixture = await render(true);
    button(fixture.nativeElement, 'Close now').click();
    expect(ask).toHaveBeenCalledWith(
      'Close support access now? Guide Engine support will no longer be able to see this organization.',
      { confirmLabel: 'Close access', danger: true },
    );
    await fixture.whenStable();
    http
      .expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/orgs/o1/support-access')
      .flush({ active: false, until: null, grantedBy: null, maxDays: 90, log: [] });
  });

  it('keeps support access open when the owner cancels', async () => {
    const fixture = await render(false);
    button(fixture.nativeElement, 'Close now').click();
    await fixture.whenStable();
    expect(ask).toHaveBeenCalled();
    http.expectNone((r) => r.method === 'DELETE');
  });

  it('removes a member after confirmation, and asks before leaving', async () => {
    const fixture = await render(true);
    button(fixture.nativeElement, 'Remove').click();
    expect(ask).toHaveBeenCalledWith('Remove Pat?', { confirmLabel: 'Remove', danger: true });
    await fixture.whenStable();
    http.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/orgs/o1/members/u2').flush(null);
    http.match(() => true).forEach((r) => r.flush([]));
  });

  it('does not remove anyone when cancelled', async () => {
    const fixture = await render(false);
    button(fixture.nativeElement, 'Leave').click();
    expect(ask).toHaveBeenCalledWith('Leave this organization?', { confirmLabel: 'Leave', danger: true });
    await fixture.whenStable();
    http.expectNone((r) => r.method === 'DELETE');
  });
});
