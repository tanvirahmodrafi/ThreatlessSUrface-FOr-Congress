// Dummy data for `pnpm dev:mock`. Rows use the field names the Tango API sends
// (see docs/backend-api/), so the UI's own mapping code runs unchanged.
// Every company is fictional: `.example` domains and RFC 5737 IPs only.

import fs from 'node:fs'
import path from 'node:path'
import * as yaml from 'js-yaml'

// The mock handles loosely shaped JSON rows throughout.
export type Row = Record<string, any>

const REPO = path.resolve(import.meta.dirname, '../..')
export const DEFAULT_ORG = '00000000-0000-0000-0000-000000000001'
const NORTHSTAR = '5eed0000-0000-4000-8000-00000000000a'
const HALCYON = '5eed0000-0000-4000-8000-00000000000b'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** ISO time `ms` before now; negative values are in the future. */
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

// Seeded, so a restart shows the same rows.
let seed = 42
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1))
const pick = <T>(list: T[]): T => list[int(0, list.length - 1)]

let ids = 1000
export const nextId = () => ++ids
export const uuid = () => `5eed0000-0000-4000-8000-${nextId().toString(16).padStart(12, '0')}`

// ---------------------------------------------------------------- assets

interface Host {
  sub: string
  title: string
  tech: string[]
  /** 0 = no HTTP service. */
  status: number
  score: number
  ports?: string[]
  waf?: boolean
}

const HOSTS: Host[] = [
  { sub: '', title: 'Home', tech: ['Next.js', 'React', 'Cloudflare'], status: 200, score: 42, waf: true },
  { sub: 'www', title: 'Home', tech: ['Next.js', 'React', 'Cloudflare'], status: 200, score: 38, waf: true },
  { sub: 'api', title: 'API Documentation', tech: ['nginx:1.21.0', 'Node.js', 'Express'], status: 200, score: 81, ports: ['443/tcp', '8443/tcp'] },
  { sub: 'admin', title: 'Admin Login', tech: ['nginx:1.20.0', 'PHP:8.1', 'WordPress:6.2'], status: 401, score: 92, ports: ['22/tcp', '443/tcp'] },
  { sub: 'staging', title: 'Staging | Welcome', tech: ['Apache:2.4.49', 'PHP:7.4'], status: 200, score: 88, ports: ['22/tcp', '80/tcp', '3306/tcp'] },
  { sub: 'portal', title: 'Customer Portal', tech: ['Angular', 'Microsoft-IIS:10.0', 'ASP.NET'], status: 200, score: 67 },
  { sub: 'auth', title: 'Sign in', tech: ['Keycloak', 'Java'], status: 302, score: 71 },
  { sub: 'grafana', title: 'Grafana', tech: ['Grafana:8.3.0', 'Go'], status: 200, score: 79, ports: ['3000/tcp'] },
  { sub: 'cdn', title: '', tech: ['Amazon CloudFront', 'Amazon S3'], status: 403, score: 18, waf: true },
  { sub: 'blog', title: 'Engineering Blog', tech: ['Ghost', 'Node.js'], status: 200, score: 22 },
  { sub: 'status', title: 'System Status', tech: ['Vue.js'], status: 200, score: 12 },
  { sub: 'jenkins', title: 'Dashboard [Jenkins]', tech: ['Jenkins:2.319', 'Jetty'], status: 403, score: 84, ports: ['8080/tcp', '50000/tcp'] },
  // Long on purpose: shows how the layout copes with it.
  { sub: 'payments-gateway-internal-eu-west', title: '502 Bad Gateway', tech: ['nginx'], status: 502, score: 55 },
  { sub: 'vpn', title: '', tech: [], status: 0, score: 47, ports: ['500/udp', '4500/udp'] },
  { sub: 'mail', title: '', tech: [], status: 0, score: 26, ports: ['25/tcp', '587/tcp', '993/tcp'] },
]

const PATHS: { path: string; source: string; status: number; type: string }[] = [
  { path: '/login', source: 'katana', status: 200, type: 'text/html' },
  { path: '/search?q=test&page=1', source: 'katana', status: 200, type: 'text/html' },
  { path: '/static/app.js', source: 'katana', status: 200, type: 'application/javascript' },
  { path: '/api/v1/users?id=1', source: 'katana', status: 401, type: 'application/json' },
  { path: '/backup/', source: 'ffuf', status: 403, type: 'text/html' },
  { path: '/.git/config', source: 'ffuf', status: 200, type: 'text/plain' },
  { path: '/robots.txt', source: 'ffuf', status: 200, type: 'text/plain' },
]

