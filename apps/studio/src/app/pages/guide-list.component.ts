import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { ApiService, describeError } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AppAnalytics, Environment, GuideSummary, appRoleAtLeast } from '../core/models';
import { EnvironmentSelectComponent } from '../components/environment-select.component';

interface OverviewRow {
  guideId: string;
  name: string;
  shown: number;
  completed: number;
  /** Completion rate as a whole percentage. */
  completionPct: number;
  /** Shown, relative to the most-shown guide (for the bar). */
  shownPct: number;
}

type Filter = 'all' | 'on' | 'off' | 'production' | 'unreleased';

const FILTERS: ReadonlyArray<{ key: Filter; label: string; test: (g: GuideSummary) => boolean }> = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'on', label: 'On', test: (g) => g.enabled },
  { key: 'off', label: 'Off', test: (g) => !g.enabled },
  // current_version_id mirrors what production runs.
  { key: 'production', label: 'In production', test: (g) => !!g.current_version_id },
  { key: 'unreleased', label: 'Not released', test: (g) => !g.current_version_id && !g.releases?.length },
];
const PAGE_SIZES = [10, 25, 50] as const;

/** Page numbers to offer: all of them when few, else the ends and the neighbours of the current one. */
function pageLinks(current: number, count: number): Array<number | 'gap'> {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const around = [current - 1, current, current + 1].filter((p) => p > 1 && p < count);
  return [1, ...(around[0] > 2 ? ['gap' as const] : []), ...around, ...(around[around.length - 1] < count - 1 ? ['gap' as const] : []), count];
}

function summarize(o: AppAnalytics) {
  const shownGuides = o.guides.filter((g) => g.shown > 0);
  const max = Math.max(1, ...shownGuides.map((g) => g.shown));
  const rows: OverviewRow[] = shownGuides.map((g) => ({
    guideId: g.guideId,
    name: g.name,
    shown: g.shown,
    completed: g.completed,
    completionPct: Math.round(g.completionRate * 100),
    shownPct: (g.shown / max) * 100,
  }));
  const shown = o.guides.reduce((n, g) => n + g.shown, 0);
  const completed = o.guides.reduce((n, g) => n + g.completed, 0);
  return {
    windowDays: o.windowDays,
    visitors: o.visitors,
    shown,
    completed,
    rate: shown ? `${Math.round((completed / shown) * 100)}%` : '–',
    rows,
  };
}

