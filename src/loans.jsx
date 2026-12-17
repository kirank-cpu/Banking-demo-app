import React, { useMemo, useState } from "react";
import { Banknote, CalendarClock, CheckCircle2, FilePlus2, HandCoins, Send, Undo2, XCircle } from "lucide-react";
import { api } from "./api.js";
import {
  DTI_HARD_LIMIT,
  DTI_REFER_LIMIT,
  LATE_FEE,
  MIN_CREDIT_SCORE,
  debtToIncome,
  employmentStatuses,
  installmentLabel,
  interestRateFor,
  lateFeeFor,
  loanOfficerRoles,
  loanOpsRoles,
  loanProducts,
  loanToday,
  loanTypes,
  monthlyPaymentFor,
  originationFeeFor,
  underwriterRoles,
  validateLoanApplication,
  withdrawableLoanStatuses
} from "../server/rules.js";
import { Detail, DetailDialog, Field, FormInput, FormSelect, Metric, PageHead, Status, dateOnly, dateTime, money } from "./ui.jsx";

const rate = (value) => `${Number(value).toFixed(2)}%`;
const loanStatuses = ["All", "Submitted", "In Verification", "Needs More Info", "Pending Underwriting", "Offer Issued", "Offer Accepted", "Disbursed", "Declined", "Withdrawn"];

export const isLoanStaff = (role) => ["loanofficer", "underwriter", "loanops"].includes(role);

/** Everything the customer-side screens need, derived once from the shared state. */
function useCustomerLoans(data, actor) {
  return useMemo(() => {
    const applications = data.loanApplications.filter((item) => item.customerId === actor.customerId).sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
    const loans = data.loans.filter((item) => item.customerId === actor.customerId).sort((a, b) => new Date(b.disbursedAt) - new Date(a.disbursedAt));
    const accounts = data.accounts.filter((item) => item.customerId === actor.customerId);
    return { applications, loans, accounts };
  }, [data, actor.customerId]);
}

function nextInstallment(data, loanId) {
  return data.loanInstallments.find((item) => item.loanId === loanId && item.status === "Scheduled") || null;
}

/** Runs an API call, applies the fresh state, and reports success or failure in one place. */
function useAction({ apply, notify, setError }) {
  const [busy, setBusy] = useState(false);
  async function run(call, successMessage, after) {
    setBusy(true);
    try {
      const result = await call();
      apply(result.state);
      setError("");
      if (successMessage) notify(typeof successMessage === "function" ? successMessage(result) : successMessage);
      if (after) after(result);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  return [busy, run];
}

// ---------------------------------------------------------------------------
// Customer: apply
// ---------------------------------------------------------------------------

export function LoanApplicationForm({ data, actor, apply, setView, setSelectedLoanApplicationId, notify, setModal }) {
  const { applications, loans, accounts } = useCustomerLoans(data, actor);
  const activeAccounts = accounts.filter((account) => account.status === "Active");
  const profile = data.customers.find((item) => item.customerId === actor.customerId);
  const blank = { loanType: "", amount: "", termMonths: "", purpose: "", accountNumber: activeAccounts[0]?.accountNumber || "", employmentStatus: "", annualIncome: profile?.income ? String(profile.income) : "", monthlyDebt: "", documents: "", consent: false };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const product = loanProducts[form.loanType];
  const amount = Number(form.amount);
  const term = Number(form.termMonths);
  const canEstimate = product && amount >= product.min && amount <= product.max && term >= product.minTerm && term <= product.maxTerm;
  const best = canEstimate ? interestRateFor(form.loanType, "A", term) : null;
  const worst = canEstimate ? interestRateFor(form.loanType, "C", term) : null;

  function submit(event) {
    event.preventDefault();
    const account = data.accounts.find((item) => item.accountNumber === form.accountNumber);
    const problem = validateLoanApplication(form, { account, applications, loans });
    if (problem) return setError(problem);
    setModal({
      title: "Submit loan application?",
      body: `You are applying for ${money(amount)} over ${term} months (${form.loanType}). We will run a credit check, which may appear on your credit file. The final rate and monthly payment are confirmed in your offer.`,
      confirmText: "Submit application",
      testId: "loan-apply-confirm-modal",
      onConfirm: async () => {
        setBusy(true);
        try {
          const result = await api.createLoanApplication(form, actor);
          apply(result.state);
          setError("");
          setForm(blank);
          setSelectedLoanApplicationId(result.id);
          setView("loans");
          setModal({
            title: "Application received",
            body: `Application ${result.id} is with our lending team. You can follow its progress under My Loans.`,
            confirmText: "Continue",
            testId: "loan-submitted-modal",
            onConfirm: () => setModal(null)
          });
          notify(`Loan application ${result.id} submitted.`);
        } catch (submitError) {
          setModal(null);
          setError(submitError.message);
        } finally {
          setBusy(false);
        }
      }
    });
  }

  if (!activeAccounts.length) {
    return (
      <>
        <PageHead title="Apply for a loan" subtitle="Borrow against your relationship with the bank." />
        <section className="panel"><div className="empty" data-testid="no-loan-accounts">You need an active account to receive loan funds. Fund your account first, then apply.</div></section>
      </>
    );
  }

  return (
    <>
      <PageHead title="Apply for a loan" subtitle="Tell us what you need. A loan officer verifies your details, then an underwriter decides." />
      <form className="panel" data-testid="loan-form" onSubmit={submit}>
        <div className="form-hint">Required fields are marked with <span className="required-marker">*</span>.</div>
        <h2>The loan</h2>
        <div className="form-grid">
          <FormSelect label="Loan type" required options={loanTypes} testId="loan-type-select" value={form.loanType} onChange={(v) => set("loanType", v)} />
          <FormInput label="Amount ($)" required type="number" testId="loan-amount-input" value={form.amount} onChange={(v) => set("amount", v)} />
          <FormInput label="Term (months)" required type="number" testId="loan-term-input" value={form.termMonths} onChange={(v) => set("termMonths", v)} />
          <FormInput className="span-3" label="What is the loan for?" required testId="loan-purpose-input" value={form.purpose} onChange={(v) => set("purpose", v)} />
        </div>
        {product ? (
          <div className="loan-estimate" data-testid="loan-estimate">
            <strong>{form.loanType}</strong> - {money(product.min)} to {money(product.max)}, {product.minTerm} to {product.maxTerm} months, rates from {rate(product.baseRate)} APR.
            {canEstimate ? <span> Estimated payment: <strong>{money(monthlyPaymentFor(amount, best, term))}</strong> to <strong>{money(monthlyPaymentFor(amount, worst, term))}</strong> a month, depending on your credit grade.</span> : null}
          </div>
        ) : null}
        <h2 className="stack-top">Where the money goes</h2>
        <div className="form-grid">
          <FormSelect label="Pay the loan into" required options={activeAccounts.map((item) => item.accountNumber)} testId="loan-account-select" value={form.accountNumber} onChange={(v) => set("accountNumber", v)} />
        </div>
        <h2 className="stack-top">Your finances</h2>
        <div className="form-grid">
          <FormSelect label="Employment status" required options={employmentStatuses} testId="loan-employment-select" value={form.employmentStatus} onChange={(v) => set("employmentStatus", v)} />
          <FormInput label="Annual income ($)" required type="number" testId="loan-income-input" value={form.annualIncome} onChange={(v) => set("annualIncome", v)} />
          <FormInput label="Monthly debt payments ($)" required type="number" testId="loan-debt-input" value={form.monthlyDebt} onChange={(v) => set("monthlyDebt", v)} />
          <FormInput className="span-3" label="Supporting documents (file names, comma separated)" testId="loan-documents-input" value={form.documents} onChange={(v) => set("documents", v)} />
          <label className="checkbox-row span-3"><input type="checkbox" data-testid="loan-consent-checkbox" checked={Boolean(form.consent)} onChange={(e) => set("consent", e.target.checked)} /> I authorise QA's Trust Bank to run a credit check and verify the details above. <span className="required-marker">*</span></label>
        </div>
        <p className="error" role="alert">{error}</p>
        <div className="actions">
          <button type="button" className="btn secondary" data-testid="clear-loan" onClick={() => { setForm(blank); setError(""); }}>Clear</button>
          <button className="btn primary" data-testid="submit-loan" disabled={busy}><FilePlus2 size={17} /> {busy ? "Submitting..." : "Submit application"}</button>
        </div>
      </form>
    </>
  );
}

// ---------------------------------------------------------------------------
// Customer: my loans
// ---------------------------------------------------------------------------

export function CustomerLoanSummary({ data, actor, setView }) {
  const { loans } = useCustomerLoans(data, actor);
  const active = loans.filter((loan) => loan.status === "Active");
  const today = loanToday(data.clockOffsetDays);
  const upcoming = active.map((loan) => ({ loan, installment: nextInstallment(data, loan.id) })).filter((item) => item.installment).sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate))[0];
  return (
    <section className="panel stack-top" data-testid="loan-summary">
      <div className="panel-head">
        <h2>Loans</h2>
        <button className="btn secondary" data-testid="dashboard-open-loans" onClick={() => setView("loans")}><HandCoins size={17} /> My loans</button>
      </div>
      {active.length ? (
        <div className="grid three">
          <Metric label="Active loans" value={active.length} testId="active-loan-count" />
          <Metric label="Outstanding" value={money(active.reduce((sum, loan) => sum + loan.outstandingPrincipal, 0))} testId="loan-outstanding" />
          <Metric label="Next payment" value={upcoming ? `${money(upcoming.installment.amountDue)} - ${dateOnly(upcoming.installment.dueDate)}` : "-"} testId="loan-next-payment" />
          {upcoming && installmentLabel(upcoming.installment, today) === "Overdue" ? <p className="error span-3">A payment on {upcoming.loan.id} is overdue. Pay it soon to avoid further fees.</p> : null}
        </div>
      ) : <p className="muted">You have no active loans. <button className="link-button" data-testid="dashboard-apply-loan" onClick={() => setView("applyLoan")}>Apply for one</button> in a few minutes.</p>}
    </section>
  );
}