export function makeAssets(ws: Row, count = HOSTS.length, age = 30 * DAY): Row[] {
  const rows: Row[] = []
  HOSTS.slice(0, count).forEach((h, i) => {
    const host = h.sub ? `${h.sub}.${ws.name}` : ws.name
    const ip = `${pick(['192.0.2', '198.51.100', '203.0.113'])}.${int(2, 250)}`
    const seen = ago(int(5, 600) * MIN)
    const common = {
      workspace: ws.name,
      org_uuid: ws.org_uuid,
      asset_value: host,
      input: host,
      host_ip: ip,
      // Every fifth host is recent, so "newly discovered" views have content.
      created_at: ago(i % 5 === 4 ? Math.min(age, 2 * DAY) : age),
      updated_at: seen,
      last_seen_at: seen,
    }
    rows.push({
      id: nextId(),
      ...common,
      asset_type: 'subdomain',
      source: 'subfinder',
      dns_records: h.waf ? [`CNAME ${ws.name.split('.')[0]}.cdn.example`, `A ${ip}`] : [`A ${ip}`],
      open_ports: h.ports ?? ['80/tcp', '443/tcp'],
      attack_surface_score: h.score,
    })
    if (!h.status) return

    const web = (p: string, source: string, status: number, type: string, kind: string): Row => ({
      id: nextId(),
      ...common,
      url: `https://${host}${p}`,
      scheme: 'https',
      method: 'GET',
      path: p,
      status_code: status,
      content_type: type,
      content_length: int(180, 96_000),
      title: kind === 'http' ? h.title : '',
      words: int(20, 4000),
      lines: int(5, 900),
      tls: pick(['TLS 1.2', 'TLS 1.3']),
      asset_type: kind,
      tech: kind === 'http' ? h.tech : [],
      time: `${int(40, 900)}ms`,
      remarks: h.score > 80 ? ['admin-panel'] : h.score > 60 ? ['production'] : [],
      source,
      dns_records: [`A ${ip}`],
      is_cdn: !!h.waf,
      is_waf: !!h.waf,
      is_cloud: h.sub === 'cdn',
    })
    rows.push(web('/', 'httpx', h.status, 'text/html', 'http'))
    if (h.status !== 200) return
    for (const p of PATHS) {
      if (rnd() > 0.35) rows.push(web(p.path, p.source, p.status, p.type, p.source === 'ffuf' ? 'content' : 'url'))
    }
  })
  return rows
}

// ---------------------------------------------------------------- findings

type VulnTemplate = [title: string, severity: string, confidence: string, sub: string, path: string, tag: string, desc: string]

const VULNS: VulnTemplate[] = [
  ['SQL Injection in user lookup', 'critical', 'Certain', 'api', '/api/v1/users?id=1', 'sqli', 'The `id` parameter is concatenated into a SQL query. A boolean-based payload changed the response, confirming the database evaluates attacker input.'],
  ['Apache 2.4.49 Path Traversal (CVE-2021-41773)', 'critical', 'Certain', 'staging', '/cgi-bin/', 'cve', 'The server runs a vulnerable Apache version that can return files from outside the document root.'],
  ['Exposed Git repository', 'high', 'Certain', 'staging', '/.git/config', 'exposure', 'The .git directory is publicly readable, which lets anyone download the source code and its history.'],
  ['Jenkins script console reachable', 'critical', 'Firm', 'jenkins', '/script', 'misconfiguration', 'The Groovy script console responds without redirecting to a login page.'],
  ['Grafana arbitrary file read (CVE-2021-43798)', 'high', 'Certain', 'grafana', '/public/plugins/alertlist/', 'cve', 'Grafana 8.3.0 allows directory traversal through plugin asset URLs.'],
  ['Reflected cross-site scripting in search', 'high', 'Firm', 'portal', '/search?q=test', 'xss', 'The `q` parameter is reflected into the page without encoding.'],
  ['Insecure direct object reference on invoices', 'high', 'Tentative', 'portal', '/invoices/1042', 'continuum', 'Changing the numeric invoice ID returned a document belonging to a different account.'],
  ['MySQL port exposed to the internet', 'high', 'Firm', 'staging', ':3306/', 'network', 'A database service accepts connections from any address.'],
  ['Open redirect after sign in', 'medium', 'Firm', 'auth', '/login?next=//other.example', 'redirect', 'The `next` parameter accepts external hosts.'],
  ['CORS policy reflects any origin', 'medium', 'Certain', 'api', '/api/v1/profile', 'misconfiguration', 'Access-Control-Allow-Origin echoes the request origin while credentials are allowed.'],
  ['WordPress user enumeration', 'medium', 'Certain', 'admin', '/wp-json/wp/v2/users', 'wordpress', 'Account names are listed by the public REST API.'],
  ['Login form has no rate limiting', 'medium', 'Tentative', 'admin', '/wp-login.php', 'continuum', 'Fifty failed sign-in attempts were accepted without a delay or lockout.'],
  ['Outdated TLS 1.0 supported', 'medium', 'Certain', 'mail', ':993/', 'ssl', 'The server still negotiates TLS 1.0.'],
  ['Missing Content-Security-Policy header', 'low', 'Certain', '', '/', 'headers', 'No Content-Security-Policy header is set.'],
  ['Cookie without Secure flag', 'low', 'Certain', 'portal', '/', 'headers', 'The session cookie can be sent over plain HTTP.'],
  ['Server version disclosed', 'low', 'Firm', 'api', '/', 'headers', 'The Server header reveals the exact nginx version.'],
  ['Directory listing enabled', 'low', 'Manual Review Required', 'staging', '/backup/', 'exposure', 'The directory index is readable.'],
  ['Technology detected: Next.js', 'info', 'Certain', 'www', '/', 'tech', 'A technology fingerprint matched.'],
  ['robots.txt found', 'info', 'Certain', 'blog', '/robots.txt', 'tech', 'A robots.txt file is present.'],
]

