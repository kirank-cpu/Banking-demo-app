// End-to-end tests for the lending API. Starts the real server on a throwaway
// SQLite file, so they never touch server/banking.db. Run with: npm test
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = 4300 + Math.floor(Math.random() * 500);
const base = `http://localhost:${port}/api`;
const dbFile = path.join(os.tmpdir(), `banking-test-${process.pid}.db`);
let server;

const roles = {
  officer: { role: "loanofficer", username: "loanofficer", name: "Lena Brooks" },
  underwriter: { role: "underwriter", username: "underwriter", name: "Uma Underwriter" },
  ops: { role: "loanops", username: "loanops", name: "Tessa Nguyen" },
  admin: { role: "admin", username: "admin", name: "Admin" }
};
let customer;
let account;

async function post(url, body) {
  const response = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, ...(await response.json().catch(() => ({}))) };
}
const getState = async () => (await (await fetch(base + "/state")).json()).state;
const ok = (result, label) => assert.equal(result.status, 200, `${label}: ${result.error || result.message}`);

function applicationForm(loanType, overrides = {}) {
  return { accountNumber: account.accountNumber, loanType, purpose: "Automated test", amount: 5000, termMonths: 12, employmentStatus: "Employed full-time", annualIncome: 60000, monthlyDebt: 200, documents: "payslip.pdf", consent: true, ...overrides };
}

async function applyAndVerify(loanType, overrides) {
  const created = await post("/loan-applications", { actor: customer, form: applicationForm(loanType, overrides) });
  ok(created, "apply");
  const id = created.id;
  ok(await post(`/loan-applications/${id}/start`, { actor: roles.officer }), "start");
  ok(await post(`/loan-applications/${id}/verification`, { actor: roles.officer, identityVerified: true, incomeVerified: true, notes: "ok" }), "verify");
  ok(await post(`/loan-applications/${id}/credit-check`, { actor: roles.officer }), "credit check");
  ok(await post(`/loan-applications/${id}/refer`, { actor: roles.officer, recommendation: "Approve", comments: "Looks fine" }), "refer");
  return id;
}

before(async () => {
  fs.rmSync(dbFile, { force: true });
  server = spawn(process.execPath, ["server/server.js"], { env: { ...process.env, PORT: String(port), BANKING_DB: dbFile }, stdio: "ignore" });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { if ((await fetch(base + "/state")).ok) break; } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const state = await getState();
  const holder = state.customers.find((c) => state.accounts.some((a) => a.customerId === c.customerId && a.status === "Active"));
  customer = { role: "customer", customerId: holder.customerId, username: "tester", name: "Test Customer" };
  account = state.accounts.find((a) => a.customerId === holder.customerId && a.status === "Active");
});

after(async () => {
  if (server) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await exited;
  }
  for (const suffix of ["", "-shm", "-wal"]) fs.rmSync(dbFile + suffix, { force: true, maxRetries: 5, retryDelay: 100 });
});