export function MyLoans(props) {
  const { data, actor, setView, selectedLoanApplicationId, setSelectedLoanApplicationId, selectedLoanId, setSelectedLoanId } = props;
  const { applications, loans } = useCustomerLoans(data, actor);
  const today = loanToday(data.clockOffsetDays);
  return (
    <>
      <PageHead title="My loans" subtitle="Follow your applications, accept offers, and repay what you owe.">
        <button className="btn primary" data-testid="start-loan-application" onClick={() => setView("applyLoan")}><FilePlus2 size={17} /> Apply for a loan</button>
      </PageHead>
      <section className="panel">
        <h2>Active loans</h2>
        {loans.length ? (
          <div className="table-wrap">
            <table data-testid="my-loans-table">
              <thead><tr><th>Loan</th><th>Borrowed</th><th>Outstanding</th><th>Next payment</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{loans.map((loan) => {
                const next = nextInstallment(data, loan.id);
                const label = next ? installmentLabel(next, today) : "";
                return (
                  <tr key={loan.id} data-testid={`loan-row-${loan.id}`}>
                    <td><strong>{loan.id}</strong><br /><span className="muted">{loan.loanType}</span></td>
                    <td>{money(loan.principal)}<br /><span className="muted">{rate(loan.interestRate)} APR - {loan.termMonths} months</span></td>
                    <td>{money(loan.outstandingPrincipal)}</td>
                    <td>{next ? <>{money(next.amountDue)}<br /><span className="muted">{dateOnly(next.dueDate)} {label === "Overdue" ? <Status value="Overdue" /> : null}</span></> : "-"}</td>
                    <td><Status value={loan.status} /></td>
                    <td><button className="btn secondary" data-testid={`view-loan-${loan.id}`} onClick={() => setSelectedLoanId(loan.id)}>Open</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : <div className="empty" data-testid="empty-loans">You have no loans yet. Approved applications appear here once the money is paid out.</div>}
      </section>
      <section className="panel stack-top">
        <h2>Applications</h2>
        <LoanApplicationsTable applications={applications} onOpen={setSelectedLoanApplicationId} />
      </section>
      <LoanApplicationDialog {...props} selectedId={selectedLoanApplicationId} />
      <LoanDialog {...props} selectedId={selectedLoanId} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Staff: lists
// ---------------------------------------------------------------------------

function LoanApplicationsTable({ applications, onOpen, showApplicant = false }) {
  if (!applications.length) return <div className="empty" data-testid="empty-loan-applications">No loan applications match the current view.</div>;
  return (
    <div className="table-wrap">
      <table data-testid="loan-applications-table">
        <thead><tr><th>Application</th>{showApplicant ? <th>Applicant</th> : null}<th>Loan</th><th>Risk</th><th>Submitted</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{applications.map((item) => (
          <tr key={item.id} data-testid={`loan-application-row-${item.id}`}>
            <td><strong>{item.id}</strong><br /><span className="muted">{item.accountNumber}</span></td>
            {showApplicant ? <td>{item.applicantName}<br /><span className="muted">{item.customerId}</span></td> : null}
            <td>{item.loanType}<br /><span className="muted">{money(item.amount)} over {item.termMonths} months</span></td>
            <td>{item.creditScore ? <>{item.creditScore} <span className="grade-chip">{item.riskGrade}</span><br /><span className="muted">DTI {item.dti}%</span></> : <span className="muted">Not checked</span>}</td>
            <td>{dateTime(item.submittedAt)}</td>
            <td><Status value={item.status} /></td>
            <td><button className="btn secondary" data-testid={`view-loan-application-${item.id}`} onClick={() => onOpen(item.id)}>Open</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function LoanApplications(props) {
  const { data, setSelectedLoanApplicationId } = props;
  const [filters, setFilters] = useState({ search: "", status: "All", loanType: "All" });
  const visible = useMemo(() => {
    const term = filters.search.toLowerCase();
    return data.loanApplications
      .filter((item) => filters.status === "All" || item.status === filters.status)
      .filter((item) => filters.loanType === "All" || item.loanType === filters.loanType)
      .filter((item) => !term || `${item.id} ${item.applicantName} ${item.customerId} ${item.accountNumber} ${item.loanType}`.toLowerCase().includes(term))
      .sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
  }, [data.loanApplications, filters]);

  return (
    <>
      <PageHead title="Loan applications" subtitle="Every application in the lending pipeline, from intake to disbursement." />
      <section className="panel">
        <div className="toolbar">
          <div className="filters">
            <Field label="Search"><input data-testid="loan-search-input" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></Field>
            <Field label="Status"><select data-testid="loan-status-filter" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>{loanStatuses.map((status) => <option key={status}>{status}</option>)}</select></Field>
            <Field label="Product"><select data-testid="loan-type-filter" value={filters.loanType} onChange={(e) => setFilters({ ...filters, loanType: e.target.value })}>{["All", ...loanTypes].map((type) => <option key={type}>{type}</option>)}</select></Field>
          </div>
          <button className="btn secondary" data-testid="clear-loan-filters" onClick={() => setFilters({ search: "", status: "All", loanType: "All" })}>Clear filters</button>
        </div>
        <LoanApplicationsTable applications={visible} onOpen={setSelectedLoanApplicationId} showApplicant />
      </section>
      <LoanApplicationDialog {...props} selectedId={props.selectedLoanApplicationId} />
    </>
  );
}

export function LoanBook(props) {
  const { data, setSelectedLoanId } = props;
  const [filters, setFilters] = useState({ search: "", status: "All" });
  const today = loanToday(data.clockOffsetDays);
  const visible = useMemo(() => {
    const term = filters.search.toLowerCase();
    return data.loans
      .filter((loan) => filters.status === "All" || loan.status === filters.status || (filters.status === "Overdue" && overdueInstallments(data, loan.id, today).length > 0))
      .filter((loan) => {
        const customer = data.customers.find((item) => item.customerId === loan.customerId);
        return !term || `${loan.id} ${loan.customerId} ${loan.accountNumber} ${customer?.firstName || ""} ${customer?.lastName || ""}`.toLowerCase().includes(term);
      })
      .sort((a, b) => new Date(b.disbursedAt) - new Date(a.disbursedAt));
  }, [data, filters, today]);

  return (
    <>
      <PageHead title="Loan book" subtitle="Disbursed loans, what is still owed, and which repayments are late." />
      <section className="panel">
        <div className="toolbar">
          <div className="filters">
            <Field label="Search"><input data-testid="loanbook-search-input" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></Field>
            <Field label="Status"><select data-testid="loanbook-status-filter" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>{["All", "Active", "Overdue", "Paid Off"].map((status) => <option key={status}>{status}</option>)}</select></Field>
          </div>
          <button className="btn secondary" data-testid="clear-loanbook-filters" onClick={() => setFilters({ search: "", status: "All" })}>Clear filters</button>
        </div>
        {visible.length ? (
          <div className="table-wrap">
            <table data-testid="loan-book-table">
              <thead><tr><th>Loan</th><th>Borrower</th><th>Principal</th><th>Outstanding</th><th>Next payment</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{visible.map((loan) => {
                const customer = data.customers.find((item) => item.customerId === loan.customerId);
                const next = nextInstallment(data, loan.id);
                const late = overdueInstallments(data, loan.id, today).length;
                return (
                  <tr key={loan.id} data-testid={`loan-book-row-${loan.id}`}>
                    <td><strong>{loan.id}</strong><br /><span className="muted">{loan.loanType}</span></td>
                    <td>{customer ? `${customer.firstName} ${customer.lastName}` : loan.customerId}<br /><span className="muted">{loan.accountNumber}</span></td>
                    <td>{money(loan.principal)}<br /><span className="muted">{rate(loan.interestRate)} - {loan.termMonths} mo</span></td>
                    <td>{money(loan.outstandingPrincipal)}</td>
                    <td>{next ? <>{money(next.amountDue)}<br /><span className="muted">{dateOnly(next.dueDate)}</span></> : "-"}</td>
                    <td><Status value={loan.status} />{late ? <> <Status value="Overdue" /></> : null}</td>
                    <td><button className="btn secondary" data-testid={`view-loan-${loan.id}`} onClick={() => setSelectedLoanId(loan.id)}>Open</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        ) : <div className="empty" data-testid="empty-loan-book">No loans match the current view.</div>}
      </section>
      <LoanDialog {...props} selectedId={props.selectedLoanId} />
    </>
  );
}

function overdueInstallments(data, loanId, today) {
  return data.loanInstallments.filter((item) => item.loanId === loanId && installmentLabel(item, today) === "Overdue");
}

// ---------------------------------------------------------------------------
// Staff dashboards
// ---------------------------------------------------------------------------

export function LoanDashboard(props) {
  const { user, data, setSelectedLoanApplicationId, setView } = props;
  const today = loanToday(data.clockOffsetDays);
  const by = (...statuses) => data.loanApplications.filter((item) => statuses.includes(item.status));
  const overdue = data.loans.filter((loan) => loan.status === "Active" && overdueInstallments(data, loan.id, today).length > 0);

  const desks = {
    loanofficer: {
      title: "Lending hub",
      subtitle: "Pick up new applications, verify the applicant, run the credit check, and refer to underwriting.",
      queueTitle: "Needs your attention",
      queue: by("Submitted", "In Verification"),
      metrics: [["Awaiting pickup", by("Submitted").length, "hub-new-count"], ["In verification", by("In Verification").length, "hub-verifying-count"], ["With customer", by("Needs More Info").length, "hub-info-count"]]
    },
    underwriter: {
      title: "Underwriting desk",
      subtitle: "Review referred applications and issue offers, counter-offers, or declines.",
      queueTitle: "Referred for decision",
      queue: by("Pending Underwriting"),
      metrics: [["Pending decision", by("Pending Underwriting").length, "uw-pending-count"], ["Offers awaiting customer", by("Offer Issued").length, "uw-offers-count"], ["Offered volume", money(by("Offer Issued", "Offer Accepted").reduce((sum, item) => sum + (item.approvedAmount || 0), 0)), "uw-volume"]]
    },
    loanops: {
      title: "Loan operations",
      subtitle: "Disburse accepted offers and keep an eye on repayments.",
      queueTitle: "Ready to disburse",
      queue: by("Offer Accepted"),
      metrics: [["Ready to disburse", by("Offer Accepted").length, "ops-ready-count"], ["Active loans", data.loans.filter((loan) => loan.status === "Active").length, "ops-active-count"], ["Loans with overdue payments", overdue.length, "ops-overdue-count"]]
    }
  };
  const desk = desks[user.role];
  const book = data.loans.filter((loan) => loan.status === "Active");

  return (
    <>
      <PageHead title={desk.title} subtitle={desk.subtitle} />
      <section className="grid three">{desk.metrics.map(([label, value, testId]) => <Metric key={testId} label={label} value={value} testId={testId} />)}</section>
      <section className="grid three stack-top">
        <Metric label="Active loan book" value={money(book.reduce((sum, loan) => sum + loan.outstandingPrincipal, 0))} testId="book-outstanding" />
        <Metric label="Applications in pipeline" value={data.loanApplications.filter((item) => ["Submitted", "In Verification", "Needs More Info", "Pending Underwriting", "Offer Issued", "Offer Accepted"].includes(item.status)).length} testId="pipeline-count" />
        <Metric label="Disbursed to date" value={money(data.loans.reduce((sum, loan) => sum + loan.principal, 0))} testId="disbursed-total" />
      </section>
      <section className="panel stack-top">
        <div className="panel-head"><h2>{desk.queueTitle}</h2><button className="btn secondary" data-testid="open-all-loan-applications" onClick={() => setView("loanApplications")}>All applications</button></div>
        {desk.queue.length ? <LoanApplicationsTable applications={desk.queue} onOpen={setSelectedLoanApplicationId} showApplicant /> : <div className="empty" data-testid="empty-queue">Nothing waiting. New work appears here as it arrives.</div>}
      </section>
      <section className="panel stack-top">
        <h2>Recent lending activity</h2>
        <div className="audit" data-testid="loan-activity">
          {data.audit.filter((entry) => /[Ll]oan/.test(entry.action)).slice(-6).reverse().map((entry, index) => <div className="audit-entry" key={`${entry.at}-${index}`}><strong>{entry.action}</strong><span className="muted">{entry.actor} - {dateTime(entry.at)}</span></div>)}
        </div>
      </section>
      <LoanApplicationDialog {...props} selectedId={props.selectedLoanApplicationId} />
    </>
  );
}

/** Lending numbers for the admin control centre. */
export function LoanMetrics({ data }) {
  const today = loanToday(data.clockOffsetDays);
  return (
    <section className="grid three stack-top">
      <Metric label="Loan applications in pipeline" value={data.loanApplications.filter((item) => ["Submitted", "In Verification", "Needs More Info", "Pending Underwriting", "Offer Issued", "Offer Accepted"].includes(item.status)).length} testId="admin-loan-pipeline" />
      <Metric label="Active loans" value={data.loans.filter((loan) => loan.status === "Active").length} testId="admin-active-loans" />
      <Metric label="Loans with overdue payments" value={data.loans.filter((loan) => loan.status === "Active" && overdueInstallments(data, loan.id, today).length > 0).length} testId="admin-overdue-loans" />
    </section>
  );
}

/**
 * Repayments only fall due weeks apart, so testers cannot wait for one. The admin
 * can move the loan calendar forward instead; it affects due dates and late fees
 * and nothing else.
 */
export function DemoClockPanel({ data, actor, apply, notify }) {
  const [error, setError] = useState("");
  const [busy, run] = useAction({ apply, notify, setError });
  const offset = data.clockOffsetDays || 0;
  const set = (days) => run(() => api.setDemoClock(days, actor), days ? `Loan calendar is now ${days} days ahead.` : "Loan calendar reset to today.");
  return (
    <section className="panel stack-top" data-testid="demo-clock">
      <h2><CalendarClock size={18} /> Loan calendar</h2>
      <p className="muted">Repayments fall due monthly. Move the loan calendar forward to test due dates, overdue instalments and late fees. Today for lending is <strong data-testid="demo-clock-date">{dateOnly(loanToday(offset))}</strong>{offset ? ` (${offset} days ahead)` : ""}.</p>
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button className="btn secondary" data-testid="clock-plus-30" disabled={busy} onClick={() => set(offset + 30)}>+30 days</button>
        <button className="btn secondary" data-testid="clock-plus-7" disabled={busy} onClick={() => set(offset + 7)}>+7 days</button>
        <button className="btn secondary" data-testid="clock-reset" disabled={busy || !offset} onClick={() => set(0)}>Reset</button>
      </div>
      <p className="error" role="alert">{error}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Application dialog
// ---------------------------------------------------------------------------

const stages = ["Submitted", "Verification", "Underwriting", "Offer", "Accepted", "Paid out"];

function stageIndex(application) {
  switch (application.status) {
    case "Submitted": return 0;
    case "In Verification": return 1;
    case "Needs More Info": return application.officer ? 1 : 0;
    case "Pending Underwriting": return 2;
    case "Offer Issued": return 3;
    case "Offer Accepted": return 4;
    case "Disbursed": return 6;
    default: return application.referredAt ? 2 : application.officer ? 1 : 0; // Declined / Withdrawn stop where they were
  }
}

function ProgressTracker({ application }) {
  const reached = stageIndex(application);
  const stopped = ["Declined", "Withdrawn"].includes(application.status);
  return (
    <ol className="stepper" data-testid="loan-progress" aria-label="Application progress">
      {stages.map((label, index) => {
        const state = index < reached ? "done" : index === reached ? (stopped ? "stopped" : "current") : "todo";
        return <li key={label} className={`step ${state}`}><span className="step-dot">{state === "done" ? "✓" : state === "stopped" ? "✕" : index + 1}</span><span className="step-label">{label}</span></li>;
      })}
    </ol>
  );
}

function LoanApplicationDialog(props) {
  const { data, selectedId, setSelectedLoanApplicationId, modal, user } = props;
  const application = selectedId ? data.loanApplications.find((item) => item.id === selectedId) : null;
  if (!application) return null;
  return (
    <DetailDialog
      testId="loan-application-dialog"
      title={`${application.id} - ${application.loanType}`}
      subtitle={`${application.applicantName} requested ${money(application.amount)} over ${application.termMonths} months`}
      status={<Status value={application.status} />}
      blocked={Boolean(modal)}
      onClose={() => setSelectedLoanApplicationId(null)}
    >
      <div data-testid="loan-application-detail">
        <ProgressTracker application={application} />
        <ApplicationFacts application={application} data={data} staff={isLoanStaff(user.role) || user.role === "admin"} />
        <OfferTerms application={application} />
        {user.role === "customer" ? <CustomerActions {...props} application={application} /> : <StaffActions {...props} application={application} />}
        <ApplicationHistory data={data} application={application} />
      </div>
    </DetailDialog>
  );
}

function ApplicationFacts({ application, data, staff }) {
  const customer = data.customers.find((item) => item.customerId === application.customerId);
  return (
    <div className="detail-list stack-top">
      <Detail label="Applicant" value={`${application.applicantName} (${application.customerId})`} />
      <Detail label="Paid into account" value={application.accountNumber} />
      <Detail label="Purpose" value={application.purpose} />
      <Detail label="Employment" value={application.employmentStatus} />
      <Detail label="Annual income" value={money(application.annualIncome)} />
      <Detail label="Monthly debt" value={money(application.monthlyDebt)} />
      <Detail label="Documents" value={application.documents} />
      <Detail label="Submitted" value={dateTime(application.submittedAt)} />
      {staff ? <Detail label="Contact" value={customer ? `${customer.email} - ${customer.mobile}` : "-"} /> : null}
      {application.creditScore ? (
        <>
          <Detail label="Credit score" value={`${application.creditScore} (grade ${application.riskGrade})`} />
          <Detail label="Debt-to-income" value={`${application.dti}%`} />
          <Detail label="Checked" value={dateTime(application.creditCheckedAt)} />
        </>
      ) : null}
    </div>
  );
}

function OfferTerms({ application }) {
  if (!application.approvedAmount) return null;
  const interest = application.monthlyPayment * application.approvedTermMonths - application.approvedAmount;
  return (
    <div className="offer-card stack-top" data-testid="loan-offer">
      <h3>Offer</h3>
      <div className="detail-list">
        <Detail label="Approved amount" value={money(application.approvedAmount)} />
        <Detail label="Term" value={`${application.approvedTermMonths} months`} />
        <Detail label="Interest rate" value={`${rate(application.interestRate)} APR`} />
        <Detail label="Monthly payment" value={money(application.monthlyPayment)} />
        <Detail label="Origination fee" value={money(application.originationFee)} />
        <Detail label="Total interest" value={money(interest)} />
        <Detail label="Offer valid until" value={dateTime(application.offerExpiresAt)} />
        <Detail label="Underwriter" value={application.underwriter || "-"} />
        <Detail label="Underwriter notes" value={application.underwriterComments || "-"} />
      </div>
    </div>
  );
}

function ApplicationHistory({ data, application }) {
  const entries = data.audit.filter((entry) => entry.action.includes(application.id) || (application.loanId && entry.action.includes(application.loanId)));
  if (!entries.length) return null;
  return (
    <div className="stack-top">
      <h3>History</h3>
      <div className="audit" data-testid="loan-application-history">
        {[...entries].reverse().map((entry, index) => <div className="audit-entry" key={`${entry.at}-${index}`}><strong>{entry.action}</strong><span className="muted">{entry.actor} - {dateTime(entry.at)}</span></div>)}
      </div>
    </div>
  );
}

// ---- customer actions ------------------------------------------------------

function CustomerActions({ application, actor, apply, notify, setModal, setSelectedLoanApplicationId, setSelectedLoanId }) {
  const [message, setMessage] = useState("");
  const [documents, setDocuments] = useState("");
  const [error, setError] = useState("");
  const [busy, run] = useAction({ apply, notify, setError });

  const canWithdraw = withdrawableLoanStatuses.includes(application.status);
  const reason = application.underwriterComments || application.officerComments || application.closedReason;

  function accept() {
    setModal({
      title: "Accept this loan offer?",
      body: `You will borrow ${money(application.approvedAmount)} over ${application.approvedTermMonths} months at ${rate(application.interestRate)} APR, repaying ${money(application.monthlyPayment)} a month. A ${money(application.originationFee)} origination fee is taken when the money is paid out.`,
      confirmText: "Accept offer",
      testId: "loan-accept-modal",
      onConfirm: async () => { setModal(null); await run(() => api.acceptLoanOffer(application.id, actor), `Offer accepted for ${application.id}.`); }
    });
  }

  function withdraw(label) {
    setModal({
      title: `${label}?`,
      body: `Application ${application.id} will be closed and no money will be paid out. You can apply again at any time.`,
      confirmText: label,
      testId: "loan-withdraw-modal",
      onConfirm: async () => { setModal(null); await run(() => api.withdrawLoanApplication(application.id, label, actor), `Application ${application.id} withdrawn.`); }
    });
  }

  return (
    <div className="stack-top" data-testid="loan-customer-actions">
      {application.status === "Needs More Info" ? (
        <div className="grid" data-testid="loan-respond-form">
          <div className="callout"><strong>{application.infoRequestedBy || "The lender"} needs more information</strong><p>{application.infoRequest}</p></div>
          <Field label="Your reply"><textarea data-testid="loan-response-message" value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <Field label="Extra documents (file names)"><input data-testid="loan-response-documents" value={documents} onChange={(e) => setDocuments(e.target.value)} /></Field>
          <p className="error" role="alert">{error}</p>
          <div className="actions"><button className="btn primary" data-testid="loan-send-response" disabled={busy} onClick={() => run(() => api.respondToLoanApplication(application.id, message, documents, actor), "Reply sent to the lender.")}><Send size={17} /> Send reply</button></div>
        </div>
      ) : null}
      {application.status === "Offer Issued" ? (
        <>
          <p className="error" role="alert">{error}</p>
          <div className="actions">
            <button className="btn danger" data-testid="loan-decline-offer" disabled={busy} onClick={() => withdraw("Decline offer")}><XCircle size={17} /> Decline offer</button>
            <button className="btn success" data-testid="loan-accept-offer" disabled={busy} onClick={accept}><CheckCircle2 size={17} /> Accept offer</button>
          </div>
        </>
      ) : null}
      {application.status === "Offer Accepted" ? <p className="muted">Offer accepted. Loan operations will pay the money into account {application.accountNumber} shortly.</p> : null}
      {application.status === "Disbursed" ? <div className="actions"><button className="btn primary" data-testid="loan-view-loan" onClick={() => { setSelectedLoanApplicationId(null); setSelectedLoanId(application.loanId); }}><Banknote size={17} /> View loan {application.loanId}</button></div> : null}
      {["Declined", "Withdrawn"].includes(application.status) ? <p className="muted" data-testid="loan-closed-reason">{application.status === "Declined" ? "Declined" : "Withdrawn"}: {reason || "No reason recorded."}</p> : null}
      {canWithdraw && !["Offer Issued"].includes(application.status) ? (
        <div className="actions"><button className="btn secondary" data-testid="loan-withdraw" disabled={busy} onClick={() => withdraw("Withdraw application")}><Undo2 size={17} /> Withdraw application</button></div>
      ) : null}
      {application.status !== "Needs More Info" && application.status !== "Offer Issued" ? <p className="error" role="alert">{error}</p> : null}
    </div>
  );
}

// ---- staff actions ---------------------------------------------------------

function StaffActions({ user, application, actor, data, apply, notify, setModal }) {
  const isOfficer = loanOfficerRoles.includes(user.role);
  const isUnderwriter = underwriterRoles.includes(user.role);
  const isOps = loanOpsRoles.includes(user.role);
  const [error, setError] = useState("");
  const [busy, run] = useAction({ apply, notify, setError });

  return (
    <div className="stack-top" data-testid="loan-staff-actions">
      {application.status === "Submitted" && isOfficer ? (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          <button className="btn primary" data-testid="loan-start-verification" disabled={busy} onClick={() => run(() => api.startLoanVerification(application.id, actor), `${application.id} picked up.`)}>Start verification</button>
        </div>
      ) : null}
      {application.status === "In Verification" && isOfficer ? <OfficerDesk application={application} actor={actor} run={run} busy={busy} setModal={setModal} setError={setError} /> : null}
      {application.status === "Pending Underwriting" && isUnderwriter ? <UnderwriterDesk application={application} actor={actor} run={run} busy={busy} setModal={setModal} setError={setError} /> : null}
      {application.status === "Offer Accepted" && isOps ? <DisburseDesk application={application} data={data} actor={actor} run={run} busy={busy} setModal={setModal} /> : null}
      {application.status === "Needs More Info" ? <div className="callout"><strong>Waiting for the customer</strong><p>{application.infoRequestedBy} asked: {application.infoRequest}</p></div> : null}
      {application.customerResponse && application.status !== "Needs More Info" ? <div className="callout"><strong>Customer reply</strong><p>{application.customerResponse}</p></div> : null}
      {application.status === "Pending Underwriting" ? <div className="callout"><strong>Officer recommendation: {application.recommendation}</strong><p>{application.officerComments}</p></div> : null}
      {["Declined", "Withdrawn"].includes(application.status) ? <p className="muted" data-testid="loan-closed-reason">{application.status}: {application.underwriterComments || application.officerComments || application.closedReason || "No reason recorded."}</p> : null}
      {application.status === "Disbursed" ? <p className="muted">Disbursed by {application.disbursedBy} on {dateTime(application.disbursedAt)} as loan {application.loanId}.</p> : null}
      <p className="error" role="alert">{error}</p>
    </div>
  );
}

function OfficerDesk({ application, actor, run, busy, setModal, setError }) {
  const [identity, setIdentity] = useState(Boolean(application.identityVerified));
  const [income, setIncome] = useState(Boolean(application.incomeVerified));
  const [notes, setNotes] = useState(application.verificationNotes || "");
  const [recommendation, setRecommendation] = useState("");
  const [comments, setComments] = useState("");
  const checked = Boolean(application.creditCheckedAt);
  const hardStop = checked && (application.riskGrade === "D" || application.dti > DTI_HARD_LIMIT);

  function needComments() {
    if (comments.trim()) return true;
    setError("Add a note in the comments box first.");
    return false;
  }

  function confirm(title, body, confirmText, call, message) {
    setModal({ title, body, confirmText, testId: "loan-officer-modal", onConfirm: async () => { setModal(null); await run(call, message); } });
  }

  return (
    <div className="grid" data-testid="loan-officer-desk">
      <h3>1. Verify the applicant</h3>
      <label className="checkbox-row"><input type="checkbox" data-testid="loan-identity-check" checked={identity} onChange={(e) => setIdentity(e.target.checked)} /> Identity confirmed against ID documents</label>
      <label className="checkbox-row"><input type="checkbox" data-testid="loan-income-check" checked={income} onChange={(e) => setIncome(e.target.checked)} /> Income and employment confirmed against payslips / statements</label>
      <Field label="Verification notes"><textarea data-testid="loan-verification-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button className="btn secondary" data-testid="loan-save-verification" disabled={busy} onClick={() => run(() => api.saveLoanVerification(application.id, { identityVerified: identity, incomeVerified: income, notes }, actor), "Verification saved.")}>Save verification</button>
      </div>

      <h3>2. Credit check</h3>
      {checked ? (
        <div className="callout" data-testid="loan-credit-result">
          Score <strong>{application.creditScore}</strong>, grade <strong>{application.riskGrade}</strong>, debt-to-income <strong>{application.dti}%</strong> at the requested terms.
          {application.riskGrade === "D" ? <p>Below the minimum score of {MIN_CREDIT_SCORE}. Policy allows a decline only.</p> : null}
          {application.dti > DTI_HARD_LIMIT ? <p>Debt-to-income is above {DTI_HARD_LIMIT}%. The underwriter cannot approve this as requested.</p> : application.dti > DTI_REFER_LIMIT ? <p>Debt-to-income is above {DTI_REFER_LIMIT}%. Refer with care.</p> : null}
        </div>
      ) : <p className="muted">Simulated bureau: the score comes from the last digit of the applicant's national ID (0 gives 560, each step adds 28, 9 gives 812).</p>}
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button className="btn secondary" data-testid="loan-run-credit-check" disabled={busy} onClick={() => run(() => api.runCreditCheck(application.id, actor), (result) => `Credit score ${result.creditScore}, grade ${result.riskGrade}.`)}>{checked ? "Re-run credit check" : "Run credit check"}</button>
      </div>

      <h3>3. Hand over</h3>
      <FormSelect label="Recommendation to underwriting" options={["Approve", "Decline"]} testId="loan-recommendation-select" value={recommendation} onChange={setRecommendation} />
      <Field label="Comments"><textarea data-testid="loan-officer-comments" value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
      <div className="actions">
        <button className="btn secondary" data-testid="loan-request-info" disabled={busy} onClick={() => needComments() && confirm("Ask the customer for more information?", "The application returns to the customer until they reply.", "Request info", () => api.decideLoanApplication(application.id, { decision: "Needs More Info", comments }, actor), "Information requested.")}>Request info</button>
        <button className="btn danger" data-testid="loan-officer-decline" disabled={busy} onClick={() => needComments() && confirm("Decline this application?", `Application ${application.id} will be closed as declined.`, "Decline", () => api.decideLoanApplication(application.id, { decision: "Declined", comments }, actor), `${application.id} declined.`)}><XCircle size={17} /> Decline</button>
        <button className="btn primary" data-testid="loan-refer" disabled={busy || hardStop && recommendation === "Approve"} onClick={() => {
          if (!recommendation) return setError("Choose a recommendation for the underwriter.");
          if (needComments()) confirm("Refer to underwriting?", `Recommendation: ${recommendation}. The underwriter makes the final decision.`, "Refer", () => api.referLoanApplication(application.id, recommendation, comments, actor), `${application.id} referred to underwriting.`);
        }}>Refer to underwriting</button>
      </div>
    </div>
  );
}

function UnderwriterDesk({ application, actor, run, busy, setModal, setError }) {
  const product = loanProducts[application.loanType];
  const [amount, setAmount] = useState(String(application.amount));
  const [term, setTerm] = useState(String(application.termMonths));
  const [comments, setComments] = useState("");

  const principal = Number(amount);
  const months = Number(term);
  const apr = interestRateFor(application.loanType, application.riskGrade, months);
  const valid = apr !== null && principal >= product.min && principal <= application.amount && Number.isInteger(months) && months >= product.minTerm && months <= product.maxTerm;
  const payment = valid ? monthlyPaymentFor(principal, apr, months) : 0;
  const dti = valid ? debtToIncome(application.annualIncome, application.monthlyDebt, payment) : null;
  const blocked = application.riskGrade === "D" ? `Credit score ${application.creditScore} is below ${MIN_CREDIT_SCORE}: decline only.` : dti !== null && dti > DTI_HARD_LIMIT ? `Debt-to-income ${dti}% is above the ${DTI_HARD_LIMIT}% limit. Lower the amount or lengthen the term.` : "";
  const counter = valid && principal < application.amount;

  function decide(decision, title, body, confirmText, message) {
    if (decision !== "Approved" && !comments.trim()) return setError("Comments are required for this decision.");
    setModal({
      title,
      body,
      confirmText,
      testId: "loan-underwriter-modal",
      onConfirm: async () => { setModal(null); await run(() => api.decideLoanApplication(application.id, { decision, comments, approvedAmount: principal, termMonths: months }, actor), message); }
    });
  }

  return (
    <div className="grid" data-testid="loan-underwriter-desk">
      <h3>Decision</h3>
      {application.recommendation ? <div className="callout"><strong>{application.officer} recommends: {application.recommendation}</strong><p>{application.officerComments}</p></div> : null}
      <div className="form-grid">
        <FormInput label="Approved amount ($)" type="number" testId="loan-approved-amount" value={amount} onChange={setAmount} />
        <FormInput label="Term (months)" type="number" testId="loan-approved-term" value={term} onChange={setTerm} />
        <Detail label="Rate for this grade" value={apr === null ? "Not offered" : `${rate(apr)} APR`} />
      </div>
      {valid ? (
        <div className="loan-estimate" data-testid="loan-pricing-preview">
          Monthly payment <strong>{money(payment)}</strong>, origination fee <strong>{money(originationFeeFor(principal))}</strong>, debt-to-income <strong>{dti}%</strong>.{counter ? " This is a counter-offer for less than was requested." : ""}
        </div>
      ) : <p className="muted">Amount must be between {money(product.min)} and {money(application.amount)}; term between {product.minTerm} and {product.maxTerm} months.</p>}
      {blocked ? <p className="error" data-testid="loan-policy-block">{blocked}</p> : null}
      <Field label="Comments"><textarea data-testid="loan-underwriter-comments" value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
      <div className="actions">
        <button className="btn secondary" data-testid="loan-uw-request-info" disabled={busy} onClick={() => decide("Needs More Info", "Ask the customer for more information?", "The application returns to the customer until they reply.", "Request info", "Information requested.")}>Request info</button>
        <button className="btn danger" data-testid="loan-uw-decline" disabled={busy} onClick={() => decide("Declined", "Decline this application?", `Application ${application.id} will be closed as declined.`, "Decline", `${application.id} declined.`)}><XCircle size={17} /> Decline</button>
        <button className="btn success" data-testid="loan-uw-approve" disabled={busy || !valid || Boolean(blocked)} onClick={() => decide("Approved", counter ? "Issue counter-offer?" : "Approve and issue offer?", `${money(principal)} over ${months} months at ${rate(apr)} APR, ${money(payment)} a month. The customer has 14 days to accept.`, counter ? "Issue counter-offer" : "Approve", `Offer issued for ${application.id}.`)}><CheckCircle2 size={17} /> {counter ? "Issue counter-offer" : "Approve"}</button>
      </div>
    </div>
  );
}

function DisburseDesk({ application, data, actor, run, busy, setModal }) {
  const account = data.accounts.find((item) => item.accountNumber === application.accountNumber);
  const closed = !account || account.status === "Closed";
  return (
    <div className="grid" data-testid="loan-disburse-desk">
      <h3>Disbursement</h3>
      <div className="detail-list">
        <Detail label="Pay into" value={account ? `${account.accountNumber} (${account.status})` : "Account missing"} />
        <Detail label="Credit" value={money(application.approvedAmount)} />
        <Detail label="Fee withheld" value={money(application.originationFee)} />
        <Detail label="Accepted" value={dateTime(application.acceptedAt)} />
      </div>
      {closed ? <p className="error">The account is closed. The customer must withdraw and re-apply with another account.</p> : null}
      <div className="actions">
        <button className="btn success" data-testid="loan-disburse" disabled={busy || closed} onClick={() => setModal({
          title: "Disburse funds?",
          body: `${money(application.approvedAmount)} will be credited to account ${application.accountNumber} and the ${money(application.originationFee)} origination fee debited. The repayment schedule starts today.`,
          confirmText: "Disburse",
          testId: "loan-disburse-modal",
          onConfirm: async () => { setModal(null); await run(() => api.disburseLoan(application.id, actor), (result) => `Loan ${result.loanId} disbursed.`); }
        })}><Banknote size={17} /> Disburse funds</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loan dialog: terms, schedule, repayments
// ---------------------------------------------------------------------------

function LoanDialog(props) {
  const { data, selectedId, setSelectedLoanId, modal } = props;
  const loan = selectedId ? data.loans.find((item) => item.id === selectedId) : null;
  if (!loan) return null;
  return (
    <DetailDialog
      testId="loan-dialog"
      title={`${loan.id} - ${loan.loanType}`}
      subtitle={`${money(loan.principal)} at ${rate(loan.interestRate)} APR over ${loan.termMonths} months`}
      status={<Status value={loan.status} />}
      blocked={Boolean(modal)}
      onClose={() => setSelectedLoanId(null)}
    >
      <LoanDetail {...props} loan={loan} />
    </DetailDialog>
  );
}

function LoanDetail({ loan, data, user, actor, apply, notify, setModal }) {
  const [error, setError] = useState("");
  const [busy, run] = useAction({ apply, notify, setError });
  const customer = data.customers.find((item) => item.customerId === loan.customerId);
  const schedule = data.loanInstallments.filter((item) => item.loanId === loan.id);
  const next = schedule.find((item) => item.status === "Scheduled");
  const today = loanToday(data.clockOffsetDays);
  const payFrom = data.accounts.filter((account) => account.customerId === loan.customerId && account.status === "Active");
  const [fromAccount, setFromAccount] = useState(loan.accountNumber);
  const chosen = payFrom.some((item) => item.accountNumber === fromAccount) ? fromAccount : payFrom[0]?.accountNumber || "";
  const isBorrower = user.role === "customer" && actor.customerId === loan.customerId;

  const fee = next ? lateFeeFor(next, today) : 0;
  const installmentTotal = next ? next.amountDue + fee : 0;
  const payoffTotal = next ? loan.outstandingPrincipal + next.interestDue + fee : 0;
  const paidTotal = schedule.reduce((sum, item) => sum + (item.status === "Paid" ? item.paidAmount : 0), 0);

  function pay(kind) {
    const total = kind === "Payoff" ? payoffTotal : installmentTotal;
    setModal({
      title: kind === "Payoff" ? "Settle this loan early?" : `Pay instalment ${next.number}?`,
      body: `${money(total)} will be taken from account ${chosen}${fee ? `, including a ${money(fee)} late fee` : ""}.${kind === "Payoff" ? " This repays the full balance and closes the loan." : ""}`,
      confirmText: kind === "Payoff" ? "Settle loan" : "Pay now",
      testId: "loan-payment-modal",
      onConfirm: async () => { setModal(null); await run(() => api.payLoan(loan.id, kind, chosen, actor), (result) => (result.paidOff ? `Loan ${loan.id} paid off.` : `Payment of ${money(result.transaction.amount)} received.`)); }
    });
  }

  return (
    <div data-testid="loan-detail">
      <div className="detail-list">
        <Detail label="Borrower" value={customer ? `${customer.firstName} ${customer.lastName} (${loan.customerId})` : loan.customerId} />
        <Detail label="Account" value={loan.accountNumber} />
        <Detail label="Disbursed" value={dateTime(loan.disbursedAt)} />
        <Detail label="Monthly payment" value={money(loan.monthlyPayment)} />
        <Detail label="Outstanding principal" value={money(loan.outstandingPrincipal)} />
        <Detail label="Instalments paid" value={`${loan.paidInstallments} of ${loan.termMonths}`} />
        <Detail label="Origination fee" value={money(loan.originationFee)} />
        <Detail label="Repaid so far" value={money(paidTotal)} />
        <Detail label="Application" value={loan.applicationId} />
      </div>

      {isBorrower && loan.status === "Active" && next ? (
        <div className="offer-card stack-top" data-testid="loan-repay">
          <h3>Repay</h3>
          <div className="form-grid">
            <FormSelect label="Pay from" options={payFrom.map((item) => item.accountNumber)} testId="loan-pay-account" value={chosen} onChange={setFromAccount} />
            <Detail label="Next instalment" value={`${money(next.amountDue)} due ${dateOnly(next.dueDate)}`} />
            <Detail label="Late fee" value={fee ? `${money(fee)}` : "None"} />
          </div>
          <p className="muted">{installmentLabel(next, today) === "Overdue" ? `This instalment is overdue. A ${money(LATE_FEE)} late fee applies once it is more than 5 days late.` : "Pay early or on time to avoid fees."}</p>
          <p className="error" role="alert">{error}</p>
          <div className="actions">
            <button className="btn secondary" data-testid="loan-settle" disabled={busy || !chosen} onClick={() => pay("Payoff")}>Settle early ({money(payoffTotal)})</button>
            <button className="btn primary" data-testid="loan-pay-installment" disabled={busy || !chosen} onClick={() => pay("Installment")}><Banknote size={17} /> Pay {money(installmentTotal)}</button>
          </div>
        </div>
      ) : null}

      <h3 className="stack-top">Repayment schedule</h3>
      <div className="table-wrap">
        <table data-testid="loan-schedule">
          <thead><tr><th>#</th><th>Due</th><th>Principal</th><th>Interest</th><th>Payment</th><th>Status</th><th>Paid</th></tr></thead>
          <tbody>{schedule.map((item) => {
            const label = installmentLabel(item, today);
            return (
              <tr key={item.id} data-testid={`installment-row-${item.number}`}>
                <td>{item.number}</td>
                <td>{dateOnly(item.dueDate)}</td>
                <td>{money(item.principalDue)}</td>
                <td>{money(item.interestDue)}</td>
                <td>{money(item.amountDue)}{item.lateFee ? <><br /><span className="muted">+ {money(item.lateFee)} late fee</span></> : null}</td>
                <td><Status value={label} /></td>
                <td>{item.paidAt ? <>{item.status === "Prepaid" ? "Settled early" : money(item.paidAmount)}<br /><span className="muted">{dateTime(item.paidAt)}</span></> : "-"}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