const TRIAGE = ['', '', 'In progress', '', '', 'Resolved', '', 'Accepted risk']

export function makeVulns(ws: Row, from = 0, to = VULNS.length): Row[] {
  return VULNS.slice(from, to).map(([title, severity, confidence, sub, p, tag, desc], i) => {
    const host = sub ? `${sub}.${ws.name}` : ws.name
    const created = ago(int(1, 28) * DAY)
    const status = TRIAGE[i % TRIAGE.length]
    return {
      id: nextId(),
      workspace: ws.name,
      org_uuid: ws.org_uuid,
      vuln_info: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      vuln_title: title,
      vuln_desc: desc,
      vuln_poc: `curl -k 'https://${host}${p}'`,
      severity,
      confidence,
      asset_type: 'url',
      asset_value: `https://${host}${p}`,
      tags: tag === 'continuum' ? ['access-control', 'continuum'] : [tag, 'nuclei'],
      detail_http_request: `GET ${p} HTTP/1.1\nHost: ${host}\nUser-Agent: Tango\nAccept: */*\n`,
      detail_http_response: `HTTP/1.1 200 OK\nServer: nginx/1.21.0\nContent-Type: text/html\n\n<html><body>Dummy response for: ${title}</body></html>`,
      raw_vuln_json: JSON.stringify({ template: tag, host, matched: p, severity }),
      triage_status: status || undefined,
      triage_owner: status ? pick(['amira', 'jonas', 'priya']) : undefined,
      triaged_at: status ? ago(int(1, 48) * HOUR) : undefined,
      created_at: created,
      updated_at: created,
      last_seen_at: ago(int(5, 600) * MIN),
    }
  })
}

// ---------------------------------------------------------------- runs, scans

export const STEPS = [
  'verify-scope', 'run-subfinder', 'run-amass', 'merge-subdomains', 'resolve-dns', 'classify-cdn', 'run-httpx', 'fingerprint-tech',
  'import-http-assets', 'run-naabu', 'run-nmap', 'import-ports', 'take-screenshots', 'run-katana', 'extract-parameters', 'run-ffuf',
  'import-content', 'run-nuclei', 'run-nuclei-cves', 'run-continuum', 'import-findings', 'score-assets', 'write-report', 'register-artifacts',
]

