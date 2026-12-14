import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { OperatorComponent } from './operator.component';
import { AuthService } from '../core/auth.service';
import { ConfirmService } from '../core/confirm.service';
import { PlatformOrg } from '../core/models';

const oclc: PlatformOrg = {
  id: 'o1',
  name: 'OCLC',
  createdAt: '2026-10-01T00:00:00Z',
  suspendedAt: null,
  supportAccessUntil: null,
  owners: [{ name: 'Org Owner', email: 'owner@oclc.test' }],
  usage: { members: 3, apps: 2, guides: 5, events30d: 1234 },
};
const globex: PlatformOrg = {
  ...oclc,
  id: 'o2',
  name: 'Globex',
  suspendedAt: '2026-10-10T00:00:00Z',
  supportAccessUntil: '2026-12-01T00:00:00Z',
  owners: [{ name: null, email: 'owner@globex.test' }],
};

describe('OperatorComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OperatorComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).me.set({
      user: { id: 'root', email: 'root@ge.test', name: 'Root', platformAdmin: true },
      orgs: [],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(OperatorComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/v1/platform/orgs').flush([oclc, globex]);
    http.expectOne('/api/v1/platform/admins').flush([
      { id: 'root', email: 'root@ge.test', name: 'Root', lastSeenAt: '2026-10-19T00:00:00Z' },
      { id: 'admin', email: 'admin@ge.test', name: null, lastSeenAt: '2026-10-19T00:00:00Z' },
    ]);
    http.expectOne('/api/v1/platform/kill-switch').flush({ enabled: true });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const rows = (el: HTMLElement) => Array.from(el.querySelectorAll('tbody tr'));
  const button = (scope: Element, label: string) =>
    Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;

  afterEach(() => http.verify());

  it('lists organizations with owners, usage, status and support access', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    const [a, g] = rows(el).map((r) => r.textContent?.replace(/\s+/g, ' ') ?? '');
    expect(a).toContain('OCLC');
    expect(a).toContain('Org Owner');
    expect(a).toContain('1234');
    expect(a).toContain('active');
    expect(a).toContain('not granted');
    expect(g).toContain('suspended');
    expect(g).toContain('granted until');
  });

  it('"Open" is only possible with support access and no suspension', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    const [a, g] = rows(el);
    expect(button(a, 'Open (read-only)').disabled).toBe(true); // not granted
    expect(button(g, 'Open (read-only)').disabled).toBe(true); // granted but suspended
  });

  it('suspends an organization after confirmation', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(true);
    button(rows(el)[0], 'Suspend').click();
    expect(ask).toHaveBeenCalledWith('Suspend OCLC? Its apps serve no guides until the suspension is lifted.', {
      confirmLabel: 'Suspend',
      danger: true,
    });
    await fixture.whenStable();
    const req = http.expectOne('/api/v1/platform/orgs/o1/suspension');
    expect(req.request.body).toEqual({ suspended: true });
    req.flush({ id: 'o1', suspendedAt: '2026-10-19T12:00:00Z' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(rows(el)[0].textContent).toContain('suspended');
    expect(button(rows(el)[0], 'Lift suspension')).toBeTruthy();
  });

  it('deletes an organization only after its exact name is typed', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('section.danger-zone')).toBeNull();
    button(rows(el)[0], 'Delete').click();
    fixture.detectChanges();
    await fixture.whenStable(); // ngModel binds the new form's input asynchronously
    fixture.detectChanges();
    const zone = el.querySelector('section.danger-zone')!;
    expect(zone.textContent).toContain('Delete OCLC');
    const submit = button(zone, 'Delete organization');
    const input = zone.querySelector<HTMLInputElement>('input[name="confirmName"]')!;
    expect(submit.disabled).toBe(true);
    input.value = 'OCLC';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(submit.disabled).toBe(false);
    zone.querySelector('form')!.dispatchEvent(new Event('submit'));
    const req = http.expectOne('/api/v1/platform/orgs/o1');
    expect(req.request.method).toBe('DELETE');
    expect(req.request.body).toEqual({ confirmName: 'OCLC' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(rows(el)).toHaveLength(1);
    expect(rows(el)[0].textContent).toContain('Globex');
    expect(el.querySelector('section.danger-zone')).toBeNull();
    expect(el.textContent).toContain('OCLC and all its data have been deleted.');
  });

  it('does not suspend when cancelled', async () => {
    const fixture = await render();
    vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
    button(rows(fixture.nativeElement)[0], 'Suspend').click();
    await fixture.whenStable();
    http.expectNone('/api/v1/platform/orgs/o1/suspension');
  });

  describe('kill switch', () => {
    const toggle = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[aria-label="Guides on for everyone"]')!;

    it('turns every guide off after confirmation', async () => {
      const fixture = await render();
      const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(true);
      toggle(fixture.nativeElement).click();
      expect(ask).toHaveBeenCalledWith(
        'Turn off every guide for every customer? Their visitors see nothing until it is on again.',
        { confirmLabel: 'Turn off all guides', danger: true },
      );
      await fixture.whenStable();
      const req = http.expectOne('/api/v1/platform/kill-switch');
      expect(req.request.body).toEqual({ enabled: false });
      req.flush({ enabled: false });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(toggle(fixture.nativeElement).checked).toBe(false);
    });

    it('stays on, and shows as on, when cancelled', async () => {
      const fixture = await render();
      vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
      toggle(fixture.nativeElement).click();
      await fixture.whenStable();
      fixture.detectChanges();
      http.expectNone('/api/v1/platform/kill-switch');
      expect(toggle(fixture.nativeElement).checked).toBe(true);
    });

    it('turns guides back on without asking', async () => {
      const fixture = await render();
      const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask');
      fixture.componentInstance['killSwitch'].set(false);
      fixture.detectChanges();
      toggle(fixture.nativeElement).click();
      await fixture.whenStable();
      expect(ask).not.toHaveBeenCalled();
      http.expectOne('/api/v1/platform/kill-switch').flush({ enabled: true });
    });
  });

  it('removes a platform admin only after confirmation', async () => {
    const fixture = await render();
    const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const admin = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.versions li'))[1];
    button(admin(), 'Remove').click();
    await fixture.whenStable();
    http.expectNone('/api/v1/platform/admins');
    button(admin(), 'Remove').click();
    expect(ask).toHaveBeenLastCalledWith('Remove platform admin access from admin@ge.test?', {
      confirmLabel: 'Remove admin',
      danger: true,
    });
    await fixture.whenStable();
    const req = http.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/platform/admins');
    expect(req.request.body).toEqual({ email: 'admin@ge.test', platformAdmin: false });
    req.flush({ id: 'admin', email: 'admin@ge.test', name: null, lastSeenAt: null, platformAdmin: false });
    await fixture.whenStable();
    http.expectOne('/api/v1/platform/admins').flush([]);
  });

  it('lists platform admins and cannot remove yourself', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    const items = Array.from(el.querySelectorAll('.versions li'));
    expect(items).toHaveLength(2);
    expect(button(items[0], 'Remove').disabled).toBe(true); // root = me
    expect(button(items[1], 'Remove').disabled).toBe(false);
  });
});
