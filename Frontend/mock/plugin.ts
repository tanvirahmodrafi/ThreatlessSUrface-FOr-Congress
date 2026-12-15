// Vite plugin behind `pnpm dev:mock`: answers the Tango API inside the dev
// server, so the UI runs with no backend, no login and no secrets. State lives
// in memory: edits stick until the dev server restarts. Never part of a build.

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { ago, createDb, DEFAULT_ORG, makeAssets, makeRun, makeVulns, makeWorkspace, nextId, STEPS, uuid, workspaceFiles, type Row } from './data.ts'

const API = '/tango/api'
/** How long a scan started from the UI takes. */
const RUN_MS = 45_000

interface Ctx {
  /** Decoded path parameters, in order. */
  p: string[]
  q: Record<string, string>
  body: Row
  raw: string
  res: ServerResponse
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** A non-JSON answer. */
class Raw {
  content: string
  type: string
  constructor(content: string, type = 'text/plain; charset=utf-8') {
    this.content = content
    this.type = type
  }
}

type Handler = (c: Ctx) => unknown

const now = () => new Date().toISOString()
const csv = (v?: string) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
const has = (v: unknown, text?: string) => !text || String(v ?? '').toLowerCase().includes(text.toLowerCase())
/** Drops the mock's private `_` fields. */
const clean = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith('_')))

function page(rows: Row[], q: Record<string, string>) {
  const offset = Number(q.offset) || 0
  const limit = Number(q.limit) || 20
  return { data: rows.slice(offset, offset + limit).map(clean), pagination: { total: rows.length, offset, limit } }
}

function find(rows: Row[], test: (r: Row) => boolean, what: string): Row {
  const row = rows.find(test)
  if (!row) throw new HttpError(404, `${what} not found`)
  return row
}

function remove(rows: Row[], row: Row) {
  rows.splice(rows.indexOf(row), 1)
}

