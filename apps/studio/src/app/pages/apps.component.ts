import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { catchError, firstValueFrom, of } from 'rxjs';
import { ApiService, describeError } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { App, AppRole, OrgRole, isOrgManager } from '../core/models';
import { parseWebsites } from './websites';

const ORG_ROLE_LABEL: Record<OrgRole, string> = { owner: 'Owner', manager: 'Manager', editor: 'Editor', viewer: 'Viewer' };
const APP_ROLE_LABEL: Record<AppRole, string> = { app_admin: 'Admin', publisher: 'Publisher', editor: 'Editor', viewer: 'Viewer' };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The organization's home: a welcome, the user's organizations, and this organization's applications. */
@Component({
  selector: 'app-apps',
  imports: [RouterLink, ReactiveFormsModule],
  template: `
    <section class="welcome">
      <div>
        <h1>{{ greeting() }}</h1>
        <p>Pick an application to manage its guides, pages and install settings.</p>
      </div>
      <div class="welcome-stats">
        <div class="stat">
          <b>{{ orgs().length }}</b> <span>{{ orgs().length === 1 ? 'Organization' : 'Organizations' }}</span>
        </div>
        <div class="stat">
          <b>{{ appCount() }}</b> <span>{{ appCount() === 1 ? 'Application' : 'Applications' }}</span>
        </div>
      </div>
    </section>

    <div class="home">
      <aside class="side-panel">
        <h2 class="side-title" id="org-list-title">Organizations</h2>
        <nav class="org-list" aria-labelledby="org-list-title">
          @for (o of orgs(); track o.id) {
            <a
              class="org-row"
              [routerLink]="['/o', o.id, 'apps']"
              [class.active]="o.id === orgId()"
              [attr.aria-current]="o.id === orgId() ? 'page' : null"
            >
              <span class="avatar" aria-hidden="true">{{ initial(o.name) }}</span>
              <span class="org-text">
                <span class="org-name">{{ o.name }}</span>
                <span class="muted small">{{ orgRoleLabel[o.role] }}@if (o.suspendedAt) { · Suspended }</span>
              </span>
              <span class="badge count">{{ o.apps.length }}<span class="sr-only"> applications</span></span>
            </a>
          }
        </nav>
        @if (canCreateOrg()) {
          <a class="new-org" routerLink="/welcome">+ New organization</a>
        }
      </aside>

      <section>
        <div class="section-head">
          <div>
            <h2>{{ heading() }}</h2>
            <span class="muted small">Each application has its own install snippet, guides and analytics.</span>
          </div>
        </div>

        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }

        <div class="app-grid" [attr.aria-busy]="!loaded()">
          @for (a of apps(); track a.id) {
            <article class="app-card">
              <div class="app-top">
                <span class="app-icon" aria-hidden="true">{{ initial(a.name) }}</span>
                <div>
                  <h3>{{ a.name }}</h3>
                  @if (environmentCounts()[a.id]; as n) {
                    <span class="app-environments muted small">{{ environmentsLabel(n) }}</span>
                  }
                </div>
              </div>
              <ul class="app-sites">
                @for (site of a.allowed_origins.slice(0, 2); track site; let last = $last) {
                  <li>
                    <span class="site">{{ site }}</span>
                    @if (last && a.allowed_origins.length > 2) {
                      <span class="more">+{{ a.allowed_origins.length - 2 }} more</span>
                    }
                  </li>
                } @empty {
                  <li>No websites yet</li>
                }
              </ul>
              <div class="badges">
                <span class="badge" [class.on]="a.enabled">{{ a.enabled ? 'Guides on' : 'Guides off' }}</span>
                <span class="badge">{{ appRoleLabel[a.role] }}</span>
                @if (a.identity_mode === 'required') {
                  <span class="badge">Signed identity</span>
                }
              </div>
              <div class="app-actions">
                <a class="primary" [routerLink]="['/o', orgId(), 'apps', a.id, 'guides']"
                  >Guides<span class="sr-only"> for {{ a.name }}</span></a
                >
                <a [routerLink]="['/o', orgId(), 'apps', a.id, 'pages']">Pages<span class="sr-only"> for {{ a.name }}</span></a>
                <a [routerLink]="['/o', orgId(), 'apps', a.id, 'settings']"
                  >{{ a.role === 'app_admin' ? 'Settings' : 'Install' }}<span class="sr-only"> for {{ a.name }}</span></a
                >
              </div>
            </article>
          } @empty {
            @if (loaded() && !error()) {
              <p class="muted">You don't have access to any applications in this organization yet.</p>
            }
          }

          @if (canCreate()) {
            @if (adding()) {
              <form class="app-card new-app" [formGroup]="form" (ngSubmit)="create()">
                <h3>New application</h3>
                <label>Name <input formControlName="name" placeholder="e.g. Admin console" /></label>
                <label>
                  Websites, one per line
                  <textarea formControlName="websites" rows="3" placeholder="https://admin.example.com"></textarea>
                </label>
                @if (formError()) {
                  <p class="error" role="alert">{{ formError() }}</p>
                }
                <div class="toolbar">
                  <button class="primary" [disabled]="form.invalid || busy()">Create</button>
                  <button type="button" (click)="cancel()">Cancel</button>
                </div>
              </form>
            } @else {
              <button type="button" class="app-card add-app" (click)="adding.set(true)">
                <span class="plus" aria-hidden="true">+</span>
                <strong>New application</strong>
                <span class="muted small">Add another website or product</span>
              </button>
            }
          }
        </div>
      </section>
    </div>
  `,
})
export class AppsComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly orgId = input.required<string>();

  protected readonly orgRoleLabel = ORG_ROLE_LABEL;
  protected readonly appRoleLabel = APP_ROLE_LABEL;
  protected readonly apps = signal<App[]>([]);
  protected readonly loaded = signal(false);
  protected readonly environmentCounts = signal<Record<string, number>>({});
  protected readonly error = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly busy = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(200)]],
    websites: [''],
  });

  protected readonly orgs = computed(() => this.auth.me()?.orgs ?? []);
  protected readonly appCount = computed(() => this.orgs().reduce((n, o) => n + o.apps.length, 0));
  protected readonly heading = computed(() => {
    const org = this.auth.org(this.orgId());
    return org ? `${org.name} applications` : 'Applications';
  });
  protected readonly canCreate = computed(() => isOrgManager(this.auth.orgRole(this.orgId())));
  protected readonly canCreateOrg = computed(() => this.orgs().some((o) => o.role === 'owner'));
  protected readonly greeting = computed(() => {
    const user = this.auth.me()?.user;
    const who = user?.name?.trim().split(/\s+/)[0] || user?.email;
    return who ? `Welcome back, ${who}` : 'Welcome back';
  });

  constructor() {
    // untracked: the interceptor reads the auth token signal (see guide list).
    effect(() => {
      const orgId = this.orgId();
      untracked(() => {
        this.error.set(null);
        this.loaded.set(false);
        this.environmentCounts.set({});
        this.api.listApps(orgId).subscribe({
          next: (apps) => {
            this.apps.set(apps);
            this.loaded.set(true);
            for (const a of apps) this.loadEnvironmentCount(a.id);
          },
          error: (err) => {
            this.error.set(describeError(err));
            this.loaded.set(true);
          },
        });
      });
    });
  }

  protected initial(name: string): string {
    return name.trim().charAt(0).toUpperCase();
  }

  protected environmentsLabel(n: number): string {
    return plural(n, 'environment', 'environments');
  }

  /** The count is a nicety: when it can't be loaded the card simply goes without it. */
  private loadEnvironmentCount(appId: string): void {
    this.api
      .listEnvironments(appId)
      .pipe(catchError(() => of(null)))
      .subscribe((envs) => {
        if (envs) this.environmentCounts.update((m) => ({ ...m, [appId]: envs.length }));
      });
  }

  protected cancel(): void {
    this.adding.set(false);
    this.formError.set(null);
    this.form.reset();
  }

  async create(): Promise<void> {
    const v = this.form.getRawValue();
    const websites = parseWebsites(v.websites);
    if (typeof websites === 'string') {
      this.formError.set(websites);
      return;
    }
    this.busy.set(true);
    try {
      const app = await firstValueFrom(this.api.createApp(this.orgId(), v.name.trim(), websites));
      await this.auth.refresh();
      void this.router.navigate(['/o', this.orgId(), 'apps', app.id, 'settings'], { queryParams: { new: 1 } });
    } catch (err) {
      this.formError.set(describeError(err));
      this.busy.set(false);
    }
  }
}