@Component({
  selector: 'app-guide-list',
  imports: [RouterLink, ReactiveFormsModule, DatePipe, EnvironmentSelectComponent],
  template: `
    <div class="guides-head">
      <div>
        <h1>Guides</h1>
        <span class="guides-count muted">{{ countLabel() }}</span>
      </div>
      <div class="guides-tools">
        <input
          type="search"
          class="guide-search"
          aria-label="Search guides"
          placeholder="Search guides"
          [value]="search()"
          (input)="setSearch($any($event.target).value)"
        />
        @if (canEdit()) {
          <button type="button" class="primary" (click)="adding.set(true)">+ New guide</button>
        }
      </div>
    </div>

    @if (adding()) {
      <form class="card new-guide inline-form" [formGroup]="createForm" (ngSubmit)="create()">
        <label>
          Name
          <input formControlName="name" placeholder="e.g. Welcome tour" />
        </label>
        <button type="submit" class="primary" [disabled]="createForm.invalid || creating()">Create</button>
        <button type="button" (click)="cancelCreate()">Cancel</button>
      </form>
    }

    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    }

    @if (summary(); as o) {
      <section class="analytics-strip" aria-label="Analytics">
        <div class="stats-row">
          <div class="stat"><b>{{ o.visitors }}</b><span>Visitors</span></div>
          <div class="stat"><b>{{ o.shown }}</b><span>Guides shown</span></div>
          <div class="stat"><b>{{ o.completed }}</b><span>Completed</span></div>
          <div class="stat"><b>{{ o.rate }}</b><span>Completion rate</span></div>
          <div class="window-picker">
            <span class="window muted small">Last {{ o.windowDays }} days</span>
            <app-environment-select [appId]="appId()" [(value)]="analyticsEnvironment" />
          </div>
        </div>
        @if (o.rows.length > 0) {
          <table class="table compact">
            <thead>
              <tr>
                <th>Guide</th>
                <th class="num">Shown</th>
                <th class="num">Completed</th>
                <th class="num">Rate</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (r of o.rows; track r.guideId) {
                <tr>
                  <th scope="row" class="step-label" [title]="r.name">
                    <a [routerLink]="[r.guideId]">{{ r.name }}</a>
                  </th>
                  <td class="num">{{ r.shown }}</td>
                  <td class="num">{{ r.completed }}</td>
                  <td class="num">{{ r.completionPct }}%</td>
                  <td class="bar-cell"><div class="bar" [style.width.%]="r.shownPct"></div></td>
                </tr>
              }
            </tbody>
          </table>
        }
      </section>
    }

    <div class="filters" role="group" aria-label="Filter guides">
      @for (f of filterCounts(); track f.key) {
        <button
          type="button"
          class="chip"
          [class.active]="f.key === filterKey()"
          [attr.aria-pressed]="f.key === filterKey()"
          (click)="setFilter(f.key)"
        >
          {{ f.label }} <b class="count">{{ f.count }}</b>
        </button>
      }
    </div>

    @if (loading()) {
      <p class="muted loading">Loading…</p>
    } @else if (guides().length === 0) {
      @if (!error()) {
        <p class="muted empty">
          {{ canEdit() ? 'No guides yet. Create the first one with + New guide.' : 'No guides yet.' }}
        </p>
      }
    } @else if (matches().length === 0) {
      <div class="empty card">
        <p class="muted">{{ noMatchMessage() }}</p>
        <button type="button" (click)="clearFilters()">Clear search and filters</button>
      </div>
    } @else {
      <section class="guide-list-panel" aria-label="Guides">
        <div class="guide-row guide-row-head" aria-hidden="true">
          <span>Guide</span><span>Released in</span><span>On / off</span><span>Updated</span>
        </div>
        <ul class="guide-list">
          @for (g of pageItems(); track g.id) {
            <li class="guide-row">
              <div class="guide-main">
                <a class="guide-name" [routerLink]="[g.id]">{{ g.name }}</a>
                <span class="guide-status muted small">{{ statusLine(g) }}</span>
              </div>
              <div class="stages">
                @if (environments().length) {
                  @for (e of environments(); track e.id; let last = $last) {
                    <span class="stage" [class.live]="!!versionIn(g, e)"
                      >{{ e.name }}@if (versionIn(g, e); as v) { v{{ v }} }</span
                    >
                    @if (!last) {
                      <span class="arrow" aria-hidden="true">→</span>
                    }
                  }
                } @else {
                  {{ g.current_version_number ? 'v' + g.current_version_number : '—' }}
                }
              </div>
              <label
                class="toggle"
                [title]="
                  g.current_version_id || g.releases.length
                    ? ''
                    : 'Release a version first — an enabled guide with nothing released shows nothing'
                "
              >
                <input
                  type="checkbox"
                  role="switch"
                  [checked]="g.enabled"
                  [disabled]="pending().has(g.id) || !canPublish()"
                  (change)="toggle(g, $any($event.target).checked)"
                  [attr.aria-label]="'Enable ' + g.name"
                />
                <span class="toggle-track" aria-hidden="true"></span>
                <span class="switch-label">{{ g.enabled ? 'On' : 'Off' }}</span>
              </label>
              <span class="guide-updated muted small">{{ g.updated_at | date: 'mediumDate' }}</span>
            </li>
          }
        </ul>
        <div class="pager-bar">
          <span class="pager-summary muted small">Showing {{ range().from }}–{{ range().to }} of {{ matches().length }}</span>
          <label class="page-size muted small">
            Rows per page
            <select aria-label="Rows per page" (change)="setSize($any($event.target).value)">
              @for (s of pageSizes; track s) {
                <option [value]="s" [selected]="s === pageSize()">{{ s }}</option>
              }
            </select>
          </label>
          @if (pageCount() > 1) {
            <nav class="pager" aria-label="Pages">
              <button type="button" [disabled]="currentPage() === 1" (click)="goToPage(currentPage() - 1)">‹ Previous</button>
              @for (p of pages(); track $index) {
                @if (p === 'gap') {
                  <span class="gap" aria-hidden="true">…</span>
                } @else {
                  <button
                    type="button"
                    [class.active]="p === currentPage()"
                    [attr.aria-current]="p === currentPage() ? 'page' : null"
                    (click)="goToPage(p)"
                  >
                    {{ p }}
                  </button>
                }
              }
              <button type="button" [disabled]="currentPage() === pageCount()" (click)="goToPage(currentPage() + 1)">
                Next ›
              </button>
            </nav>
          }
        </div>
      </section>
    }
  `,
})
export class GuideListComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  readonly orgId = input.required<string>();
  readonly appId = input.required<string>();
  /** Query parameters (bound by the router), so the list's position survives a trip to the editor. */
  readonly q = input<string>();
  readonly filter = input<string>();
  readonly page = input<string>();
  readonly size = input<string>();

  protected readonly canEdit = computed(() => appRoleAtLeast(this.auth.appRole(this.appId()), 'editor'));
  protected readonly canPublish = computed(() =>
    appRoleAtLeast(this.auth.appRole(this.appId()), 'publisher'),
  );
  protected readonly pageSizes = PAGE_SIZES;

  protected readonly guides = signal<GuideSummary[]>([]);
  /** The app's release stages, in promotion order. */
  protected readonly environments = signal<Environment[]>([]);
  /** Which environment the analytics strip reads ('' = production). */
  protected readonly analyticsEnvironment = signal('');
  /** Null until loaded; the strip is hidden (not an error) if the rollup fails. */
  protected readonly overview = signal<AppAnalytics | null>(null);
  protected readonly loading = signal(true);
  protected readonly creating = signal(false);
  protected readonly adding = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pending = signal(new Set<string>());

  protected readonly createForm = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(200)]],
  });

  protected readonly countLabel = computed(() => {
    const n = this.guides().length;
    const app = this.auth.org(this.orgId())?.apps.find((a) => a.id === this.appId())?.name;
    return `${n} ${n === 1 ? 'guide' : 'guides'}${app ? ` in ${app}` : ''}`;
  });

  /** The strip's numbers, and the guides that were shown at least once (most-shown first, the backend's order). */
  protected readonly summary = computed(() => {
    const o = this.overview();
    return o && summarize(o);
  });

  protected readonly search = computed(() => this.q() ?? '');
  protected readonly filterKey = computed<Filter>(
    () => FILTERS.find((f) => f.key === this.filter())?.key ?? 'all',
  );
  protected readonly pageSize = computed(() => PAGE_SIZES.find((s) => String(s) === this.size()) ?? PAGE_SIZES[0]);

  private readonly searched = computed(() => {
    const needle = this.search().trim().toLowerCase();
    return needle ? this.guides().filter((g) => g.name.toLowerCase().includes(needle)) : this.guides();
  });
  protected readonly filterCounts = computed(() =>
    FILTERS.map((f) => ({ key: f.key, label: f.label, count: this.searched().filter(f.test).length })),
  );
  protected readonly matches = computed(() => {
    const filter = FILTERS.find((f) => f.key === this.filterKey())!;
    return this.searched().filter(filter.test);
  });
  protected readonly noMatchMessage = computed(() =>
    this.search() ? `No guides match “${this.search()}”.` : 'No guides with this filter.',
  );
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.matches().length / this.pageSize())));
  protected readonly currentPage = computed(() =>
    Math.min(Math.max(1, Math.floor(Number(this.page())) || 1), this.pageCount()),
  );
  protected readonly pageItems = computed(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.matches().slice(start, start + this.pageSize());
  });
  protected readonly range = computed(() => {
    const from = (this.currentPage() - 1) * this.pageSize() + 1;
    return { from, to: from + this.pageItems().length - 1 };
  });
  protected readonly pages = computed(() => pageLinks(this.currentPage(), this.pageCount()));

  constructor() {
    // untracked: the HTTP interceptor reads the auth token signal; without it
    // this effect would re-run (re-fetch) on every token renewal.
    effect(() => {
      const appId = this.appId();
      untracked(() => this.load(appId));
    });
    effect(() => {
      const appId = this.appId();
      const environmentId = this.analyticsEnvironment();
      untracked(() => this.loadOverview(appId, environmentId));
    });
  }

  protected versionIn(guide: GuideSummary, environment: Environment): number | null {
    return guide.releases?.find((r) => r.environmentId === environment.id)?.versionNumber ?? null;
  }

  protected statusLine(g: GuideSummary): string {
    if (g.current_version_id) {
      return `Live in production · v${g.current_version_number} · ${g.page_name ?? 'Custom route'}`;
    }
    return g.releases?.length ? 'Not in production yet' : 'Not released';
  }

  protected setSearch(value: string): void {
    this.updateQuery({ q: value || null, page: null });
  }

  protected setFilter(key: Filter): void {
    this.updateQuery({ filter: key === 'all' ? null : key, page: null });
  }

  protected setSize(value: string): void {
    this.updateQuery({ size: value === String(PAGE_SIZES[0]) ? null : value, page: null });
  }

  protected goToPage(page: number): void {
    this.updateQuery({ page: page === 1 ? null : page });
  }

  protected clearFilters(): void {
    this.updateQuery({ q: null, filter: null, page: null });
  }

  /** Replaces (not pushes) history: Back leaves the page instead of stepping through each keystroke. */
  private updateQuery(queryParams: Params): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private loadOverview(appId: string, environmentId: string): void {
    // The rollup is a nice-to-have on this page: failures just hide the strip.
    this.api.appAnalytics(appId, environmentId || undefined).subscribe({
      next: (o) => this.overview.set(o),
      error: () => this.overview.set(null),
    });
  }

  private load(appId: string): void {
    this.loading.set(true);
    this.api.listEnvironments(appId).subscribe({
      next: (list) => this.environments.set(list),
      error: () => this.environments.set([]),
    });
    this.api.listGuides(appId).subscribe({
      next: (guides) => {
        this.guides.set(guides);
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(describeError(err));
        this.loading.set(false);
      },
    });
  }

  protected cancelCreate(): void {
    this.adding.set(false);
    this.createForm.reset();
  }

  create(): void {
    const { name } = this.createForm.getRawValue();
    this.creating.set(true);
    this.api.createGuide(this.appId(), name.trim()).subscribe({
      next: (g) => void this.router.navigate(['/o', this.orgId(), 'apps', this.appId(), 'guides', g.id]),
      error: (err) => {
        this.error.set(describeError(err));
        this.creating.set(false);
      },
    });
  }

  /** Optimistic toggle; reverted if the backend rejects it. */
  toggle(guide: GuideSummary, enabled: boolean): void {
    this.setGuide(guide.id, { enabled });
    this.pending.update((s) => new Set(s).add(guide.id));
    this.api.setEnabled(this.appId(), guide.id, enabled).subscribe({
      next: () => this.clearPending(guide.id),
      error: (err) => {
        this.setGuide(guide.id, { enabled: !enabled });
        this.clearPending(guide.id);
        this.error.set(describeError(err));
      },
    });
  }

  private setGuide(id: string, patch: Partial<GuideSummary>): void {
    this.guides.update((list) => list.map((g) => (g.id === id ? { ...g, ...patch } : g)));
  }

  private clearPending(id: string): void {
    this.pending.update((s) => {
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  }
}
