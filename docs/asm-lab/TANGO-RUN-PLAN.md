# Bounded Tango validation: discovery, web scanners and stored results

The target is `lab.threatless.cloud`. Use [PLAYGROUND-MAP.md](PLAYGROUND-MAP.md) for exact applications, endpoints, parameters and expected positive/negative behavior. This plan runs the actual universal workflow's useful modules in small batches; it avoids one long full-default scan. **Live outcomes remain NOT RUN.** The controller starts the environment; it does not automatically launch Tango.

## 1. Bring up and independently verify the baseline

Follow [SETUP-GUIDE.md](SETUP-GUIDE.md) for first installation and future handoff, and [README.md](README.md) for deployment details. On an allowed external scanner, use a sanitized lab configuration:

```bash
python3 -B labctl.py verify --scenario baseline --output readiness-baseline.json
```

Readiness must include actual application responses and vulnerability effects, plus `public_tls_trust.verified=true`; the verifier's exit code does not cover that field. Use the explicit trust assertion in setup step8. It does not validate Tango. Save the expected inventory and web-case manifest separately from scanner inputs, image digests, source revision, tool versions and template revisions. Do not copy runtime secrets into evidence.

The normal domain input is valid: a nested domain target does not need to be a registered apex. `shop.lab.threatless.cloud` and its siblings are its in-scope assets. Only the child zone and owned IPv4/ports belong to the experiment; `app.threatless.cloud`, sibling company domains and provider address ranges do not.

## 2. Set scanner paths once

Run these commands on the scanner with the lab bundle and the release candidate's workflow checkout. Replace all three example paths with real absolute paths. Named production modules may also be used if they resolve to the exact candidate version.

```bash
LAB_BUNDLE=/absolute/path/to/threatless-asm-lab
LAB_WORKFLOWS=/absolute/path/to/tango/platform/tango-workflow
LAB_RUNS=/absolute/path/to/tango-lab-runs
LAB_SPACE=lab-baseline-A
LAB_OUTPUT="$LAB_RUNS/$LAB_SPACE"
LAB_BATCHES="$LAB_RUNS/batches-baseline-A"
cd "$LAB_BUNDLE"
python3 -B -c 'import labctl; labctl.render(labctl.config(), "baseline")'
```

The scanner-local render supplies short wordlists and `.runtime/tango-params.candidate.json` with scanner-local absolute paths. CLI `-p` parameters override the file. `-S` explicitly isolates the database/workspace name; `-W` controls its parent directory. Tango module paths are accepted directly, and repeated `-m` flags execute modules sequentially.

Verify that the supplied selective profiles still describe this workflow checkout before treating them as current universal-branch coverage:

```bash
python3 - "$LAB_WORKFLOWS" "$LAB_BUNDLE" <<'PY'
from pathlib import Path
import hashlib, json, sys
source_root = Path(sys.argv[1]).resolve().parent.parent
for file in sorted((Path(sys.argv[2]) / "profiles").glob("*-provenance.json")):
    record = json.loads(file.read_text())
    actual = hashlib.sha256((source_root / record["source"]).read_bytes()).hexdigest()
    if actual != record["source_sha256"]:
        raise SystemExit("Profile source changed; review/rebuild its selected copy: " + file.name)
    print(file.name + ": source digest matches")
PY
```

Both recorded source digests matched this checkout during the 2026-10-12 documentation audit. This check does not declare live scan success.

First validate selected modules and inspect a dry-run:

```bash
tango workflow validate "$LAB_WORKFLOWS/common/tango-probe-dns.yaml"
tango workflow validate "$LAB_WORKFLOWS/common/tango-recon-spider.yaml"
tango run -m "$LAB_WORKFLOWS/common/tango-probe-dns.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 5m --dry-run
```

Inspect actual target scope, wordlists, port lists and subprocess commands. Candidate port lists are HTTP80/8088/8089/18080, HTTPS443/8443/9443 and TCP53/80/443/2525/6379/8088/8089/8443/9443/18080/50051. Do not scan all65535 ports on the shared Dokploy IP. Port8089 is intentionally closed in baseline.