describe("loan lifecycle", () => {
  test("application to disbursement, repayment and early payoff", async () => {
    const id = await applyAndVerify("Education Loan");
    const approved = await post(`/loan-applications/${id}/decision`, { actor: roles.underwriter, decision: "Approved", comments: "ok" });
    ok(approved, "approve");
    assert.equal(approved.approvedAmount, 5000);

    ok(await post(`/loan-applications/${id}/accept`, { actor: customer }), "accept");
    const disbursed = await post(`/loan-applications/${id}/disburse`, { actor: roles.ops });
    ok(disbursed, "disburse");

    let state = await getState();
    const loan = state.loans.find((l) => l.id === disbursed.loanId);
    assert.equal(loan.status, "Active");
    assert.equal(state.loanInstallments.filter((i) => i.loanId === loan.id).length, loan.termMonths);

    const pay = { actor: customer, kind: "Installment", fromAccountNumber: account.accountNumber };
    ok(await post(`/loans/${loan.id}/payments`, pay), "instalment");
    const payoff = await post(`/loans/${loan.id}/payments`, { ...pay, kind: "Payoff" });
    ok(payoff, "payoff");
    assert.equal(payoff.paidOff, true);

    state = await getState();
    assert.equal(state.loans.find((l) => l.id === loan.id).status, "Paid Off");
  });

  test("late fee applies once an instalment is past the grace period", async () => {
    const id = await applyAndVerify("Education Loan", { amount: 8000 });
    ok(await post(`/loan-applications/${id}/decision`, { actor: roles.underwriter, decision: "Approved", comments: "ok" }), "approve");
    ok(await post(`/loan-applications/${id}/accept`, { actor: customer }), "accept");
    const { loanId } = await post(`/loan-applications/${id}/disburse`, { actor: roles.ops });
    ok(await post("/demo-clock", { actor: roles.admin, days: 45 }), "clock");
    const paid = await post(`/loans/${loanId}/payments`, { actor: customer, kind: "Installment", fromAccountNumber: account.accountNumber });
    ok(paid, "late payment");
    assert.match(paid.transaction.description, /late fee/);
    ok(await post("/demo-clock", { actor: roles.admin, days: 0 }), "clock reset");
  });
});

describe("policy and roles", () => {
  test("only an underwriter can approve, and not before referral", async () => {
    const created = await post("/loan-applications", { actor: customer, form: applicationForm("Business Loan", { amount: 6000 }) });
    ok(created, "apply");
    const early = await post(`/loan-applications/${created.id}/decision`, { actor: roles.underwriter, decision: "Approved" });
    assert.equal(early.status, 400);
    ok(await post(`/loan-applications/${created.id}/start`, { actor: roles.officer }), "start");
    const byOfficer = await post(`/loan-applications/${created.id}/decision`, { actor: roles.officer, decision: "Approved" });
    assert.equal(byOfficer.status, 403);
    ok(await post(`/loan-applications/${created.id}/withdraw`, { actor: customer, reason: "cleanup" }), "withdraw");
  });

  test("the customer cannot disburse or act as staff", async () => {
    assert.equal((await post("/loan-applications/LAP-00000/disburse", { actor: customer })).status, 403);
    assert.equal((await post("/demo-clock", { actor: customer, days: 5 })).status, 403);
  });

  test("a second open application for the same product is rejected", async () => {
    const first = await post("/loan-applications", { actor: customer, form: applicationForm("Business Loan", { amount: 6000 }) });
    ok(first, "first");
    const second = await post("/loan-applications", { actor: customer, form: applicationForm("Business Loan", { amount: 6000 }) });
    assert.equal(second.status, 400);
    ok(await post(`/loan-applications/${first.id}/withdraw`, { actor: customer }), "withdraw");
  });

  test("unemployed applicants are rejected", async () => {
    const result = await post("/loan-applications", { actor: customer, form: applicationForm("Business Loan", { employmentStatus: "Unemployed" }) });
    assert.equal(result.status, 400);
  });
});

describe("offer expiry", () => {
  test("an expired offer is closed when accepted, using the demo clock", async () => {
    const id = await applyAndVerify("Business Loan", { amount: 6000 });
    ok(await post(`/loan-applications/${id}/decision`, { actor: roles.underwriter, decision: "Approved", comments: "ok" }), "approve");
    ok(await post("/demo-clock", { actor: roles.admin, days: 20 }), "clock");
    const late = await post(`/loan-applications/${id}/accept`, { actor: customer });
    assert.equal(late.status, 400);
    assert.match(late.error || late.message, /expired/);
    const application = (await getState()).loanApplications.find((a) => a.id === id);
    assert.equal(application.status, "Withdrawn");
    assert.equal(application.closedReason, "Offer expired");
    ok(await post("/demo-clock", { actor: roles.admin, days: 0 }), "clock reset");
  });
});