/** `_start` and `_dur` in `extra` drive the fake progress of an unfinished run; see `tick` in plugin.ts. */
export function makeRun(workflow: string, target: string, ws: Row, status: string, startedMs: number, extra: Row = {}): Row {
  const done: Record<string, number> = { completed: STEPS.length, failed: 17, cancelled: 9 }
  return {
    id: nextId(),
    run_uuid: uuid(),
    workflow_name: workflow,
    workflow_kind: 'flow',
    target,
    params: { target, threads: '10', profile: 'full' },
    status,
    workspace: ws.name,
    workspace_path: ws.local_path,
    org_uuid: ws.org_uuid,
    started_at: ago(startedMs),
    completed_at: status in done ? ago(Math.max(0, startedMs - 48 * MIN)) : null,
    trigger_type: 'api',
    run_group_id: nextId().toString(16),
    total_steps: STEPS.length,
    completed_steps: done[status] ?? 0,
    run_priority: 'normal',
    run_mode: 'local',
    error_message: status === 'failed' ? 'run-nuclei: connection timeout after 5 retries' : undefined,
    created_at: ago(startedMs),
    updated_at: ago(Math.min(startedMs, 10 * MIN)),
    ...extra,
  }
}

function makeScan(ws: Row, mode: string, run: Row, extra: Row = {}): Row {
  const scan: Row = {
    scan_uuid: uuid(),
    target: run.target,
    workspace: ws.name,
    org_uuid: ws.org_uuid,
    mode,
    status: run.status,
    phase: run.status === 'completed' ? 'complete' : 'discovery',
    discovery_run_uuid: run.run_uuid,
    started_at: run.started_at,
    created_at: run.created_at,
    updated_at: run.updated_at,
    completed_at: run.completed_at,
    total_phases: 6,
    completed_phases: run.status === 'completed' ? 6 : 1,
    ...extra,
  }
  run.scan_uuid = scan.scan_uuid
  return scan
}

// ---------------------------------------------------------------- workspaces and their files

export function makeWorkspace(name: string, orgUuid: string, lastRunMs: number): Row {
  const dir = `/root/tango-core/workspaces/${name}`
  return {
    id: nextId(),
    name,
    org_uuid: orgUuid,
    data_source: 'local',
    local_path: dir,
    tags: ['production'],
    last_run: ago(lastRunMs),
    run_workflow: 'general',
    state_execution_log: `${dir}/run-execution.log`,
    created_at: ago(60 * DAY),
    updated_at: ago(lastRunMs),
  }
}