## 3. Run A: domain-only discovery and endpoint mapping

Use an empty output directory for an independent discovery benchmark. The initial file below contains the **apex only**; it supplies no subdomain answer key. Passive sources may be sparse for a fresh child zone.

```bash
mkdir -p "$LAB_OUTPUT/subdomain"
printf '%s\n' lab.threatless.cloud > "$LAB_OUTPUT/subdomain/subdomain-$LAB_SPACE.txt"

tango run -m "$LAB_WORKFLOWS/common/tango-enum-subdomain.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 2m

tango run \
  -m "$LAB_WORKFLOWS/common/tango-probe-dns.yaml" \
  -m "$LAB_BUNDLE/profiles/tango-lab-metadata-discovery.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-probe-dns.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-http-fp.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-meta-discovery.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-spider.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-js-api.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-recursive.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-http-fp.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-spider.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-js-api.yaml" \
  -m "$LAB_WORKFLOWS/common/tango-recon-recursive.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 12m \
  -p spiderPrallel=4 -p spiderThreads=2 -p crawlingTime=15s \
  -p spiderTimeout=1m -p spitolasCrawlingTime=15s -p spitolasTimeout=1m \
  -p spitolasConcurrency=4 -p spitolasMaxPerHost=4
```

Two enrichment passes expose the JS→integration A→integration B relationship instead of assuming one extraction pass completes recursion. Preserve each module's raw results and execution state before later passes overwrite aggregate files. The 12-minute ceiling bounds the run; it is not a promise every branch will finish. Mark unfinished steps explicitly.

The supplied [CSP/SRV lab profile](profiles/tango-lab-metadata-discovery.yaml) runs the corresponding original deep-enumeration steps without external/AI/analytics work. Its [provenance](profiles/metadata-discovery-provenance.json) records the source digest and selected steps. It merges only CSP/SRV outputs so stale excluded-source files cannot contribute. The command above repeats DNS/HTTP producers after these additions. Never add a hidden expected hostname manually and count it as discovered.

Expected endpoint evidence includes the catalog chain, relative JS-only internal API path, query-bearing vulnerable and safe routes, source map and API schemas. Confirm them in produced links and JS/API output, not by reading only the answer key. If a producer misses an input, record its failure; continue a separately labelled seeded consumer test only to isolate scanner behavior.

Once root HTTP and crawl outputs exist, select small consumer batches **from those produced files**:

```bash
python3 -B select_web_inputs.py --output "$LAB_OUTPUT" \
  --domain lab.threatless.cloud --dest "$LAB_BATCHES"
```

Read `selection-report.json`: empty batches and missing hosts are unfinished discovery, not clean results. The selector reads actual HTTP/crawl records and retains file/line provenance; it does not read expected inventory or the case manifest. It rejects other domains and non-lab ports. Every detector command below should first be repeated with `--dry-run` against the actual candidate.

## 4. Run B: hidden parameters and content discovery

Arjun's workflow input is the root HTTP list. The selected params file includes the actual discovered `params` root and a clean root, making the test short and deliberate:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-recon-url-intelligence.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 4m \
  -p "httpFile=$LAB_BATCHES/roots-params.txt" -p arjunMaxHosts=2 -p arjunThreads=2

tango run -m "$LAB_WORKFLOWS/common/tango-scan-content.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 4m \
  -p "httpFile=$LAB_BATCHES/roots-content.txt" \
  -p deparosParallel=2 -p deparosThreads=4 -p deparosMaxPerHost=4 \
  -p deparosMaxtime=1m -p deparosTimeout=2m -p ffufTimeout=1m -p ffufParallel=2
