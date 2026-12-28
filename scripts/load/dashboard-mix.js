// k6 load test — read-heavy mix matching the app's expected traffic profile.
// Run inside docker so it can reach the app on the host:
//
//   docker run --rm -i \
//     -e BASE_URL=http://host.docker.internal:3100 \
//     -e VUS=50 -e DURATION=60s \
//     grafana/k6 run - < scripts/load/dashboard-mix.js
//
// Env:
//   BASE_URL   app origin (must equal APP_ORIGIN for auth cookies/origin checks)
//   VUS        concurrent virtual users (default 50)
//   DURATION   test duration (default 60s)
//   RAMP       ramp-up duration (default 15s)
//   USER_ID / PASSWORD  login credentials (default admin1 / Demo@1234)

import http from "k6/http";
import { check, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";
import exec from "k6/execution";
import { randomItem, randomIntBetween } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";
import encoding from "k6/encoding";

const BASE_URL = __ENV.BASE_URL || "http://host.docker.internal:3100";
const ORIGIN = __ENV.ORIGIN || "http://localhost:3100";
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || "60s";
const RAMP = __ENV.RAMP || "15s";
const USER_ID = __ENV.USER_ID || "admin1";
const PASSWORD = __ENV.PASSWORD || "Demo@1234";

const errorRate = new Rate("errors");
const traceLatency = new Trend("trace_latency", true);

export const options = {
  scenarios: {
    read_mix: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: VUS },
        { duration: DURATION, target: VUS },
        { duration: "10s", target: 0 },
      ],
      gracefulRampDown: "5s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    errors: ["rate<0.01"],
    http_req_duration: ["p(95)<2000"],
  },
};

function authHeaders(token, name) {
  return {
    tags: { name },
    headers: {
      Cookie: `pts_session=${token}`,
      Origin: ORIGIN,
    },
  };
}

export function setup() {
  // Idempotency-Key: 32 random bytes as base64url (43 chars)
  const raw = `${Date.now()}-${exec.vu.idInTest}-${Math.floor(Math.random() * 1e9)}`.padEnd(32, "k").slice(0, 32);
  const idem = encoding.b64encode(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const res = http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({
    userId: USER_ID,
    password: PASSWORD,
  }), {
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "Idempotency-Key": idem,
    },
  });
  check(res, { "login ok": (r) => r.status === 200 });
  const token = res.cookies["pts_session"]?.[0]?.value;
  if (!token) throw new Error(`login failed: ${res.status} ${res.body}`);

  // collect binder ids for trace sampling
  const list = http.get(`${BASE_URL}/api/binders`, authHeaders(token, "setup_binders"));
  check(list, { "binders list ok": (r) => r.status === 200 });
  let binderIds = [];
  try {
    const body = JSON.parse(list.body);
    const data = body.data || body;
    const arr = Array.isArray(data) ? data : data?.binders || data?.items || [];
    binderIds = arr.map((b) => b.id).filter(Boolean);
  } catch (e) {
    // fall back to seeded ids
    binderIds = ["bnd-seed-001", "vol-bnd-00001"];
  }
  if (!binderIds.length) binderIds = ["bnd-seed-001", "vol-bnd-00001"];
  return { token, binderIds };
}

export default function (data) {
  const roll = Math.random();
  let res;

  if (roll < 0.05) {
    res = http.get(`${BASE_URL}/api/auth/session`, authHeaders(data.token, "session"));
  } else if (roll < 0.30) {
    res = http.get(`${BASE_URL}/api/dashboard/summary?role=ADMIN`, authHeaders(data.token, "dashboard_summary"));
  } else if (roll < 0.45) {
    res = http.get(`${BASE_URL}/api/alerts`, authHeaders(data.token, "alerts"));
  } else if (roll < 0.60) {
    res = http.get(`${BASE_URL}/api/binders?limit=200`, authHeaders(data.token, "binders_list"));
  } else if (roll < 0.85) {
    const id = randomItem(data.binderIds);
    const t0 = Date.now();
    res = http.get(`${BASE_URL}/api/binders/${id}/trace`, authHeaders(data.token, "binder_trace"));
    traceLatency.add(Date.now() - t0);
  } else if (roll < 0.95) {
    res = http.get(`${BASE_URL}/api/reports/movement-hold-time`, authHeaders(data.token, "report_hold_time"));
  } else {
    res = http.get(`${BASE_URL}/api/reports/cold-room-inventory`, authHeaders(data.token, "report_coldroom_inv"));
  }

  const ok = check(res, {
    "status 200": (r) => {
      if (r.status !== 200) console.log(`non-200 ${res.request.url}: ${r.status} ${r.body?.slice(0, 200)}`);
      return r.status === 200;
    },
  });
  errorRate.add(!ok);
  sleep(randomIntBetween(1, 3) / 10); // 0.1–0.3s think time
}
