#!/usr/bin/env node
// End-to-end smoke against the live Supabase backend. Sequences the 7
// edge functions with a real GitHub bearer, asserts the happy path,
// asserts the auth gate (401 without bearer), and asserts the snapshot
// view picks up the latest event per student.
//
// Usage:
//   GITHUB_TOKEN=$(gh auth token) node scripts/smoke.mjs
//
// or simply:
//   node scripts/smoke.mjs                 # falls back to `gh auth token`
//
// Optional cleanup (deletes the smoke session afterwards):
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/smoke.mjs

import { execSync } from "node:child_process";

const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";
const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImluZm95dXlla2F3Y2xvYnFjbXBlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc4NDU2NzEsImV4cCI6MjA5MzQyMTY3MX0.MH600If8BUqQIAg7dmwLKbNUIJAsxQaFyojOJeA3n-4";

const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

let passed = 0;
let failed = 0;
const failures = [];

function step(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`${GREEN}✓${RESET} ${name}${detail ? ` ${DIM}${detail}${RESET}` : ""}`);
  } else {
    failed++;
    failures.push({ name, detail });
    console.log(`${RED}✗${RESET} ${name}${detail ? ` ${DIM}${detail}${RESET}` : ""}`);
  }
}

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    return execSync("gh auth token", { encoding: "utf8" }).trim();
  } catch (err) {
    console.error(
      `${RED}Could not get a GitHub token.${RESET} Set GITHUB_TOKEN or run \`gh auth login\` first.`
    );
    process.exit(2);
  }
}

async function call(path, body, token) {
  const headers = {
    "content-type": "application/json",
    apikey: ANON_KEY,
  };
  if (token !== undefined) headers.authorization = `Bearer ${token}`;

  const startedAt = Date.now();
  const res = await fetch(`${FUNCTIONS_URL}/${path}`, {
    method: "POST",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ms = Date.now() - startedAt;
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }
  return { status: res.status, ms, body: parsed };
}

async function main() {
  const token = getToken();
  console.log(`${DIM}using bearer: ${token.slice(0, 8)}…${RESET}\n`);

  // ---- 1. AUTH GATE -------------------------------------------------
  console.log(`${YELLOW}Auth gate${RESET}`);
  {
    const r = await call("session-create", { baseRepo: "x/y", title: "z" }, undefined);
    step(
      "session-create rejects without bearer (401)",
      r.status === 401,
      `got ${r.status}`
    );
  }

  // ---- 2. SESSION CREATE -------------------------------------------
  console.log(`\n${YELLOW}Happy path${RESET}`);
  const baseRepo = "olivmath/ext-luz";
  const title = `smoke ${new Date().toISOString()}`;
  let sessionId;
  {
    const r = await call("session-create", { baseRepo, title }, token);
    step(
      "session-create returns 200 with id + joinUrl",
      r.status === 200 &&
        typeof r.body?.id === "string" &&
        typeof r.body?.joinUrl === "string",
      r.status === 200 ? `id=${r.body.id} (${r.ms}ms)` : `status ${r.status}: ${JSON.stringify(r.body)}`
    );
    sessionId = r.body?.id;
    if (!sessionId) {
      console.error(
        `${RED}fatal: session-create did not return an id; aborting${RESET}`
      );
      process.exit(1);
    }
  }

  // ---- 3. SESSION JOIN (as the same user — works for self-tests) ---
  {
    const r = await call("session-join", { sessionId }, token);
    step(
      "session-join returns 200 with baseRepo",
      r.status === 200 && r.body?.baseRepo === baseRepo,
      `(${r.ms}ms)`
    );
  }

  // ---- 4. EVENT-TYPING ---------------------------------------------
  {
    const r = await call("event-typing", { sessionId }, token);
    step("event-typing 200", r.status === 200, `(${r.ms}ms)`);
  }

  // ---- 5. EVENT-TESTS ----------------------------------------------
  {
    const r = await call(
      "event-tests",
      { sessionId, passed: 4, total: 5, durationMs: 1200 },
      token
    );
    step("event-tests 200", r.status === 200, `(${r.ms}ms)`);
  }

  // ---- 6. EVENT-ATTENTION ------------------------------------------
  {
    const r = await call("event-attention", { sessionId, on: true }, token);
    step("event-attention 200", r.status === 200, `(${r.ms}ms)`);
  }

  // ---- 7. EVENT-SUBMIT ---------------------------------------------
  {
    const sha = "deadbeef".repeat(5);
    const r = await call(
      "event-submit",
      {
        sessionId,
        sha,
        branch_name: `student/${sessionId}`,
        fork_url: `https://github.com/smoke/${baseRepo.split("/")[1]}.git`,
      },
      token
    );
    step("event-submit 200", r.status === 200, `(${r.ms}ms)`);
  }

  // ---- 8. SESSION GET ----------------------------------------------
  let snapshots;
  {
    const r = await call("session-get", { sessionId }, token);
    step(
      "session-get returns session + snapshots",
      r.status === 200 &&
        r.body?.session?.id === sessionId &&
        Array.isArray(r.body?.students),
      `(${r.ms}ms)`
    );
    snapshots = r.body?.students ?? [];
  }

  // ---- 9. SNAPSHOT VIEW: latest event wins -------------------------
  {
    const ours = snapshots[0]; // sole student in this smoke session
    step(
      "student_snapshots view returns the most recent event (submitted)",
      ours?.kind === "submitted",
      ours?.kind ? `kind=${ours.kind}` : "no snapshot row"
    );
  }

  // ---- 10. 404 ON UNKNOWN SESSION ----------------------------------
  {
    const r = await call("session-get", { sessionId: "zzzz" }, token);
    step(
      "session-get returns 404 for unknown session",
      r.status === 404,
      `got ${r.status}`
    );
  }

  // ---- CLEANUP (optional) ------------------------------------------
  console.log(`\n${YELLOW}Cleanup${RESET}`);
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) {
    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/sessions?id=eq.${sessionId}`,
      {
        method: "DELETE",
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
        },
      }
    );
    step(
      `deleted smoke session ${sessionId}`,
      r.ok || r.status === 204,
      `status ${r.status}`
    );
  } else {
    console.log(
      `${DIM}SUPABASE_SERVICE_ROLE_KEY not set; smoke session ${sessionId} will remain in the DB${RESET}`
    );
  }

  // ---- SUMMARY -----------------------------------------------------
  console.log(
    `\n${passed > 0 ? GREEN : DIM}${passed} passed${RESET}, ${failed > 0 ? RED : DIM}${failed} failed${RESET}`
  );
  if (failed > 0) {
    console.log(`\n${RED}Failures:${RESET}`);
    for (const f of failures) {
      console.log(`  - ${f.name}${f.detail ? ` (${f.detail})` : ""}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`${RED}smoke crashed:${RESET}`, err);
  process.exit(1);
});