function createRoutes(): [method: string, pattern: RegExp, handler: Handler][] {
  const db = createDb()
  const routes: [string, RegExp, Handler][] = []
  const on = (method: string, path: string, handler: Handler) =>
    routes.push([method, new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}/?$`), handler])

  // ------------------------------------------------------------ shared lookups
  const orgOf = (ref: string) => find(db.orgs, (o) => o.uuid === ref || o.name === ref, 'Org')
  const inOrg = (rows: Row[], q: Record<string, string>) => {
    if (!q.org) return rows
    const id = orgOf(q.org).uuid
    return rows.filter((r) => r.org_uuid === id)
  }
  const inWorkspace = (rows: Row[], q: Record<string, string>) => {
    const names = csv(q.workspace)
    return names.length ? rows.filter((r) => names.includes(String(r.workspace).toLowerCase())) : rows
  }
  const workspaceOf = (name: string) => find(db.workspaces, (w) => w.name === name, 'Workspace')
  const countBy = (rows: Row[], severity: string) => rows.filter((v) => v.severity === severity).length
  const severities = (rows: Row[]) => ({
    critical: countBy(rows, 'critical'),
    high: countBy(rows, 'high'),
    medium: countBy(rows, 'medium'),
    low: countBy(rows, 'low'),
    info: countBy(rows, 'info'),
  })
  const filesOf = (name: string) =>
    workspaceFiles(workspaceOf(name), db.assets.filter((a) => a.workspace === name), db.vulns.filter((v) => v.workspace === name))

  // ------------------------------------------------------------ run simulation
  const ensureWorkspace = (name: string, orgUuid = DEFAULT_ORG) => {
    let ws = db.workspaces.find((w) => w.name === name)
    if (!ws) {
      ws = makeWorkspace(name, orgUuid, 0)
      db.workspaces.unshift(ws)
    }
    return ws
  }
  const finish = (run: Row) => {
    run.status = 'completed'
    run.completed_steps = run.total_steps
    run.completed_at = run.updated_at = now()
    const ws = ensureWorkspace(run.workspace, run.org_uuid)
    ws.last_run = ws.updated_at = now()
    // The first scan of a new domain "discovers" hosts; assessments add findings.
    if (!db.assets.some((a) => a.workspace === ws.name)) db.assets.push(...makeAssets(ws, 9, 0))
    if (run.workflow_name !== 'domain-lite' && !db.vulns.some((v) => v.workspace === ws.name)) db.vulns.push(...makeVulns(ws, 4, 16))
  }
  /** Moves unfinished runs forward by the clock. Called before every request. */
  const tick = () => {
    for (const run of db.runs) {
      if (run.status !== 'running' || !run._dur) continue
      const done = Math.floor(((Date.now() - run._start) / run._dur) * run.total_steps)
      if (done >= run.total_steps) finish(run)
      else run.completed_steps = done
    }
  }
  const startRun = (workflow: string, kind: string, target: string, workspace: string, params: Row = {}) => {
    const existing = db.workspaces.find((w) => w.name === workspace)
    const ws = existing ?? ensureWorkspace(workspace)
    const run = makeRun(workflow, target, ws, 'running', 0, {
      workflow_kind: kind,
      params: { target, ...params },
      _start: Date.now(),
      _dur: RUN_MS,
    })
    db.runs.unshift(run)
    return run
  }
  /** Deep scans target a host; its results belong to the domain's workspace. */
  const workspaceForTarget = (target: string) =>
    db.workspaces.find((w) => target === w.name || target.endsWith(`.${w.name}`))?.name ?? target
  const runOf = (ref: string) => find(db.runs, (r) => r.run_uuid === ref || String(r.id) === ref, 'Run')

  const stepsOf = (run: Row): Row[] =>
    STEPS.slice(0, Math.min(STEPS.length, run.completed_steps + (['running', 'failed', 'paused'].includes(run.status) ? 1 : 0))).map((name, i) => {
      const current = i >= run.completed_steps
      const failed = current && run.status === 'failed'
      const start = new Date(new Date(run.started_at).getTime() + i * 90_000).toISOString()
      const isFunction = /^(import|merge|score|register|classify|extract)/.test(name)
      return {
        id: `${run.run_uuid}-${i}`,
        run_id: run.id,
        run_uuid: run.run_uuid,
        step_name: name,
        step_type: isFunction ? 'function' : 'bash',
        status: failed ? 'failed' : current ? 'running' : 'completed',
        command: isFunction ? '' : `${name.replace(/^run-/, '')} -target ${run.target} -o {{Output}}/${name}.txt`,
        output: current ? '' : `${name} finished for ${run.target}`,
        error: failed ? 'connection timeout after 5 retries' : '',
        started_at: start,
        completed_at: current ? null : new Date(new Date(start).getTime() + 80_000).toISOString(),
        duration_ms: current ? 0 : 80_000,
        created_at: start,
      }
    })

  // ------------------------------------------------------------ system
  const stats = () => ({
    workflows: {
      total: db.workflows.length,
      flows: db.workflows.filter((w) => w.kind === 'flow').length,
      modules: db.workflows.filter((w) => w.kind === 'module').length,
    },
    runs: {
      total: db.runs.length,
      completed: db.runs.filter((r) => r.status === 'completed').length,
      running: db.runs.filter((r) => r.status === 'running').length,
      failed: db.runs.filter((r) => r.status === 'failed').length,
      pending: db.runs.filter((r) => r.status === 'pending').length,
    },
    workspaces: { total: db.workspaces.length },
    assets: {
      total: db.assets.length,
      subdomains: db.assets.filter((a) => a.asset_type === 'subdomain').length,
      http: db.assets.filter((a) => a.asset_type === 'http').length,
    },
    vulnerabilities: { total: db.vulns.length, security_total: db.vulns.length - countBy(db.vulns, 'info'), ...severities(db.vulns) },
    schedules: { total: db.schedules.length, enabled: db.schedules.filter((s) => s.is_enabled).length },
  })
  on('GET', '/server-info', () => ({ message: 'Mock Tango server', version: 'v5.1.0-mock', repo: '', author: '', docs: '' }))
  on('GET', '/health', () => ({ status: 'ok' }))
  on('GET', `${API}/stats`, stats)
  on('GET', `${API}/settings/yaml`, () => new Raw(db.settingsYaml, 'text/yaml'))
  on('PUT', `${API}/settings/yaml`, (c) => {
    db.settingsYaml = c.raw
    return { message: 'Settings saved', path: '/root/tango-core/config.yaml' }
  })
  on('GET', `${API}/profiles`, () => ({ data: db.profiles }))

  // ------------------------------------------------------------ product: auth, users, keys, plan
  const me = () => db.users[0]
  on('POST', `${API}/product/login`, () => ({ token: 'mock-token', user: me(), must_change_password: false }))
  on('POST', `${API}/product/logout`, () => ({ message: 'Logged out' }))
  on('POST', `${API}/product/refresh`, () => ({ token: 'mock-token' }))
  on('POST', `${API}/product/change-password`, () => ({ message: 'Password changed' }))
  on('GET', `${API}/product/me`, () => ({ user: me() }))

  const userOf = (c: Ctx) => find(db.users, (u) => u.uuid === c.p[0], 'User')
  on('GET', `${API}/product/users`, (c) => {
    const rows = db.users.filter((u) => !c.q.status || u.status === c.q.status)
    return { users: page(rows, c.q).data, total: rows.length }
  })
  on('POST', `${API}/product/users`, (c) => {
    const { password: _password, ...fields } = c.body
    const user: Row = {
      role: 'viewer', ...fields, uuid: uuid(), org_uuid: DEFAULT_ORG, status: 'active', must_change_password: true,
      last_login_at: null, created_at: now(), updated_at: now(),
    }
    db.users.push(user)
    return { user }
  })
  on('GET', `${API}/product/users/:id`, (c) => ({ user: userOf(c) }))
  on('PUT', `${API}/product/users/:id`, (c) => ({ user: Object.assign(userOf(c), c.body, { updated_at: now() }) }))
  on('DELETE', `${API}/product/users/:id`, (c) => {
    remove(db.users, userOf(c))
    return { message: 'User deleted' }
  })
  on('POST', `${API}/product/users/:id/reset-password`, () => ({ message: 'Password reset' }))

  on('GET', `${API}/product/api-keys`, () => ({ api_keys: db.apiKeys, total: db.apiKeys.length }))
  on('POST', `${API}/product/api-keys`, (c) => {
    const days = Number(c.body.expires_in_days) || 0
    const key = `demo_${nextId()}`
    const api_key: Row = {
      uuid: uuid(), name: c.body.name, key_prefix: key, permission: c.body.permission, org_uuid: DEFAULT_ORG, is_revoked: false,
      expires_at: days ? ago(-days * 86_400_000) : null, last_used_at: null, created_at: now(),
    }
    db.apiKeys.unshift(api_key)
    return { api_key, key: `${key}_not_a_real_key` }
  })
  on('DELETE', `${API}/product/api-keys/:id`, (c) => {
    find(db.apiKeys, (k) => k.uuid === c.p[0], 'API key').is_revoked = true
    return { message: 'API key revoked' }
  })
  on('GET', `${API}/product/audit-logs`, (c) => {
    const rows = db.auditLogs.filter(
      (l) => has(l.action, c.q.action) && has(l.user_email, c.q.user_email) && (!c.q.user_uuid || l.user_uuid === c.q.user_uuid),
    )
    return { audit_logs: page(rows, c.q).data, total: rows.length }
  })

  const deepScanLimit = () => {
    const used = db.plan.deep_scans_used
    const limit = db.plan.max_deep_scans_per_month
    return { allowed: used < limit, used, limit, remaining: Math.max(0, limit - used) }
  }
  // ------------------------------------------------------------ product: notifications
  // Server-stored notifications (threat-intel alerts, admin broadcasts). There is
  // no mock SSE stream; the UI gives up on it after a few failed attempts.
  type MockNotification = { uuid: string; kind: string; level: string; title: string; body: string; link: string; created_at: string; read_at?: string; dismissed?: boolean }
  const notifications: MockNotification[] = [
    { uuid: 'n-1', kind: 'emerging_issue', level: 'critical', title: 'Urgent: PHP — argument injection in PHP-CGI on Windows', body: 'Emerging urgent issue in PHP on windows. Signal score 82/100 (no CVE yet). Your assets run this product.', link: '', created_at: now() },
    { uuid: 'n-2', kind: 'cve_match', level: 'warning', title: 'api.example.com: 2 known-exploited CVE matches', body: 'New serious CVE matches on api.example.com: CVE-2024-4577, CVE-2021-41773. See Findings for every match.', link: '', created_at: now() },
  ]
  const visibleNotifications = () => notifications.filter((n) => !n.dismissed)
  on('GET', `${API}/product/notifications`, () => ({
    data: visibleNotifications(),
    unread: visibleNotifications().filter((n) => !n.read_at).length,
  }))
  on('POST', `${API}/product/notifications/read-all`, () => {
    for (const n of visibleNotifications()) n.read_at ??= now()
    return { marked: 0 }
  })
  on('POST', `${API}/product/notifications/dismiss-all`, () => {
    for (const n of notifications) n.dismissed = true
    return { dismissed: 0 }
  })
  on('POST', `${API}/product/notifications/:id/read`, (c) => {
    const n = notifications.find((x) => x.uuid === c.p[0])
    if (n) n.read_at ??= now()
    return { ok: true }
  })

  on('GET', `${API}/product/plan`, () => ({ plan: db.plan }))
  on('PUT', `${API}/product/plan`, (c) => ({ plan: Object.assign(db.plan, c.body) }))
  on('GET', `${API}/product/plan/deep-scan-limit`, deepScanLimit)
  on('POST', `${API}/product/plan/deep-scan-usage`, () => {
    db.plan.deep_scans_used += 1
    return deepScanLimit()
  })

  const reportOf = (c: Ctx) => find(db.reports, (r) => r.uuid === c.p[0], 'Report')
  on('GET', `${API}/product/reports`, (c) => {
    const rows = inWorkspace(db.reports, c.q).filter((r) => !c.q.report_type || r.report_type === c.q.report_type)
    return { reports: page(rows, c.q).data, total: rows.length }
  })
  on('POST', `${API}/product/reports`, (c) => {
    const report: Row = {
      format: 'pdf', workspace: '', scan_uuid: '', ...c.body, id: nextId(), uuid: uuid(), org_uuid: DEFAULT_ORG,
      generated_by_uuid: me().uuid, file_path: '', size_bytes: 120_000, created_at: now(),
    }
    db.reports.unshift(report)
    return { report }
  })
  on('GET', `${API}/product/reports/:id`, (c) => ({ report: reportOf(c) }))
  on('DELETE', `${API}/product/reports/:id`, (c) => {
    remove(db.reports, reportOf(c))
    return { message: 'Report deleted' }
  })

  // ------------------------------------------------------------ triage
  const triage = (rows: Row[], body: Row) => {
    const fields = Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('triage_')))
    for (const r of rows) Object.assign(r, fields, { triaged_at: now() })
    return { message: 'Triage updated', updated: rows.length }
  }
  on('PUT', `${API}/product/assets/triage-by-value`, (c) =>
    triage(db.assets.filter((a) => a.asset_value === c.body.asset_value && a.workspace === c.body.workspace), c.body))
  on('PUT', `${API}/product/assets/:id/triage`, (c) => triage(db.assets.filter((a) => String(a.id) === c.p[0]), c.body))
  on('PUT', `${API}/product/vulnerabilities/:id/triage`, (c) => triage(db.vulns.filter((v) => String(v.id) === c.p[0]), c.body))
  on('POST', `${API}/product/assets/bulk-triage`, (c) => triage(db.assets.filter((a) => c.body.asset_ids?.includes(a.id)), c.body))
  on('POST', `${API}/product/vulnerabilities/bulk-triage`, (c) => triage(db.vulns.filter((v) => c.body.vuln_ids?.includes(v.id)), c.body))

  // ------------------------------------------------------------ orgs
  const orgStats = (o: Row) => {
    const own = (rows: Row[]) => rows.filter((r) => r.org_uuid === o.uuid)
    const vulns = own(db.vulns)
    return {
      org_uuid: o.uuid,
      org_name: o.name,
      total_workspaces: own(db.workspaces).length,
      total_assets: own(db.assets).length,
      total_vulns: vulns.length - countBy(vulns, 'info'),
      total_detections: countBy(vulns, 'info'),
      total_runs: own(db.runs).length,
      workspaces: own(db.workspaces).map((w) => w.name),
    }
  }
  const moveToOrg = (names: string[], orgUuid: string) => {
    const move = (rows: Row[], key: string) => {
      const hit = rows.filter((r) => names.includes(r[key]))
      for (const r of hit) r.org_uuid = orgUuid
      return hit.length
    }
    return {
      workspaces: move(db.workspaces, 'name'),
      assets: move(db.assets, 'workspace'),
      vulnerabilities: move(db.vulns, 'workspace'),
      runs: move(db.runs, 'workspace'),
    }
  }
  on('GET', `${API}/orgs`, () => ({ data: db.orgs.map((o) => ({ ...o, stats: orgStats(o) })) }))
  on('POST', `${API}/orgs`, (c) => {
    if (db.orgs.some((o) => o.name === c.body.name)) throw new HttpError(409, 'An org with this name already exists')
    const data: Row = { tags: [], uuid: uuid(), ...c.body, is_default: false, created_at: now(), updated_at: now() }
    db.orgs.push(data)
    return { data }
  })
  on('GET', `${API}/orgs/:id`, (c) => ({ data: orgOf(c.p[0]) }))
  on('GET', `${API}/orgs/:id/stats`, (c) => ({ data: orgStats(orgOf(c.p[0])) }))
  on('PUT', `${API}/orgs/:id`, (c) => {
    const org = orgOf(c.p[0])
    const { workspaces, ...fields } = c.body
    Object.assign(org, fields, { updated_at: now() })
    return { data: org, assigned: Array.isArray(workspaces) ? moveToOrg(workspaces, org.uuid) : undefined }
  })
  on('DELETE', `${API}/orgs/:id`, (c) => {
    const org = orgOf(c.p[0])
    if (org.is_default) throw new HttpError(400, 'The default org cannot be deleted')
    moveToOrg(orgStats(org).workspaces, DEFAULT_ORG)
    remove(db.orgs, org)
    return { message: 'Org deleted' }
  })

  // ------------------------------------------------------------ workspaces and files
  on('GET', `${API}/workspaces`, (c) => {
    const rows = inOrg(db.workspaces, c.q).filter((w) => has(w.name, c.q.search)).map((w): Row => {
      const assets = db.assets.filter((a) => a.workspace === w.name)
      const vulns = db.vulns.filter((v) => v.workspace === w.name)
      const s = severities(vulns)
      return {
        ...w,
        total_assets: assets.length,
        total_subdomains: assets.filter((a) => a.asset_type === 'subdomain').length,
        total_urls: assets.filter((a) => a.url).length,
        total_vulns: vulns.length,
        vuln_critical: s.critical,
        vuln_high: s.high,
        vuln_medium: s.medium,
        vuln_low: s.low,
        vuln_info: s.info,
        vuln_potential: 0,
        risk_score: Math.min(100, s.critical * 20 + s.high * 6 + s.medium * 3 + s.low),
      }
    })
    return { ...page(rows, c.q), mode: c.q.filesystem ? 'filesystem' : 'database' }
  })
  on('GET', `${API}/workspaces/:name/files`, (c) => {
    const prefix = c.q.path ? `${c.q.path.replace(/\/+$/, '')}/` : ''
    const entries = new Map<string, Row>()
    for (const [path, f] of filesOf(c.p[0])) {
      if (!path.startsWith(prefix)) continue
      const [name, ...rest] = path.slice(prefix.length).split('/')
      const entry: Row = entries.get(name) ?? { name, path: prefix + name, is_dir: rest.length > 0, size: 0, files: 0, kind: rest.length ? '' : f.kind, modified: f.modified }
      entry.size += f.content.length
      if (rest.length) entry.files += 1
      entries.set(name, entry)
    }
    return { data: [...entries.values()].sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name)) }
  })
  on('GET', `${API}/workspaces/:name/files/summary`, (c) => {
    const files = [...filesOf(c.p[0])]
    const by_category: Record<string, number> = {}
    const by_kind: Record<string, number> = {}
    for (const [path, f] of files) {
      const category = path.includes('/') ? path.split('/')[0] : 'root'
      by_category[category] = (by_category[category] ?? 0) + 1
      by_kind[f.kind] = (by_kind[f.kind] ?? 0) + 1
    }
    return {
      data: {
        files: files.length,
        bytes: files.reduce((n, [, f]) => n + f.content.length, 0),
        screenshots: by_kind.image ?? 0,
        by_category,
        by_kind,
        last_updated: files[0]?.[1].modified,
      },
    }
  })
  const fileContent = (workspace: string, path = '') => {
    const file = filesOf(workspace).get(path.replace(/^\/+/, ''))
    if (!file) throw new HttpError(404, 'File not found')
    return new Raw(file.content, file.type)
  }
  on('GET', `${API}/workspaces/:name/files/content`, (c) => fileContent(c.p[0], c.q.path))
  on('POST', `${API}/workspaces/:name/files/sync`, (c) => ({ data: { stored: 0, unchanged: filesOf(c.p[0]).size } }))
  on('GET', `${API}/workspaces/:name/screenshots`, (c) => {
    const shots = db.assets
      .filter((a) => a.workspace === c.p[0] && a.asset_type === 'http')
      .filter((a) => (has(a.url, c.q.search) || has(a.title, c.q.search)) && (!c.q.host || a.asset_value === c.q.host))
      .map((a) => ({
        path: `screenshot/${a.asset_value}.png`, url: a.url, host: a.asset_value, title: a.title, status_code: a.status_code, size: 1400, modified: a.updated_at,
      }))
    return page(shots, c.q)
  })

  on('GET', `${API}/artifacts`, (c) => {
    const rows = inWorkspace(
      db.workspaces.flatMap((ws) => {
        const run = db.runs.find((r) => r.workspace === ws.name)
        return [...filesOf(ws.name)].map(([path, f], i): Row => ({
          id: `${ws.id}-${i}`,
          run_id: run?.run_uuid ?? '',
          workspace: ws.name,
          name: path.split('/').pop(),
          artifact_path: `${ws.local_path}/${path}`,
          artifact_type: f.kind === 'image' ? 'screenshot' : path.startsWith('report/') ? 'report' : path.endsWith('.log') ? 'state_file' : 'output',
          content_type: f.type,
          size_bytes: f.content.length,
          line_count: f.content.split('\n').length - 1,
          description: '',
          created_at: f.modified,
        }))
      }),
      c.q,
    )
    return page(rows.filter((a) => !c.q.artifact_type || a.artifact_type === c.q.artifact_type), c.q)
  })
  on('GET', `${API}/artifacts/:workspace`, (c) => fileContent(c.p[0], c.q.artifact_path))

  // ------------------------------------------------------------ assets, vulnerabilities
  on('GET', `${API}/assets`, (c) => {
    const { q } = c
    const codes = csv(q.status_code)
    const types = csv(q.asset_type)
    const sources = csv(q.source)
    const tech = csv(q.tech)
    const remarks = csv(q.remarks)
    const contentTypes = csv(q.content_type)
    const rows = inWorkspace(inOrg(db.assets, q), q).filter(
      (a) =>
        (!q.search || [a.asset_value, a.url, a.title, a.host_ip].some((v) => has(v, q.search))) &&
        (!codes.length || codes.includes(String(a.status_code ?? 0))) &&
        (!types.length || types.includes(a.asset_type)) &&
        (!sources.length || sources.includes(a.source)) &&
        (!tech.length || (a.tech ?? []).some((t: string) => tech.includes(t.toLowerCase()))) &&
        (!remarks.length || (a.remarks ?? []).some((t: string) => remarks.includes(t.toLowerCase()))) &&
        (!contentTypes.length || contentTypes.some((t) => has(a.content_type, t))) &&
        has(a.tls, q.tls) &&
        (!q.min_content_length || (a.content_length ?? 0) >= Number(q.min_content_length)) &&
        (!q.max_content_length || (a.content_length ?? 0) <= Number(q.max_content_length)),
    )
    return page(rows, q)
  })
  on('GET', `${API}/assets/scored`, (c) =>
    page(
      inWorkspace(inOrg(db.assets, c.q), c.q)
        .filter((a) => (a.attack_surface_score ?? 0) > (Number(c.q.min_score) || 0))
        .sort((a, b) => b.attack_surface_score - a.attack_surface_score),
      c.q,
    ))
  on('GET', `${API}/asset-stats`, (c) => {
    const rows = inWorkspace(db.assets, c.q)
    const distinct = (values: unknown[]) => [...new Set(values.filter(Boolean))]
    return {
      data: {
        technologies: distinct(rows.flatMap((a) => a.tech ?? [])),
        sources: distinct(rows.map((a) => a.source)),
        remarks: distinct(rows.flatMap((a) => a.remarks ?? [])),
        asset_types: distinct(rows.map((a) => a.asset_type)),
      },
    }
  })

  on('GET', `${API}/vulnerabilities`, (c) => {
    const severity = csv(c.q.severity)
    const confidence = csv(c.q.confidence)
    const rows = inWorkspace(inOrg(db.vulns, c.q), c.q).filter(
      (v) =>
        (!severity.length || severity.includes(v.severity)) &&
        (!confidence.length || confidence.includes(v.confidence.toLowerCase())) &&
        has(v.asset_value, c.q.asset_value),
    )
    return page(rows, c.q)
  })
  on('GET', `${API}/vulnerabilities/summary`, (c) => {
    const rows = inWorkspace(db.vulns, c.q)
    return { data: { by_severity: severities(rows), total: rows.length, security_total: rows.length - countBy(rows, 'info'), workspace: c.q.workspace } }
  })
  const vulnOf = (c: Ctx) => find(db.vulns, (v) => String(v.id) === c.p[0], 'Vulnerability')
  on('GET', `${API}/vulnerabilities/:id`, (c) => ({ data: vulnOf(c) }))
  on('DELETE', `${API}/vulnerabilities/:id`, (c) => {
    remove(db.vulns, vulnOf(c))
    return { message: 'Vulnerability deleted' }
  })

  // ------------------------------------------------------------ runs
  on('GET', `${API}/runs`, (c) =>
    page(
      inWorkspace(inOrg(db.runs, c.q), c.q).filter(
        (r) => (!c.q.status || r.status === c.q.status) && has(r.workflow_name, c.q.workflow_name) && has(r.target, c.q.target),
      ),
      c.q,
    ))
  on('POST', `${API}/runs`, (c) => {
    const { body } = c
    const workflow = body.flow ?? body.module
    if (!workflow) throw new HttpError(400, "Either 'flow' or 'module' is required")
    const targets: string[] = body.targets ?? [body.target ?? body.target_file ?? '']
    const kind = body.module ? 'module' : 'flow'
    const started = targets.map((t) => startRun(workflow, kind, t, body.params?.space_name || workspaceForTarget(t) || 'empty-target', body.params))
    return { message: 'Run started', workflow, kind, target: targets[0], target_count: targets.length, run_uuid: started[0].run_uuid, status: 'running' }
  })
  on('GET', `${API}/runs/:id`, (c) => ({ data: clean(runOf(c.p[0])) }))
  on('DELETE', `${API}/runs/:id`, (c) => {
    const run = runOf(c.p[0])
    // The UI uses one endpoint for both: cancel an active run, delete a finished one.
    if (['running', 'pending', 'paused'].includes(run.status)) Object.assign(run, { status: 'cancelled', completed_at: now() })
    else remove(db.runs, run)
    return { message: 'Run cancelled' }
  })
  on('POST', `${API}/runs/:id/pause`, (c) => {
    const run = runOf(c.p[0])
    Object.assign(run, { status: 'paused', _paused: Date.now() })
    return { data: clean(run) }
  })
  on('POST', `${API}/runs/:id/resume`, (c) => {
    const run = runOf(c.p[0])
    if (run.status === 'paused') Object.assign(run, { status: 'running', _start: run._start + (Date.now() - run._paused) })
    return { data: clean(run) }
  })
  on('POST', `${API}/runs/:id/duplicate`, (c) => {
    const run = runOf(c.p[0])
    const copy = startRun(run.workflow_name, run.workflow_kind, run.target, run.workspace, run.params)
    Object.assign(copy, { status: 'pending' })
    return { data: clean(copy) }
  })
  on('POST', `${API}/runs/:id/start`, (c) => {
    const run = runOf(c.p[0])
    Object.assign(run, { status: 'running', _start: Date.now(), _dur: RUN_MS, started_at: now() })
    return { data: clean(run) }
  })
  // Live log stream (server-sent events).
  on('GET', `${API}/runs/:id/logs`, (c) => {
    const run = runOf(c.p[0])
    const send = (data: Row) => c.res.write(`data: ${JSON.stringify(data)}\n\n`)
    c.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    send({ type: 'connected' })
    let n = 0
    const line = () => {
      const step = STEPS[Math.min(run.completed_steps, STEPS.length - 1)]
      n += 1
      send({ step, line: `[INF] ${step}: processed ${n * 12} items for ${run.target}`, stream: n % 9 === 0 ? 'stderr' : 'stdout', timestamp: Date.now() })
    }
    for (let i = 0; i < 12; i++) line()
    const timer = setInterval(() => {
      tick()
      if (run.status === 'running') line()
    }, 900)
    c.res.on('close', () => clearInterval(timer))
    return undefined
  })
  on('GET', `${API}/step-results`, (c) => {
    const rows = c.q.run_uuid ? stepsOf(runOf(c.q.run_uuid)) : c.q.run_id ? stepsOf(runOf(c.q.run_id)) : db.runs.flatMap(stepsOf)
    return page(rows, c.q)
  })

  // ------------------------------------------------------------ CTEM scans
  const scanOf = (c: Ctx) => find(db.scans, (s) => s.scan_uuid === c.p[0], 'Scan')
  on('GET', `${API}/scans`, (c) => page(inOrg(db.scans, c.q), c.q))
  on('POST', `${API}/scans`, (c) => {
    const ws = ensureWorkspace(workspaceForTarget(c.body.target), c.body.org_uuid)
    const data: Row = {
      scan_uuid: uuid(), target: c.body.target, workspace: ws.name, org_uuid: ws.org_uuid, mode: c.body.mode, status: 'running', phase: 'discovery',
      settings: c.body.settings, started_at: now(), created_at: now(), updated_at: now(), completed_at: null, total_phases: 6, completed_phases: 0,
    }
    db.scans.unshift(data)
    return { data }
  })
  on('GET', `${API}/scans/:id`, (c) => ({ data: scanOf(c) }))
  on('DELETE', `${API}/scans/:id`, (c) => {
    Object.assign(scanOf(c), { status: 'cancelled', completed_at: now() })
    return { message: 'Scan cancelled' }
  })
  on('PUT', `${API}/scans/:id/phase`, (c) => {
    const complete = c.body.phase === 'complete'
    return { data: Object.assign(scanOf(c), { phase: c.body.phase }, complete ? { status: 'completed', completed_at: now() } : {}) }
  })
  on('POST', `${API}/scans/:id/scope`, (c) => ({
    data: Object.assign(scanOf(c), { scoped_subdomains: c.body.scoped_subdomains, excluded_subdomains: c.body.excluded_subdomains }),
  }))
  on('POST', `${API}/scans/:id/triage`, (c) => ({ data: Object.assign(scanOf(c), { deep_scan_targets: c.body.deep_scan_targets }) }))
  on('POST', `${API}/scans/:id/link-run`, (c) => {
    const scan = scanOf(c)
    runOf(c.body.run_uuid).scan_uuid = scan.scan_uuid
    scan[`${c.body.phase}_run_uuid`] = c.body.run_uuid
    return { data: scan }
  })
  on('POST', `${API}/deep-scan/context`, (c) => ({
    context_path: '/root/tango-core/context.json',
    asset_count: db.assets.filter((a) => c.body.targets?.includes(a.asset_value)).length,
    vuln_count: 0,
    has_auth: !!c.body.auth_profile_id,
  }))
  on('POST', `${API}/admin/clear-scan-data`, () => {
    for (const rows of [db.assets, db.vulns, db.runs, db.scans, db.workspaces, db.eventLogs]) rows.length = 0
    return { message: 'Scan data cleared' }
  })

  // ------------------------------------------------------------ auth profiles
  const profileOf = (c: Ctx) => find(db.authProfiles, (p) => String(p.id) === c.p[0], 'Auth profile')
  on('GET', `${API}/auth-profiles`, () => ({ data: db.authProfiles }))
  on('POST', `${API}/auth-profiles`, (c) => {
    const { credentials: _credentials, ...fields } = c.body
    const data: Row = { ...fields, id: nextId(), is_enabled: true, created_at: now(), updated_at: now() }
    db.authProfiles.push(data)
    return { data }
  })
  on('PUT', `${API}/auth-profiles/:id`, (c) => {
    const { credentials: _credentials, ...fields } = c.body
    return { data: Object.assign(profileOf(c), fields, { updated_at: now() }) }
  })
  on('DELETE', `${API}/auth-profiles/:id`, (c) => {
    remove(db.authProfiles, profileOf(c))
    return { message: 'Auth profile deleted' }
  })
  on('POST', `${API}/auth-profiles/:id/test`, (c) =>
    profileOf(c).is_enabled ? { valid: true } : { valid: false, error: 'The profile is disabled' })
  on('GET', `${API}/auth-profiles/:id/headers`, () => ({ headers: { 'X-Demo-Auth': 'dummy' } }))

  // ------------------------------------------------------------ schedules, events
  const scheduleOf = (c: Ctx) => find(db.schedules, (s) => s.id === c.p[0], 'Schedule')
  on('GET', `${API}/schedules`, (c) => page(db.schedules, c.q))
  on('POST', `${API}/schedules`, (c) => {
    const { enabled, target, params, ...fields } = c.body
    const data: Row = {
      ...fields, id: uuid(), trigger_type: 'cron', input_config: { ...params, target }, is_enabled: enabled ?? true, run_count: 0,
      next_run: ago(-3_600_000), created_at: now(), updated_at: now(),
    }
    db.schedules.unshift(data)
    return { data }
  })
  on('GET', `${API}/schedules/:id`, (c) => ({ data: scheduleOf(c) }))
  on('PUT', `${API}/schedules/:id`, (c) => {
    const { enabled, ...fields } = c.body
    return { data: Object.assign(scheduleOf(c), fields, enabled === undefined ? {} : { is_enabled: enabled }) }
  })
  on('DELETE', `${API}/schedules/:id`, (c) => {
    remove(db.schedules, scheduleOf(c))
    return { message: 'Schedule deleted' }
  })
  on('POST', `${API}/schedules/:id/enable`, (c) => ({ data: Object.assign(scheduleOf(c), { is_enabled: true }) }))
  on('POST', `${API}/schedules/:id/disable`, (c) => ({ data: Object.assign(scheduleOf(c), { is_enabled: false }) }))
  on('POST', `${API}/schedules/:id/trigger`, (c) => {
    const s = scheduleOf(c)
    const target = String(s.input_config?.target ?? '')
    startRun(s.workflow_name, 'flow', target, workspaceForTarget(target))
    s.run_count = (s.run_count ?? 0) + 1
    s.last_run = now()
    return { message: 'Schedule triggered' }
  })
  on('GET', `${API}/event-logs`, (c) =>
    page(
      inWorkspace(db.eventLogs, c.q).filter(
        (e) =>
          has(e.topic, c.q.topic) && has(e.name, c.q.name) && has(e.source, c.q.source) && has(e.workflow_name, c.q.workflow_name) &&
          has(e.run_id, c.q.run_id) && (!c.q.processed || String(e.processed) === c.q.processed),
      ),
      c.q,
    ))
  on('POST', `${API}/database/tables/:table/clear`, (c) => {
    if (c.p[0] === 'runs') db.runs.length = 0
    if (c.p[0] === 'event_logs') db.eventLogs.length = 0
    return { message: 'Table cleared' }
  })

  // ------------------------------------------------------------ workflows, functions, registry, uploads, LLM
  on('GET', `${API}/workflows`, (c) => {
    const tags = csv(c.q.tags)
    const rows = db.workflows.filter(
      (w) =>
        (!c.q.kind || w.kind === c.q.kind) &&
        (has(w.name, c.q.search) || has(w.description, c.q.search)) &&
        (!tags.length || w.tags.some((t: string) => tags.includes(t.toLowerCase()))),
    )
    return page(rows, { limit: '1000', ...c.q })
  })
  on('GET', `${API}/workflows/tags`, () => ({ tags: [...new Set(db.workflows.flatMap((w) => w.tags))].sort() }))
  on('POST', `${API}/workflows/refresh`, () => ({ message: 'Workflows indexed', added: 0, updated: 0, removed: 0, errors: [] }))
  on('GET', `${API}/workflows/:name`, (c) => {
    const w = find(db.workflows, (x) => x.name === c.p[0], 'Workflow')
    return c.q.json ? clean(w) : new Raw(w._yaml, 'text/yaml')
  })
  on('GET', `${API}/functions/list`, () => ({ functions: db.functions, total: db.functions.length }))
  on('POST', `${API}/functions/eval`, (c) => ({
    result: 'dummy result from the mock API',
    rendered_script: String(c.body.script ?? '').replaceAll('{{target}}', c.body.target ?? ''),
  }))
  on('GET', `${API}/registry-info`, (c) =>
    c.q.registry_mode === 'nix-build'
      ? {
          registry_mode: 'nix-build',
          nix_installed: false,
          categories: [{ name: 'recon', tools: Object.entries(db.binaries).map(([name, b]) => ({ name, ...b })) }],
        }
      : { registry_mode: 'direct-fetch', registry_url: 'mock', binaries: db.binaries })
  on('POST', `${API}/registry-install`, (c) => {
    if (c.body.type === 'workflow') return { message: 'Workflows installed', source: c.body.source }
    const names: string[] = c.body.names ?? Object.keys(db.binaries)
    for (const n of names) if (db.binaries[n]) Object.assign(db.binaries[n], { installed: true, path: `/usr/local/bin/${n}` })
    return { message: 'Installed', installed: names, installed_count: names.length, failed: [], failed_count: 0 }
  })
  const uploadName = (raw: string) => raw.match(/filename="([^"]+)"/)?.[1] ?? 'upload.txt'
  on('POST', `${API}/upload-file`, (c) => {
    const filename = uploadName(c.raw)
    return { message: 'File uploaded', filename, path: `/root/tango-core/data/uploads/${filename}`, size: c.raw.length }
  })
  on('POST', `${API}/workflow-upload`, (c) => {
    const filename = uploadName(c.raw)
    return { message: 'Workflow uploaded', name: filename.replace(/\.ya?ml$/, ''), kind: c.q.kind ?? 'module', path: filename }
  })
  const usage = { prompt_tokens: 24, completion_tokens: 18, total_tokens: 42 }
  on('POST', `${API}/llm/v1/chat/completions`, (c) => ({
    id: uuid(), model: c.body.model || 'mock-model', content: 'This is a dummy reply from the mock API. No model was called.', finish_reason: 'stop', usage,
  }))
  on('POST', `${API}/llm/v1/embeddings`, (c) => ({
    model: c.body.model || 'mock-model',
    embeddings: (c.body.input ?? []).map((_: string, i: number) => Array.from({ length: 16 }, (_x, j) => Math.sin(i + j))),
    usage,
  }))

  // ------------------------------------------------------------ docs page
  const docsState = () => {
    const s = db.docs.settings
    const t = Date.now()
    const reason = !s.enabled
      ? 'disabled'
      : s.start_at && t < Date.parse(s.start_at)
        ? 'scheduled'
        : s.end_at && t > Date.parse(s.end_at)
          ? 'ended'
          : ''
    return { available: !reason, reason, server_time: now(), window: { start_at: s.start_at, end_at: s.end_at } }
  }
  const docsLive = (admin: boolean) => {
    const groups = new Map<string, { method: string; path: string }[]>()
    for (const [method, pattern] of routes) {
      const path = pattern.source.replace(/\\\//g, '/').replace(/^\^|\/\?\$$/g, '').replaceAll('([^/]+)', ':id')
      const name = path.replace(`${API}/`, '').split('/').filter(Boolean)[0]
      groups.set(name, [...(groups.get(name) ?? []), { method, path }])
    }
    const s = stats()
    return {
      generated_at: now(),
      engine_version: 'v5.1.0-mock',
      step_types: ['bash', 'function', 'parallel-steps', 'foreach', 'remote-bash', 'http', 'llm', 'agent', 'agent-acp', 'agent-sdk'],
      runners: ['host', 'docker', 'ssh'],
      api_total: routes.length,
      api_groups: admin ? [...groups].map(([name, list]) => ({ name, routes: list })) : undefined,
      stats:
        admin || db.docs.settings.show_live_stats
          ? { ...s, workspaces: s.workspaces.total, orgs: db.orgs.length, users: db.users.length, users_by_role: { super_admin: 1, admin: 1, analyst: 1, viewer: 2 }, events_24h: 57 }
          : undefined,
    }
  }
  const docsPayload = (content: Row, admin: boolean) => ({
    ...docsState(),
    preview: admin,
    document: { content, version: db.docs.revisions[0]?.version ?? 0, published_at: db.docs.revisions[0]?.created_at ?? null },
    changelog: db.docs.revisions.map((r) => ({ version: r.version, note: r.note, created_at: r.created_at })),
    live: docsLive(admin),
  })
  const revision = (status: string, content: Row, note = ''): Row => ({
    id: nextId(), version: status === 'draft' ? 0 : db.docs.revisions.length + 1, status, note, author_email: me().email, created_at: now(), _content: content,
  })
  on('GET', `${API}/docs`, (c) => {
    const state = docsState()
    if (state.available) return docsPayload(db.docs.content, false)
    c.res.statusCode = 403
    return state
  })
  on('GET', `${API}/docs/live`, () => docsLive(false))
  on('GET', `${API}/docs/admin`, () => ({
    ...docsState(),
    settings: db.docs.settings,
    content: db.docs.draft?._content ?? db.docs.content,
    has_draft: !!db.docs.draft,
    draft: db.docs.draft && clean(db.docs.draft),
    published: db.docs.revisions[0] ? clean(db.docs.revisions[0]) : null,
    is_default: !db.docs.draft && !db.docs.revisions.length,
  }))
  on('GET', `${API}/docs/admin/preview`, (c) =>
    docsPayload(c.q.source === 'published' ? db.docs.content : (db.docs.draft?._content ?? db.docs.content), true))
  on('PUT', `${API}/docs/admin/settings`, (c) => {
    Object.assign(db.docs.settings, c.body, { updated_at: now() })
    return { ...docsState(), settings: db.docs.settings }
  })
  on('PUT', `${API}/docs/admin/draft`, (c) => {
    db.docs.draft = revision('draft', c.body.content)
    return { draft: clean(db.docs.draft) }
  })
  on('POST', `${API}/docs/admin/publish`, (c) => {
    const rev = revision('published', c.body.content, c.body.note)
    db.docs.revisions.unshift(rev)
    db.docs.content = c.body.content
    db.docs.draft = null
    return { revision: clean(rev) }
  })
  on('GET', `${API}/docs/admin/revisions`, () => ({ revisions: db.docs.revisions.map(clean) }))
  on('POST', `${API}/docs/admin/revisions/:version/restore`, (c) => {
    const rev = find(db.docs.revisions, (r) => String(r.version) === c.p[0], 'Revision')
    db.docs.draft = revision('draft', rev._content)
    return { content: rev._content }
  })

  // Static segments beat parameters, whatever order they were added in.
  routes.sort((a, b) => a[1].source.split('([^').length - b[1].source.split('([^').length)
  const withTick = (handler: Handler): Handler => (c) => {
    tick()
    return handler(c)
  }
  return routes.map(([method, pattern, handler]) => [method, pattern, withTick(handler)])
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** `withLogin` starts signed out: opening /login always shows the sign-in page, and any password works. */
export function mockApi(withLogin = false): Plugin {
  return {
    name: 'tango-mock-api',
    apply: 'serve',
    // A stored session makes the user known before the first render; without it,
    // refreshing an /admin page bounces to the overview.
    transformIndexHtml: () => [
      { tag: 'script', children: withLogin ? "if (location.pathname === '/login') localStorage.removeItem('tango_token')" : "localStorage.tango_token ??= 'mock-token'", injectTo: 'head-prepend' },
    ],
    configureServer(server) {
      const routes = createRoutes()
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (!url.pathname.startsWith(`${API}/`) && url.pathname !== '/server-info' && url.pathname !== '/health') return next()

        const json = (status: number, data: unknown) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        }
        try {
          const route = routes.find(([method, pattern]) => method === req.method && pattern.test(url.pathname))
          if (!route) {
            server.config.logger.warn(`[mock] no handler for ${req.method} ${url.pathname}; add one in mock/plugin.ts`)
            return json(404, { error: true, message: `Mock API has no ${req.method} ${url.pathname}` })
          }
          const raw = await readBody(req)
          const body = raw && req.headers['content-type']?.includes('application/json') ? (JSON.parse(raw) as Row) : {}
          const p = (url.pathname.match(route[1]) ?? []).slice(1).map(decodeURIComponent)
          const result = route[2]({ p, q: Object.fromEntries(url.searchParams), body, raw, res })
          if (result instanceof Raw) {
            res.setHeader('Content-Type', result.type)
            res.end(result.content)
          } else if (result !== undefined) {
            json(res.statusCode, result)
          }
        } catch (e) {
          if (!(e instanceof HttpError)) server.config.logger.error(`[mock] ${req.method} ${url.pathname}: ${String(e)}`)
          json(e instanceof HttpError ? e.status : 500, { error: true, message: e instanceof Error ? e.message : 'Mock API error' })
        }
      })
    },
  }
}
