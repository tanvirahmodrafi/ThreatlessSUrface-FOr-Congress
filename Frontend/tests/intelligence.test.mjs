import { test } from "node:test"
import assert from "node:assert/strict"
import { alertDigestPath, alertPath, isSurfaceRoute, ROUTES } from "../src/lib/routes.ts"
import { alertFeedQuery, intelligenceAccountKey } from "../src/lib/intelligence-session.ts"

test("alert routes encode identifiers and remain outside engine-backed surface routes", () => {
  assert.equal(ROUTES.alerts, "/alerts")
  assert.equal(alertPath("CVE-2026/123"), "/alerts/CVE-2026%2F123")
  assert.equal(alertDigestPath("opaque key"), "/alerts/digests/opaque%20key")
  assert.equal(isSurfaceRoute("/alerts"), false)
  assert.equal(isSurfaceRoute("/alerts/CVE-2026-123"), false)
  assert.equal(isSurfaceRoute("/findings"), true)
})

test("private intelligence feed requires an active product account and scopes identity by org and user", () => {
  const user = { uuid: "user-1", org_uuid: "org-1", status: "active" }
  assert.equal(intelligenceAccountKey(user, true, false, false), "org-1:user-1")
  assert.equal(intelligenceAccountKey({ ...user, org_uuid: "org-2" }, true, false, false), "org-2:user-1")
  assert.equal(intelligenceAccountKey({ ...user, uuid: "guest" }, true, false, false), null)
  assert.equal(intelligenceAccountKey({ ...user, status: "disabled" }, true, false, false), null)
  assert.equal(intelligenceAccountKey(user, true, false, true), null)
  assert.equal(intelligenceAccountKey(user, false, false, false), null)
  assert.equal(intelligenceAccountKey(user, true, true, false), null)
})

test("the bell requests a small preview and the dashboard shares the first page with its summary", () => {
  assert.equal(alertFeedQuery(false, false), "limit=5")
  assert.equal(alertFeedQuery(false, true), "limit=5")
  assert.equal(alertFeedQuery(true, false), "limit=20&summary=true")
  assert.equal(alertFeedQuery(true, true), "limit=20&summary=true&period=yesterday")
})
