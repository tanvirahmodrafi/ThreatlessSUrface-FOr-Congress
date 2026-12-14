# Threatless Surface: frontend

The single web UI for Tango, built with React, Vite, React Router, Tailwind v4
and shadcn/ui. It has two halves:

- **Surface (CTEM)**: Overview, Attack surface, Findings, Assessments,
  Remediation, Reports, Authentication. These show your Tango engine's data:
  assets grouped by hostname, findings, CTEM scans and auth profiles. In demo
  mode they show the fictional Northstar Labs seed instead.
- **Engine**: Statistics, Scans, Schedules, Workflows (list, visual editor,
  upload), Events, Inventory (orgs, workspaces, assets, artifacts),
  Vulnerabilities, Utility functions, LLM playground, Registry and Settings.
  These pages (formerly the Next.js dashboard) call the real Tango REST API
  (`/tango/api`), or demo-mode mock data.

```bash
pnpm install
pnpm dev         # http://localhost:5173, proxies the API to http://localhost:8002
pnpm dev:mock    # http://localhost:3000, dummy data, no login, no server or env needed
pnpm dev:login   # http://localhost:3001, the same with the sign-in page
pnpm build       # type-check + production build into dist/
pnpm lint
```

## Talking to the Tango engine

Start the engine with `tango serve` (port 8002 by default), then run `pnpm dev`.
Vite proxies `/tango`, `/server-info` and `/health` to it, so you need no CORS
setup. Sign in with the credentials in `~/tango-core/tango-settings.yaml`.

| Setting | Where |
|---------|-------|
| Proxy target for `pnpm dev` | `TANGO_SERVER` in `.env.local` (see `.env.example`) |
| API origin for a build served elsewhere | `VITE_API_URL`, or **Settings → Engine → API Configuration** at runtime |
| Demo mode (no server, mock data) | **Settings → Engine → Demo Mode**, or `VITE_USE_MOCK=true` |
| Skip the login screen | `VITE_DISABLE_LOGIN=true` |

The auth token is stored in `localStorage` (`tango_token`) and sent as a Bearer
header. Org-scoped list requests get `?org=` from the org switcher in the top
bar.

## Dummy data (`pnpm dev:mock`)

For UI work without a Tango server. A Vite plugin in `mock/` answers every API
call the UI makes from in-memory dummy data: `mock/data.ts` holds the rows,
`mock/plugin.ts` the endpoints. Edits last until the dev server restarts, a scan
started in the UI finishes in about 45 seconds, and an endpoint the mock lacks is
reported in the terminal. Nothing in `mock/` is included in a build.

The engine pages (Scans, Schedules, Events, ...) are hidden unless the product
mode is Tango: **Settings → Engine**, or `localStorage.tl_product_mode = "tango"`.

## Surface pages on live data

`src/lib/live/` connects the Surface pages to the engine; `src/lib/store.tsx`
picks live or demo data once at start-up.

- **Reading.** The engine stores scan results in one database per workspace, and
  an unfiltered list only reads the index database, so `engine.ts` lists the
  workspaces and reads assets and findings from each (four requests at a time),
  plus the index. `map.ts` groups asset rows by hostname and derives what the
  engine does not store: a finding's risk score and target date (from severity
  and confidence), an asset's priority (attack-surface score, else its worst
  open finding). Data refreshes every 30 seconds while the tab is visible, when
  the active org changes, and after every action.
- **Scans.** A CTEM scan record on the engine is bookkeeping only; nothing
  server-side runs it. The UI creates the record, starts the matching flow
  (`FLOWS` in `lib/live/engine.ts`) and links the run: Autopilot runs `general`;
  Guided runs `domain-lite`, waits for scope review (`POST /scans/:id/scope`),
  uploads the approved host list and runs `domain-list-recon` on it; Deep scan
  runs `url` on one host. Progress comes from polling the run every 3 seconds.
  Runs of these flows started from the CLI appear in the history too.
- **Auth profiles** are created, edited, tested and deleted on the engine, which
  encrypts the credentials (needs `server.jwt.secret_signing_key`). Role and
  verification endpoint ride along as `role:` / `endpoint:` tags. The engine's
  test only proves the credentials decrypt. Web login has no engine type yet.
- **Local notes.** The engine has no fields for a finding's workflow state,
  owner or due date, or an asset's scope, priority or owner, so those, and hosts
  added by hand, are saved in this browser (`tl-surface-live-annotations-v1`).
  **Settings → Workspace → Clear local notes** removes them.

## Layout

| Path | What it holds |
|------|---------------|
| `src/App.tsx` | Router. Engine pages are lazy-loaded (AG Grid and React Flow are heavy) |
| `src/components/layout/` | App shell: sidebar, top bar, ⌘K search, auth/root layouts, org switcher |
| `src/providers/` | `AuthProvider` (login and redirect to `/login`), `OrgProvider` (active org), `ColorVarsProvider` (theme presets) |
| `src/lib/api/` | Engine API client (`http.ts` is the axios instance: base URL, token, org scoping, demo adapter) |
| `src/lib/api-types/` | Engine API types |
| `src/lib/mock/` | Demo-mode data, plus `mock/api/`, the in-browser handlers that answer `/tango/api/*` while demo mode is on |
| `src/pages/` | One component per route. Surface pages are `overview`, `attack-surface`, `asset`, `findings`, `operations` and `workspace`; the rest are engine pages |
| `src/components/{assets,dashboard,scans,vulnerabilities,workflow-editor,orgs,shared}/` | Engine page components |
| `src/lib/store.tsx`, `types.ts`, `helpers.ts` | Surface state and actions, live or demo |
| `src/lib/live/` | Surface ↔ engine: API calls, mapping, local notes, refresh hook |
| `src/lib/seed.ts` | Demo seed data (`.example` domains, RFC 5737 IPs), persisted to localStorage (`tl-surface-vite-v1`) |
| `src/components/modals/`, `surface/` | Surface modals and primitives. Every button gets its tooltip from `surface/hint-button.tsx` (`HintButton`, or `Hint` around anything else) |
| `src/components/ui/` | shadcn components. Add more with `pnpm dlx shadcn@latest add <name>` |
| `docs/backend-api/` | Endpoint reference for the engine API |

The shadcn CLI currently writes `import { cn } from "cn"` into new components
and adds an unrelated `cn` npm package. After adding a component, change the
import to `@/lib/utils` and run `pnpm remove cn`.

## Theme

Threatless black, white and Safe Green tokens live in `src/index.css`. The UI is
dark by default and toggled in `src/components/theme-provider.tsx`. The engine
pages use some extra token names (tone chips such as `bg-success-soft`, plus
`rounded-control` and `text-faint`). Those are defined at the bottom of
`index.css` and map onto the same palette. **Settings → Engine → Appearance**
can apply an optional colour preset on top (`src/lib/theme-presets.ts`).

In demo mode, **Settings → Workspace → Reset prototype** restores the seeded Surface data.

## Deployment

This is the only web UI, and it is deployed only as its own service
(`Dockerfile`: nginx serving `pnpm build` output and proxying the API paths to
the tango server). `tango serve` is API-only and serves no UI. Chunks go to `static/` rather than Vite's default `assets/`,
because `/assets/*` is a client route.