```

Require hidden `debug` and `format` in Arjun output; ordinary URL parameters belong in gf/unfurl outputs. Content discovery runs **both Continuum and ffuf** with the current preconditions, despite the fallback comment. The focused content pass selects observed `vuln`, `staging`, `backup`, `clean` and `soft404` roots. With five hosts and both tools, the four-minute outer ceiling may leave work unfinished; reduce to a selected positive/control pair for a routine regression batch. Do not invent missing URLs.

Then run exposed-assets on the selected observed roots:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-recon-exposed-assets.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 3m \
  -p "httpFile=$LAB_BATCHES/roots-nuclei.txt"
```

Required proof: real dotenv/Git configuration/source-map content. A generic HTTP200 missing page is a false-positive control. Keep source-map crawl URLs available because that branch uses previously found JavaScript.

## 5. Run C: Nuclei and Continuum separately

The supplied `nuclei/` set contains 13 original lab behavior templates. Its exact IDs are in [the playground map](PLAYGROUND-MAP.md#4-nuclei-and-continuum-are-separate-acceptance-tracks). These deterministic cases test real behavior and Tango ingestion. For the separate official-template track, `python3 nuclei/fetch_upstream.py` fetches selected templates at a pinned upstream revision with checksums/license information. Save that manifest; report custom and upstream results separately.

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-scan-vuln.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 4m \
  -p "httpFile=$LAB_BATCHES/roots-nuclei.txt" \
  -p "nucleiTemplateConfig=$LAB_BUNDLE/nuclei" \
  -p nucleiThreads=2 -p nucleiTimeout=3m \
  -p 'extraNuclei=-rl 10 -timeout 5 -retries 0 -ni -duc'

tango run -m "$LAB_WORKFLOWS/common/tango-scan-vuln-thorough.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --threads-hold 2 --timeout 4m \
  -p "httpFile=$LAB_BATCHES/roots-continuum.txt" \
  -p continuumParallel=2 -p continuumConcurrency=4 -p continuumMaxPerHost=4 \
  -p continuumScanningMaxDuration=2m -p continuumTimeout=3m
```

The second command runs **Continuum**, not a deeper Nuclei pass. Require its actual finding module/endpoint/parameter and wrapped JSONL→normalized→database proof. A two-minute per-host duration tests the short baseline; timed-out/unfinished detector families remain explicit.

For Nuclei, `httpFile` bounds the main scan. The technology-matched step independently reads `fingerprint/tech-tags-$LAB_SPACE.txt` and can include other discovered hosts. Its subprocess also has a separate hardcoded timeout. Review that file and the dry-run when calculating the batch scope and budget; the outer four-minute ceiling remains the bound for the whole module. Do not interpret an `httpFile` override as restricting every Nuclei phase.

Score the actual custom Nuclei artifact before the official pass overwrites the same output file:

```bash
python3 -B score_nuclei.py --domain lab.threatless.cloud \
  --results "$LAB_OUTPUT/vulnscan/nuclei-jsonl-$LAB_SPACE.txt" \
  --output "$LAB_RUNS/nuclei-custom-score.json"
cp "$LAB_OUTPUT/vulnscan/nuclei-jsonl-$LAB_SPACE.txt" "$LAB_RUNS/nuclei-custom-results.jsonl"
```

Missing findings remain unconfirmed, and matches on safe/clean/soft404 controls are flagged. This artifact score does not certify tool execution, database import or the final report. The baseline expects 16 exact custom template/host cases, including three informational discoveries; changed state expects 14.

Run the official-template track separately after fetching; the default destination is outside the custom template directory:

```bash
python3 nuclei/fetch_upstream.py
tango run -m "$LAB_WORKFLOWS/common/tango-scan-vuln.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 4m \
  -p "httpFile=$LAB_BATCHES/roots-nuclei.txt" \
  -p "nucleiTemplateConfig=$LAB_BUNDLE/.runtime/nuclei-upstream" \
  -p nucleiThreads=2 -p nucleiTimeout=3m

python3 -B score_nuclei.py --domain lab.threatless.cloud --suite upstream \
  --results "$LAB_OUTPUT/vulnscan/nuclei-jsonl-$LAB_SPACE.txt" \
  --output "$LAB_RUNS/nuclei-upstream-score.json"
```

## 6. Run D: dedicated scanners in small case groups

Use the produced linked positive **and safe** endpoints. Limits refer to selected inputs, not the total training-app challenge count.

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-scan-xss.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 4m \
  -p "linkFile=$LAB_BATCHES/links-xss.txt" -p xssUrlLimit=6 -p xssThreads=2 -p xssTimeout=3m

tango run -m "$LAB_WORKFLOWS/common/tango-scan-injection.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 8m \
  -p "httpFile=$LAB_BATCHES/roots-injection.txt" \
  -p "linkFile=$LAB_BATCHES/links-injection.txt" \
  -p injectionUrlLimit=6 -p injectionThreads=2 -p injectionTimeout=2m

tango run -m "$LAB_BUNDLE/profiles/tango-lab-access-bypass.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 3m \
  -p "httpFingerprintJsonFile=$LAB_BATCHES/selected403-fingerprint.jsonl"
```

Injection produces **four separate** CRLF/LFI/SSTI/CMDi branch results. Several tools scan each candidate; six cases can still take minutes. Their per-URL limits are partly hardcoded, so the outer timeout is essential. The access profile preserves original 403 scanning/parsing/import steps and excludes smuggling/cache branches; its provenance file identifies the source copy. Verify protected content independently before accepting a bypass finding.

Ghauri and Nuclei DAST share the production modern-vulns module. Isolate its intended input to observed SQLi URLs and a small query-bearing HTTP list:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-scan-modern-vulns.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 6m \
  -p "linkFile=$LAB_BATCHES/links-sqli.txt" \
  -p "httpFile=$LAB_BATCHES/links-sqli.txt" \
  -p sqliUrlLimit=4 -p modernThreads=2 -p modernTimeout=2m
```

Require MariaDB SQLi differential proof and a safe bound-query negative. The DAST command currently does not pass `nucleiTemplateConfig`/`extraNuclei`, and full mode can also invoke fray. For strict one-tool timing, use separate recorded module copies containing that tool's extraction/scan/conversion/import steps; do not claim that template parameters bounded an unchanged DAST command. Record loaded DAST template IDs.

Redirect and SSRF consumers use `links-redirect.txt` and `links-ssrf.txt` via `-p linkFile=...`. Their small limits are `redirectUrlLimit=4`, `redirectTimeout=2m`, `ssrfUrlLimit=4`, `ssrfTimeout=2m`, with outer ceilings of 3m. SSRF requires a genuine Interactsh client/session/poll result for the dedicated Tango module; the local receiver proves target SSRF separately. The current redirect workflow hardcodes `evil.tango-canary.com` in some payloads/matching and follows redirects. A `canaryDomain` parameter alone does not replace those occurrences: inspect the rendered policy, or use a labelled copy with the owned callback substituted consistently before executing that branch. The custom Nuclei redirect case already uses the owned canary.

## 7. Service, screenshots and basic posture

Run selected HTTP-fingerprint/CMS/security-header/screenshot/API-deep modules using observed roots, with small host/input caps and outer time ceilings. Existing gRPC/WebSocket/SMTP/TLS targets require no new infrastructure; their protocol checks are supplemental to the core web cases.

For active ports, use only the candidate owned IPv4 and exact port set. The seeded `owned-ip.txt` is a labelled **network-consumer isolation** test; after the producer passes, repeat using its observed IP list intersected with the owned permission list. A closed candidate is not a service. If the scanner rejects/skips its exact comma-list input, record that contract failure rather than widening to all ports.

Use `tango-scan-service` only after actual port/service records exist. Require Redis PING/service evidence and correct association with the single physical IP. Compare trusted443/8443 to deliberately bad9443, and CRS blocking to a benign request.

The bounded network-consumer command uses the already permitted owned IP file. Review it with `--dry-run`, then repeat it without that flag:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-probe-port.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 4m --dry-run \
  -p "ipFile=$LAB_BUNDLE/.runtime/owned-ip.txt"

tango run -m "$LAB_WORKFLOWS/common/tango-scan-service.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 4m

python3 -B score_discovery.py --tango-output "$LAB_OUTPUT" \
  --expected "$LAB_BUNDLE/.runtime/expected-inventory.json" \
  --save "$LAB_RUNS/discovery-score.json"
```

The private expected file is used only for scoring. This command does not declare that the exact-port input contract already passes; missing port evidence remains a failed/unrun layer to fix in Tango. Keep the permitted port set unchanged.

## 8. Acceptance report and handoff

After the selected producer/scanner/import steps, explicitly generate the report; standalone module runs do not automatically append the universal flow's aggregation phase:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-aggregate-report.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 2m
```

Inspect `$LAB_OUTPUT/scan-summary-$LAB_SPACE.md` and `$LAB_OUTPUT/security-report-$LAB_SPACE.md` alongside the database records and raw case scores. Report generation alone is not evidence that each scanner ran.

Suggested first-day sequence is mapping plus selected Nuclei/parameters/content, then deeper batches while fixing failures. Once the baseline is established, routine development runs only the affected batch. A 5–10-minute focused batch is a budget target, not a measured promise; the complete initial validation is several batches and should not be represented as a single five-minute scan.

For each case retain this evidence chain:

| Layer | Required record |
| --- | --- |
| Target ready | Independent response/effect and positive/safe behavior |
| Discovered | Actual produced host/URL/query key, source file and line |
| Executed | Tool/version, resolved command, input digest, start/end/status |
| Detected | Raw evidence, template/module, endpoint, parameter and proof |
| Stored | Normalized record, import result, database ID |
| Reported | Final report entry and stable host/service/endpoint identity |

Use PASS/FAIL/NOT RUN/UNAVAILABLE per layer. Excluded cloud/CDN/ASN/IPv6/vhost/wildcard and difficult proxy cases do not enter the required denominator. Do not mark a safe route clean when its detector did not run. The raw discovery scorer checks hosts/services, not detector, database or report truth.

After baseline, repeat unchanged, apply `labctl scenario changed`, allow DNS TTL expiry, verify the changed target, then rerun relevant producers and consumers. Keep the dedicated `LAB_SPACE` stable for database history, but use a fresh `LAB_RUNS` parent for each independent observation and update `LAB_OUTPUT`/`LAB_BATCHES` accordingly. Regenerate selected inputs from that observation. This prevents old append-only DNS/HTTP findings from making a retired asset appear freshly discovered. Preserve previous output directories as evidence, and use the correct `--scenario changed` when scoring Nuclei and the changed expected inventory for discovery scoring. Expect exactly the added/retired hostname, Redis closure, port8089 opening, title change and staging dotenv fix. Restore baseline and verify again. Interrupted scans must not produce false removal/fix events.

Setup step9 gives the exact scanner-local changed/restored rendering commands. On the scanner, preserve the baseline answer key, then use `python3 -B -c 'import labctl; labctl.render(labctl.config(), "changed")'` before changed scoring. This changes only local expectations and rendered files; the VPS switch is a separate command. Restore with the same call using `"baseline"`. Pass the matching inventory to `score_discovery.py`; never feed it into discovery.

The aggregate module's database-diff steps run only in `continuous` mode. After an unchanged/changed/restored observation has finished its selected full-mode producers and scanners, invoke aggregation separately with that override:

```bash
tango run -m "$LAB_WORKFLOWS/common/tango-aggregate-report.yaml" \
  -t lab.threatless.cloud -S "$LAB_SPACE" -W "$LAB_RUNS" \
  -P .runtime/tango-params.candidate.json --timeout 2m \
  --profile continuous
```

Check the actual compared database run IDs and diff results. A sequence of standalone modules is not automatically proof that history is grouped as one complete observation. Do not switch the discovery/injection modules to continuous mode merely to enable aggregation: some of those modules deliberately skip in that mode.

A later Codex/Claude session should receive the playground map, this plan, coverage matrix, image/template/source manifests, selection report and actual case-result table. Ask it to fix the failed evidence layer and rerun that batch; the environment already supplies the concrete reproduction.