/** A drawn stand-in for a page screenshot. */
function screenshotSvg(host: string, title: string): string {
  const hue = [...host].reduce((n, c) => n + c.charCodeAt(0), 0) % 360
  const cards = [100, 470, 840].map((x) => `<rect x="${x}" y="530" width="340" height="190" rx="12" fill="#fff" stroke="#d8dce3"/>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800" font-family="sans-serif">
<rect width="1280" height="800" fill="#f5f6f8"/>
<rect width="1280" height="72" fill="hsl(${hue} 45% 32%)"/>
<text x="40" y="46" font-size="24" fill="#fff">${host}</text>
<text x="640" y="260" font-size="46" text-anchor="middle" fill="#222">${title || host}</text>
<rect x="440" y="310" width="400" height="18" rx="9" fill="#cfd4dc"/>
<rect x="540" y="400" width="200" height="54" rx="8" fill="hsl(${hue} 55% 45%)"/>
${cards.join('')}
</svg>`
}

export interface MockFile {
  content: string
  type: string
  kind: string
  modified: string
}

export function workspaceFiles(ws: Row, assets: Row[], vulns: Row[]): Map<string, MockFile> {
  const files = new Map<string, MockFile>()
  const add = (p: string, content: string, type = 'text/plain', kind = 'text') =>
    files.set(p, { content, type, kind, modified: ws.updated_at })
  const lines = (list: string[]) => list.join('\n') + '\n'

  const hosts = assets.filter((a) => a.asset_type === 'subdomain')
  const web = assets.filter((a) => a.asset_type === 'http')
  add('subdomain/subdomains.txt', lines(hosts.map((a) => a.asset_value)))
  add('probing/dns.txt', lines(hosts.map((a) => `${a.asset_value} ${a.host_ip}`)))
  add('fingerprint/httpx.jsonl', lines(web.map((a) => JSON.stringify({ url: a.url, status_code: a.status_code, title: a.title, tech: a.tech }))))
  add('vuln/nuclei.jsonl', lines(vulns.map((v) => v.raw_vuln_json)))
  add(
    'report/summary.md',
    `# Assessment summary: ${ws.name}\n\n- Hosts: ${hosts.length}\n- Findings: ${vulns.length}\n\n| Finding | Severity |\n|---|---|\n` +
      lines(vulns.map((v) => `| ${v.vuln_title} | ${v.severity} |`)),
    'text/markdown',
  )
  add('run-execution.log', lines(STEPS.map((s) => `[INFO] step ${s} completed`)))
  for (const a of web) add(`screenshot/${a.asset_value}.png`, screenshotSvg(a.asset_value, a.title), 'image/svg+xml', 'image')
  return files
}

// ---------------------------------------------------------------- read from the repo: workflows, profiles, docs

function readYaml(dir: string): { file: string; text: string; doc: Row }[] {
  const abs = path.join(REPO, dir)
  if (!fs.existsSync(abs)) return []
  return fs
    .readdirSync(abs)
    .filter((f) => f.endsWith('.yaml'))
    .flatMap((f) => {
      const text = fs.readFileSync(path.join(abs, f), 'utf8')
      try {
        return [{ file: `${dir}/${f}`, text, doc: (yaml.load(text) ?? {}) as Row }]
      } catch {
        return []
      }
    })
}

const loadWorkflows = (): Row[] =>
  [...readYaml('platform/tango-workflow'), ...readYaml('platform/tango-workflow/common')].map(({ file, text, doc }) => {
    const params: Row[] = Array.isArray(doc.params) ? doc.params : []
    const tags: string[] = Array.isArray(doc.tags) ? doc.tags : String(doc.tags ?? '').split(',')
    return {
      name: String(doc.name ?? path.basename(file, '.yaml')),
      kind: doc.kind === 'flow' ? 'flow' : 'module',
      description: String(doc.description ?? ''),
      tags: tags.map((t) => String(t).trim()).filter(Boolean),
      file_path: file,
      params,
      required_params: params.filter((p) => p?.required).map((p) => p.name),
      step_count: Array.isArray(doc.steps) ? doc.steps.length : 0,
      module_count: Array.isArray(doc.modules) ? doc.modules.length : 0,
      checksum: 'mock',
      indexed_at: ago(DAY),
      _yaml: text,
    }
  })

const loadProfiles = (): Row[] =>
  readYaml('platform/tango-profiles').map(({ doc }) => ({
    name: doc.name,
    description: doc.description ?? '',
    default: doc.name === 'full',
    threads: String(doc.threads ?? ''),
    flow_concurrency: String(doc.flowConcurrency ?? ''),
    concurrency: String(doc.concurrency ?? ''),
    full_capabilities: String(doc.fullCapabilities) === 'true',
    reduced_scope: String(doc.reducedScope) === 'true',
    delta_mode: String(doc.deltaMode) === 'true',
    evasive_mode: String(doc.evasiveMode) === 'true',
  }))

function loadDocs(): Row {
  const file = path.join(REPO, 'pkg/product/docs_default.json')
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) as Row
  return { product: { name: 'Threatless Surface', tagline: '', summary: '' }, team: { name: '', members: [] }, sections: [] }
}

// ---------------------------------------------------------------- everything together

export function createDb() {
  const northstar = makeWorkspace('northstarlabs.example', NORTHSTAR, 2 * HOUR)
  const orbit = makeWorkspace('orbitpay.example', NORTHSTAR, 5 * MIN)
  const halcyon = makeWorkspace('halcyonbank.example', HALCYON, 26 * HOUR)
  const meridian = makeWorkspace('meridianhealth.example', DEFAULT_ORG, 4 * DAY)

  const completed = makeRun('general', northstar.name, northstar, 'completed', 3 * HOUR)
  // Takes 35 minutes, so a scan is in progress for a good while after start-up.
  const running = makeRun('general', orbit.name, orbit, 'running', 5 * MIN, { _start: Date.now() - 5 * MIN, _dur: 35 * MIN })
  const nightly = makeRun('general', halcyon.name, halcyon, 'completed', 27 * HOUR, { trigger_type: 'cron', trigger_name: 'nightly-halcyon' })
  const discovery = makeRun('domain-lite', meridian.name, meridian, 'completed', 4 * DAY)
  const deep = makeRun('url', `admin.${northstar.name}`, northstar, 'completed', 2 * DAY)
  const failed = makeRun('general', northstar.name, northstar, 'failed', 9 * DAY)
  const cancelled = makeRun('general', halcyon.name, halcyon, 'cancelled', 12 * DAY)
  const runs = [running, completed, nightly, deep, discovery, failed, cancelled]

  const scans = [
    makeScan(northstar, 'autopilot', completed),
    makeScan(orbit, 'autopilot', running),
    makeScan(halcyon, 'autopilot', nightly),
    // Discovery done, nothing scoped yet: shows as "Awaiting scope review".
    makeScan(meridian, 'guided', discovery, { status: 'awaiting_input', phase: 'scoping', completed_at: null }),
    makeScan(northstar, 'guided', deep, {
      discovery_run_uuid: '',
      deep_scan_run_uuid: deep.run_uuid,
      deep_scan_targets: [deep.target],
      settings: { kind: 'deep_scan' },
    }),
    makeScan(northstar, 'autopilot', failed),
    makeScan(halcyon, 'autopilot', cancelled),
  ]

  // A long domain list, to exercise menus and tables that hold many entries.
  const extra = ['app', 'cards', 'careers', 'business', 'loans', 'markets', 'mortgages', 'partners', 'payments', 'support', 'wealth'].map((name, i) => {
    const ws = makeWorkspace(`halcyon-${name}.example`, HALCYON, (5 + i) * DAY)
    const run = makeRun('general', ws.name, ws, 'completed', (5 + i) * DAY)
    runs.push(run)
    scans.push(makeScan(ws, 'autopilot', run))
    ws.tags = [['production'], ['staging'], ['production', 'pci'], ['internal']][i % 4]
    return ws
  })
  // Sizes that differ from each other, so sorting and filtering have something to show.
  // Two stay empty for "Hide zero assets".
  const SIZES = [12, 3, 9, 0, 15, 6, 1, 11, 0, 7, 4]
  const SPANS = [[0, 6], [8, 9], [2, 14], [0, 0], [0, 18], [10, 13], [5, 6], [1, 9], [0, 0], [12, 18], [3, 5]]

  const user = (username: string, role: string, status: string, lastLogin: number | null): Row => ({
    uuid: uuid(),
    email: `${username}@threatless.example`,
    username,
    role,
    org_uuid: DEFAULT_ORG,
    status,
    must_change_password: false,
    last_login_at: lastLogin === null ? null : ago(lastLogin),
    created_at: ago(int(40, 200) * DAY),
    updated_at: ago(int(1, 30) * DAY),
  })
  const users = [
    user('amira', 'super_admin', 'active', 3 * HOUR),
    user('jonas', 'admin', 'active', DAY),
    user('priya', 'analyst', 'active', 5 * HOUR),
    user('tomas', 'viewer', 'active', 12 * DAY),
    user('contractor', 'viewer', 'disabled', null),
  ]

  const ACTIONS = ['user.created', 'deep_scan.started', 'vulnerability.triaged', 'api_key.created', 'asset.triaged', 'user.updated', 'report.created', 'plan.updated']
  const auditLogs: Row[] = Array.from({ length: 60 }, (_, i) => {
    const by = pick(users)
    const failed = i % 11 === 7
    const action = failed ? 'user.login_failed' : pick(ACTIONS)
    return {
      id: 60 - i,
      user_uuid: by.uuid,
      user_email: by.email,
      user_role: by.role,
      action,
      resource_type: action.split('.')[0],
      resource_id: uuid(),
      details: failed ? '{"reason":"wrong_password"}' : '',
      ip_address: `203.0.113.${int(2, 250)}`,
      result: failed ? 'failed' : 'ok',
      created_at: ago(i * 3 * HOUR + int(0, 90) * MIN),
    }
  })

  // After the audit log, so only the main users appear in it.
  users.push(
    ...['adele', 'bruno', 'carmen', 'dmitri', 'elif', 'farah', 'goran', 'hana', 'ivan', 'jia', 'kofi', 'lena', 'mateo', 'nadia', 'oscar', 'petra', 'quinn', 'rafael', 'sofia'].map(
      (name, i) => user(name, i % 3 ? 'viewer' : 'analyst', i % 8 === 5 ? 'disabled' : 'active', i % 6 === 4 ? null : (i + 1) * 9 * HOUR),
    ),
  )

  const TOPICS = ['run.completed', 'run.started', 'asset.discovered', 'step.completed', 'schedule.triggered', 'run.failed']
  const eventLogs: Row[] = Array.from({ length: 80 }, (_, i) => {
    const topic = TOPICS[i % TOPICS.length]
    const run = pick(runs)
    const isError = topic === 'run.failed'
    return {
      id: 80 - i,
      topic,
      event_id: uuid(),
      name: `${run.workflow_name}-${topic.split('.')[1]}`,
      source: pick(['executor', 'scheduler', 'api']),
      data_type: topic.split('.')[0],
      data: JSON.stringify({ target: run.target, run: run.run_uuid }),
      workspace: run.workspace,
      run_id: run.run_uuid,
      workflow_name: run.workflow_name,
      processed: !isError,
      processed_at: isError ? null : ago(i * 25 * MIN),
      error: isError ? 'connection timeout after 5 retries' : '',
      created_at: ago(i * 25 * MIN + MIN),
    }
  })

  const org = (id: string, name: string, description: string, tags: string[], days: number): Row => ({
    uuid: id,
    name,
    description,
    tags,
    is_default: id === DEFAULT_ORG,
    created_at: ago(days * DAY),
    updated_at: ago(2 * DAY),
  })
  const schedule = (name: string, workflow: string, target: string, cron: string, enabled: boolean): Row => ({
    id: uuid(),
    name,
    workflow_name: workflow,
    trigger_name: name,
    trigger_type: 'cron',
    schedule: cron,
    input_config: { target },
    is_enabled: enabled,
    last_run: ago(int(2, 40) * HOUR),
    next_run: ago(-int(2, 40) * HOUR),
    run_count: int(3, 60),
    created_at: ago(50 * DAY),
    updated_at: ago(3 * DAY),
  })
  const apiKey = (name: string, permission: string, revoked = false): Row => ({
    uuid: uuid(),
    name,
    key_prefix: `demo_${int(1000, 9999)}`,
    permission,
    org_uuid: DEFAULT_ORG,
    is_revoked: revoked,
    expires_at: ago(-90 * DAY),
    last_used_at: revoked ? null : ago(int(1, 50) * HOUR),
    created_at: ago(30 * DAY),
  })
  const authProfile = (name: string, type: string, host: string, role: string, auto: boolean, enabled = true): Row => ({
    id: nextId(),
    name,
    org_uuid: DEFAULT_ORG,
    auth_type: type,
    target_domains: [host],
    tags: [`role:${role}`, `endpoint:https://${host}/me`],
    is_enabled: enabled,
    auto_approved: auto,
    created_at: ago(20 * DAY),
    updated_at: ago(DAY),
  })
  const report = (title: string, type: string, ws: Row): Row => ({
    id: nextId(),
    uuid: uuid(),
    org_uuid: ws.org_uuid,
    title,
    report_type: type,
    format: 'pdf',
    workspace: ws.name,
    scan_uuid: '',
    generated_by_uuid: users[0].uuid,
    file_path: '',
    size_bytes: int(80_000, 900_000),
    created_at: ago(int(1, 20) * DAY),
  })
  const fn = (name: string, description: string, return_type: string, example: string, tag: string): Row => ({
    name,
    description,
    return_type,
    example,
    tags: [tag],
  })
  const binary = (desc: string, tag: string, installed: boolean, name: string): Row => ({
    desc,
    tags: [tag],
    version: '1.0.0',
    installed,
    path: installed ? `/usr/local/bin/${name}` : undefined,
  })

  const plan: Row = {
    id: 1,
    org_uuid: DEFAULT_ORG,
    plan_name: 'Growth',
    max_domains: 10,
    max_subdomains: 500,
    max_deep_scans_per_month: 20,
    deep_scans_used: 7,
    current_period_start: ago(11 * DAY),
    max_users: 25,
    max_api_keys: 10,
  }
  // Made-up people, and a publishing history in which the team grew.
  const docsContent = loadDocs()
  const docsTeam = [
    ['Maya Chen', 'Founder and CEO'],
    ['Omar Haddad', 'Backend and workflow engine'],
    ['Lucia Romero', 'Security research'],
    ['Tomas Novak', 'Frontend and design'],
    ['Aisha Bello', 'Cloud infrastructure'],
  ].map(([name, role], i) => ({ id: `member-${i + 1}`, name, role, email: `${name.split(' ')[0].toLowerCase()}@example.com` }))
  const docsVersion = (members: number): Row => ({ ...docsContent, team: { name: 'Core team', members: docsTeam.slice(0, members) } })
  const docsRevisions: Row[] = [
    ['Added cloud infrastructure lead', 5, 2 * DAY],
    ['Updated the feature list', 4, 9 * DAY],
    ['New architecture diagram', 4, 16 * DAY],
    ['', 3, 30 * DAY],
    ['Rewrote the problem section', 2, 41 * DAY],
    ['First version', 2, 55 * DAY],
  ].map(([note, members, age], i, all) => ({
    id: 9000 + i,
    version: all.length - i,
    status: 'published',
    note,
    author_email: users[i % 2].email,
    created_at: ago(age as number),
    _content: docsVersion(members as number),
  }))
  const docsSettings: Row = {
    enabled: true,
    start_at: ago(5 * DAY),
    end_at: ago(-30 * DAY),
    show_live_stats: true,
    updated_by_email: users[0].email,
    updated_at: ago(DAY),
  }
  const binaries: Record<string, Row> = {
    subfinder: binary('Passive subdomain discovery', 'recon', true, 'subfinder'),
    httpx: binary('HTTP probing toolkit', 'http', true, 'httpx'),
    nuclei: binary('Template based vulnerability scanner', 'vuln', true, 'nuclei'),
    naabu: binary('Fast port scanner', 'network', true, 'naabu'),
    katana: binary('Web crawler', 'recon', false, 'katana'),
    ffuf: binary('Web fuzzer', 'content', true, 'ffuf'),
    trivy: binary('Repository scanner', 'sast', false, 'trivy'),
  }

  return {
    orgs: [
      org(DEFAULT_ORG, 'default', 'Default organisation', [], 200),
      org(NORTHSTAR, 'Northstar Labs', 'Payments and developer tools', ['customer'], 60),
      org(HALCYON, 'Halcyon Bank', 'Retail banking', ['customer', 'finance'], 45),
    ],
    workspaces: [northstar, orbit, halcyon, meridian, ...extra],
    assets: [
      ...makeAssets(northstar), ...makeAssets(orbit, 8), ...makeAssets(halcyon, 12), ...makeAssets(meridian, 6, 3 * DAY),
      ...extra.flatMap((ws, i) => makeAssets(ws, SIZES[i], (5 + i) * DAY)),
    ],
    vulns: [
      ...makeVulns(northstar), ...makeVulns(orbit, 8, 13), ...makeVulns(halcyon, 2, 18), ...makeVulns(meridian, 13, 17),
      ...extra.flatMap((ws, i) => makeVulns(ws, ...(SPANS[i] as [number, number]))),
    ],
    runs,
    scans,
    users,
    auditLogs,
    eventLogs,
    schedules: [
      schedule('nightly-halcyon', 'general', halcyon.name, '0 2 * * *', true),
      schedule('weekly-northstar', 'domain-extensive', northstar.name, '0 4 * * 1', true),
      schedule('orbit-quick-check', 'domain-lite', orbit.name, '*/30 * * * *', false),
    ],
    apiKeys: [apiKey('CI pipeline', 'scan'), apiKey('SIEM export', 'read'), apiKey('Old integration', 'read', true)],
    authProfiles: [
      authProfile('Admin console session', 'cookie', `admin.${northstar.name}`, 'Administrator', true),
      authProfile('Public API token', 'bearer', `api.${northstar.name}`, 'Standard user', false),
      authProfile('Staging basic auth', 'basic', `staging.${halcyon.name}`, 'Tester', false, false),
    ],
    reports: [
      report('Northstar Labs quarterly report', 'organisation', northstar),
      report('Halcyon Bank assessment', 'assessment', halcyon),
    ],
    plan,
    workflows: loadWorkflows(),
    profiles: loadProfiles(),
    docs: { content: docsRevisions[0]._content, settings: docsSettings, draft: null as Row | null, revisions: docsRevisions },
    functions: [
      fn('file_exists(path)', 'Check if a file exists', 'bool', "file_exists('/tmp/test.txt')", 'file'),
      fn('file_length(path)', 'Count the lines in a file', 'int', "file_length('/tmp/test.txt')", 'file'),
      fn('trim(str)', 'Trim whitespace', 'string', "trim('  hello  ')", 'string'),
      fn('log_info(message)', 'Log a message with an [INFO] prefix', 'void', "log_info('Scan completed')", 'logging'),
      fn('http_get(url)', 'HTTP GET request with a structured response', 'object', "http_get('https://example.com')", 'http'),
      fn('nmap_to_jsonl(input, output)', 'Convert nmap output to JSONL', 'bool', "nmap_to_jsonl('scan.xml', 'out.jsonl')", 'scanning'),
      fn('db_import_sarif(workspace, path)', 'Import findings from a SARIF file', 'int', "db_import_sarif('example.com', 'out.sarif')", 'database'),
    ],
    binaries,
    settingsYaml:
      '# Dummy settings served by the mock API\nbase_folder: /root/tango-core\nserver:\n  host: 0.0.0.0\n  port: 8002\n  max_concurrent_runs: 2\ndatabase:\n  db_engine: sqlite\n',
  }
}

export type Db = ReturnType<typeof createDb>
