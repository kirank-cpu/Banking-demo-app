import { addAudit, insertRow, nextReference, query, queryOne, updateRow } from "./db.js";
import {
  DTI_HARD_LIMIT,
  MIN_CREDIT_SCORE,
  OFFER_VALID_DAYS,
  buildSchedule,
  creditScoreFor,
  debtToIncome,
  interestRateFor,
  lateFeeFor,
  loanOfficerRoles,
  loanOpsRoles,
  loanProducts,
  loanToday,
  monthlyPaymentFor,
  originationFeeFor,
  riskGradeFor,
  underwriterRoles,
  validateLoanApplication,
  withdrawableLoanStatuses
} from "./rules.js";

/**
 * Lending routes. They live here rather than in app.js to keep that file about
 * accounts; the few helpers they share with it are handed in.
 *
 * Roles come from the client (`actor.role`) because the demo has no real
 * authentication - see the README. The checks still make the API behave like a
 * system with separation of duties, which is what testers want to exercise.
 */
export function registerLoanRoutes({ apiRouter, handle, RequestError, inTransaction }) {
  const forbidden = (message) => Object.assign(new RequestError(message), { status: 403 });

  function requireRole(actor, roles, what) {
    if (!roles.includes(actor?.role)) throw forbidden(`Your role cannot ${what}.`);
  }

  async function loadApplication(tx, id) {
    const application = await queryOne(tx, "SELECT * FROM loanApplications WHERE id = ?", [id]);
    if (!application) throw new RequestError("Loan application not found.");
    return application;
  }

  function requireStatus(application, statuses, what) {
    if (!statuses.includes(application.status)) throw new RequestError(`Loan application ${application.id} is ${application.status.toLowerCase()}, so you cannot ${what}.`);
  }

  function requireOwner(application, actor) {
    if (actor?.role === "customer" && actor.customerId !== application.customerId) throw forbidden("This loan application belongs to another customer.");
    if (actor?.role !== "customer") throw forbidden("Only the customer can do this.");
  }

  const nameOf = (actor, fallback) => actor?.name || actor?.username || fallback;

  // ---- customer applies ---------------------------------------------------

  apiRouter.post("/loan-applications", handle(async (request) => {
    const { form = {}, actor = {} } = request.body || {};
    if (actor.role !== "customer") throw forbidden("Only account holders can apply for a loan.");
    const now = new Date().toISOString();

    return inTransaction(async (tx) => {
      const account = await queryOne(tx, "SELECT * FROM accounts WHERE accountNumber = ?", [String(form.accountNumber || "")]);
      if (account && account.customerId !== actor.customerId) throw forbidden("That account does not belong to you.");
      const applications = await query(tx, "SELECT loanType, status FROM loanApplications WHERE customerId = ?", [actor.customerId]);
      const loans = await query(tx, "SELECT status FROM loans WHERE customerId = ?", [actor.customerId]);
      const problem = validateLoanApplication(form, { account, applications, loans });
      if (problem) throw new RequestError(problem);

      const customer = await queryOne(tx, "SELECT firstName, lastName FROM customers WHERE customerId = ?", [actor.customerId]);
      const id = await nextReference(tx, "LAP", "loanApplications");
      const applicantName = customer ? `${customer.firstName} ${customer.lastName}` : nameOf(actor);
      await insertRow(tx, "loanApplications", {
        id,
        ownerUsername: actor.username,
        customerId: actor.customerId,
        applicantName,
        accountNumber: account.accountNumber,
        loanType: form.loanType,
        purpose: String(form.purpose).trim(),
        amount: Number(form.amount),
        termMonths: Number(form.termMonths),
        employmentStatus: form.employmentStatus,
        annualIncome: Number(form.annualIncome),
        monthlyDebt: Number(form.monthlyDebt),
        documents: String(form.documents || "").trim() || "No documents attached",
        status: "Submitted",
        submittedAt: now
      });
      await addAudit(tx, now, applicantName, `Loan application ${id} submitted (${form.loanType}, $${Number(form.amount).toLocaleString("en-US")})`);
      return { id };
    });
  }));

  // ---- loan officer: verification and referral ----------------------------

  apiRouter.post("/loan-applications/:id/start", handle(async (request) => {
    const { actor = {} } = request.body || {};
    requireRole(actor, loanOfficerRoles, "start verification");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireStatus(application, ["Submitted"], "start verification");
      await updateRow(tx, "loanApplications", "id", application.id, { status: "In Verification", officer: nameOf(actor) });
      await addAudit(tx, now, nameOf(actor), `Loan application ${application.id} picked up for verification`);
      return { id: application.id };
    });
  }));

  apiRouter.post("/loan-applications/:id/verification", handle(async (request) => {
    const { actor = {}, identityVerified, incomeVerified, notes = "" } = request.body || {};
    requireRole(actor, loanOfficerRoles, "record verification");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireStatus(application, ["In Verification"], "record verification");
      await updateRow(tx, "loanApplications", "id", application.id, {
        identityVerified: identityVerified ? 1 : 0,
        incomeVerified: incomeVerified ? 1 : 0,
        verificationNotes: String(notes).trim()
      });
      await addAudit(tx, now, nameOf(actor), `Loan application ${application.id} verification saved (identity ${identityVerified ? "verified" : "pending"}, income ${incomeVerified ? "verified" : "pending"})`);
      return { id: application.id };
    });
  }));

  apiRouter.post("/loan-applications/:id/credit-check", handle(async (request) => {
    const { actor = {} } = request.body || {};
    requireRole(actor, loanOfficerRoles, "run a credit check");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireStatus(application, ["In Verification"], "run a credit check");
      const customer = await queryOne(tx, "SELECT nationalId FROM customers WHERE customerId = ?", [application.customerId]);
      const creditScore = creditScoreFor(customer?.nationalId);
      const riskGrade = riskGradeFor(creditScore);
      const rate = interestRateFor(application.loanType, riskGrade, application.termMonths);
      const payment = rate === null ? 0 : monthlyPaymentFor(application.amount, rate, application.termMonths);
      const dti = debtToIncome(application.annualIncome, application.monthlyDebt, payment);
      await updateRow(tx, "loanApplications", "id", application.id, { creditScore, riskGrade, dti, creditCheckedAt: now });
      await addAudit(tx, now, nameOf(actor), `Credit check run for loan application ${application.id}: score ${creditScore}, grade ${riskGrade}, DTI ${dti}%`);
      return { id: application.id, creditScore, riskGrade, dti };
    });
  }));

  // ---- decisions: officer (decline / ask), underwriter (all) --------------

  apiRouter.post("/loan-applications/:id/refer", handle(async (request) => {
    const { actor = {}, recommendation, comments = "" } = request.body || {};
    requireRole(actor, loanOfficerRoles, "refer applications to underwriting");
    if (!["Approve", "Decline"].includes(recommendation)) throw new RequestError("Choose a recommendation for the underwriter.");
    if (!String(comments).trim()) throw new RequestError("Add a short note for the underwriter.");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireStatus(application, ["In Verification"], "refer it");
      if (!application.identityVerified || !application.incomeVerified) throw new RequestError("Verify the applicant's identity and income before referring.");
      if (!application.creditCheckedAt) throw new RequestError("Run the credit check before referring.");
      await updateRow(tx, "loanApplications", "id", application.id, { status: "Pending Underwriting", recommendation, officerComments: String(comments).trim(), referredAt: now });
      await addAudit(tx, now, nameOf(actor), `Loan application ${application.id} referred to underwriting (recommend ${recommendation})`);
      return { id: application.id };
    });
  }));

  apiRouter.post("/loan-applications/:id/decision", handle(async (request) => {
    const { actor = {}, decision, comments = "", approvedAmount, termMonths } = request.body || {};
    if (!["Approved", "Declined", "Needs More Info"].includes(decision)) throw new RequestError("Unknown decision.");
    const isUnderwriter = underwriterRoles.includes(actor.role);
    const isOfficer = loanOfficerRoles.includes(actor.role);
    if (!isUnderwriter && !isOfficer) throw forbidden("Your role cannot decide loan applications.");
    if (decision === "Approved" && !isUnderwriter) throw forbidden("Only an underwriter can approve a loan.");
    if (["Declined", "Needs More Info"].includes(decision) && !String(comments).trim()) throw new RequestError("Comments are required for this decision.");
    const now = new Date().toISOString();
    const who = nameOf(actor);

    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      // Underwriters work the referred queue; the officer's own early exits happen before it.
      const allowed = actor.role === "admin" ? ["In Verification", "Pending Underwriting"] : isUnderwriter ? ["Pending Underwriting"] : ["In Verification"];
      requireStatus(application, allowed, `${decision === "Approved" ? "approve" : decision === "Declined" ? "decline" : "request information on"} it`);

      if (decision === "Needs More Info") {
        await updateRow(tx, "loanApplications", "id", application.id, { status: "Needs More Info", infoRequest: String(comments).trim(), infoRequestedBy: who });
        await addAudit(tx, now, who, `Loan application ${application.id} returned to the customer for more information`);
        return { id: application.id, decision };
      }

      if (decision === "Declined") {
        const patch = isUnderwriter ? { underwriter: who, underwriterComments: String(comments).trim() } : { officerComments: String(comments).trim() };
        await updateRow(tx, "loanApplications", "id", application.id, { ...patch, status: "Declined", decisionAt: now });
        await addAudit(tx, now, who, `Loan application ${application.id} declined`);
        return { id: application.id, decision };
      }

      // Approval: policy is re-checked here, not trusted from the form.
      if (!application.creditCheckedAt) throw new RequestError("A credit check is required before approval.");
      if (application.officer && application.officer === who) throw forbidden("You verified this application, so someone else must approve it.");
      if (!application.identityVerified || !application.incomeVerified) throw new RequestError("Identity and income must be verified before approval.");
      if (application.riskGrade === "D" || application.creditScore < MIN_CREDIT_SCORE) throw new RequestError(`Credit score ${application.creditScore} is below the minimum of ${MIN_CREDIT_SCORE}. This application can only be declined.`);

      const product = loanProducts[application.loanType];
      const amount = Number(approvedAmount ?? application.amount);
      const term = Number(termMonths ?? application.termMonths);
      if (!Number.isFinite(amount) || amount < product.min) throw new RequestError(`Approved amount must be at least $${product.min.toLocaleString("en-US")}.`);
      if (amount > application.amount) throw new RequestError("The approved amount cannot exceed what the customer asked for.");
      if (!Number.isInteger(term) || term < product.minTerm || term > product.maxTerm) throw new RequestError(`Term must be between ${product.minTerm} and ${product.maxTerm} months.`);

      const rate = interestRateFor(application.loanType, application.riskGrade, term);
      const payment = monthlyPaymentFor(amount, rate, term);
      const dti = debtToIncome(application.annualIncome, application.monthlyDebt, payment);
      if (dti > DTI_HARD_LIMIT) throw new RequestError(`Debt-to-income would be ${dti}%, above the ${DTI_HARD_LIMIT}% limit. Lower the amount or lengthen the term.`);

      const expires = new Date(Date.now() + OFFER_VALID_DAYS * 86400000).toISOString();
      await updateRow(tx, "loanApplications", "id", application.id, {
        status: "Offer Issued",
        underwriter: who,
        underwriterComments: String(comments).trim() || "Approved within policy.",
        decisionAt: now,
        approvedAmount: amount,
        approvedTermMonths: term,
        interestRate: rate,
        monthlyPayment: payment,
        originationFee: originationFeeFor(amount),
        dti,
        offerExpiresAt: expires
      });
      await addAudit(tx, now, who, `Loan application ${application.id} approved - offer of $${amount.toLocaleString("en-US")} over ${term} months at ${rate}% issued${amount < application.amount ? " (counter-offer)" : ""}`);
      return { id: application.id, decision, approvedAmount: amount, interestRate: rate, monthlyPayment: payment };
    });
  }));

  // ---- customer: respond, accept, withdraw --------------------------------

  apiRouter.post("/loan-applications/:id/respond", handle(async (request) => {
    const { actor = {}, message, documents = "" } = request.body || {};
    if (!String(message || "").trim()) throw new RequestError("Write a reply to the lender's question.");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireOwner(application, actor);
      requireStatus(application, ["Needs More Info"], "send more information");
      const merged = [application.documents, String(documents).trim()].filter((part) => part && part !== "No documents attached").join(", ");
      await updateRow(tx, "loanApplications", "id", application.id, {
        status: application.officer ? "In Verification" : "Submitted",
        customerResponse: String(message).trim(),
        documents: merged || "No documents attached"
      });
      await addAudit(tx, now, application.applicantName, `Loan application ${application.id} updated by the customer with the requested information`);
      return { id: application.id };
    });
  }));

  apiRouter.post("/loan-applications/:id/accept", handle(async (request) => {
    const { actor = {} } = request.body || {};
    const now = new Date().toISOString();
    const result = await inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireOwner(application, actor);
      requireStatus(application, ["Offer Issued"], "accept an offer");
      // Expiry follows the loan calendar so the admin's demo clock can test it.
      const settings = await queryOne(tx, "SELECT value FROM settings WHERE key = 'clockOffsetDays'");
      const today = loanToday(Number(settings?.value) || 0, new Date(now));
      if (application.offerExpiresAt && application.offerExpiresAt.slice(0, 10) < today) {
        // Close it in its own right (not by throwing, which would roll this back) so the product slot frees up.
        await updateRow(tx, "loanApplications", "id", application.id, { status: "Withdrawn", closedReason: "Offer expired", decisionAt: now });
        await addAudit(tx, now, application.applicantName, `Loan application ${application.id} closed - offer expired`);
        return { expired: true };
      }
      await updateRow(tx, "loanApplications", "id", application.id, { status: "Offer Accepted", acceptedAt: now });
      await addAudit(tx, now, application.applicantName, `Loan application ${application.id} offer accepted`);
      return { id: application.id };
    });
    if (result.expired) throw new RequestError("This offer has expired and the application has been closed. Apply again to get a new offer.");
    return result;
  }));

  apiRouter.post("/loan-applications/:id/withdraw", handle(async (request) => {
    const { actor = {}, reason = "" } = request.body || {};
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireOwner(application, actor);
      requireStatus(application, withdrawableLoanStatuses, "withdraw it");
      await updateRow(tx, "loanApplications", "id", application.id, { status: "Withdrawn", closedReason: String(reason).trim() || "Withdrawn by customer", decisionAt: now });
      await addAudit(tx, now, application.applicantName, `Loan application ${application.id} withdrawn by the customer`);
      return { id: application.id };
    });
  }));

  // ---- loan operations: disbursement --------------------------------------

  apiRouter.post("/loan-applications/:id/disburse", handle(async (request) => {
    const { actor = {} } = request.body || {};
    requireRole(actor, loanOpsRoles, "disburse loans");
    const now = new Date().toISOString();
    const who = nameOf(actor);

    return inTransaction(async (tx) => {
      const application = await loadApplication(tx, request.params.id);
      requireStatus(application, ["Offer Accepted"], "disburse it");
      const account = await queryOne(tx, "SELECT * FROM accounts WHERE accountNumber = ?", [application.accountNumber]);
      if (!account || account.status === "Closed") throw new RequestError("The disbursement account is closed. Ask the customer to nominate another account.");

      const principal = application.approvedAmount;
      const fee = application.originationFee || 0;
      const loanId = await nextReference(tx, "LN", "loans");
      const disbursedOn = now.slice(0, 10);

      const credit = {
        id: await nextReference(tx, "TXN", "transactions"),
        accountNumber: account.accountNumber,
        type: "Loan Disbursement",
        direction: "Credit",
        amount: principal,
        balanceAfter: account.currentBalance + principal,
        description: `${application.loanType} ${loanId} disbursed`,
        status: "Completed",
        createdBy: who,
        createdAt: now
      };
      await insertRow(tx, "transactions", credit);

      let balance = credit.balanceAfter;
      if (fee > 0) {
        balance -= fee;
        await insertRow(tx, "transactions", {
          id: await nextReference(tx, "TXN", "transactions"),
          accountNumber: account.accountNumber,
          type: "Service Fee",
          direction: "Debit",
          amount: fee,
          balanceAfter: balance,
          description: `Loan origination fee for ${loanId}`,
          status: "Completed",
          createdBy: who,
          createdAt: now
        });
      }
      await updateRow(tx, "accounts", "accountNumber", account.accountNumber, {
        currentBalance: balance,
        availableBalance: balance,
        status: account.status === "Pending Funding" ? "Active" : account.status
      });

      await insertRow(tx, "loans", {
        id: loanId,
        applicationId: application.id,
        customerId: application.customerId,
        accountNumber: account.accountNumber,
        loanType: application.loanType,
        principal,
        interestRate: application.interestRate,
        termMonths: application.approvedTermMonths,
        monthlyPayment: application.monthlyPayment,
        originationFee: fee,
        status: "Active",
        disbursedAt: now,
        outstandingPrincipal: principal,
        paidInstallments: 0,
        closedAt: "",
        disbursementTransactionId: credit.id
      });
      for (const row of buildSchedule(principal, application.interestRate, application.approvedTermMonths, disbursedOn)) {
        await insertRow(tx, "loanInstallments", { ...row, id: `${loanId}-${String(row.number).padStart(3, "0")}`, loanId, status: "Scheduled", paidAt: "", paidAmount: 0, lateFee: 0, paymentTransactionId: "" });
      }

      await updateRow(tx, "loanApplications", "id", application.id, { status: "Disbursed", disbursedBy: who, disbursedAt: now, loanId });
      await addAudit(tx, now, who, `Loan ${loanId} disbursed: $${principal.toLocaleString("en-US")} credited to account ${account.accountNumber}`);
      return { id: application.id, loanId };
    });
  }));

  // ---- customer: repayments ------------------------------------------------

  apiRouter.post("/loans/:id/payments", handle(async (request) => {
    const { actor = {}, kind, fromAccountNumber } = request.body || {};
    if (actor.role !== "customer") throw forbidden("Only the borrower can make a repayment.");
    if (!["Installment", "Payoff"].includes(kind)) throw new RequestError("Choose whether to pay the next instalment or settle the loan.");
    const now = new Date().toISOString();

    return inTransaction(async (tx) => {
      const loan = await queryOne(tx, "SELECT * FROM loans WHERE id = ?", [request.params.id]);
      if (!loan) throw new RequestError("Loan not found.");
      if (loan.customerId !== actor.customerId) throw forbidden("This loan belongs to another customer.");
      if (loan.status !== "Active") throw new RequestError(`Loan ${loan.id} is already ${loan.status.toLowerCase()}.`);

      const account = await queryOne(tx, "SELECT * FROM accounts WHERE accountNumber = ?", [String(fromAccountNumber || loan.accountNumber)]);
      if (!account || account.customerId !== loan.customerId) throw new RequestError("Choose one of your own accounts to pay from.");
      if (account.status !== "Active") throw new RequestError("The paying account must be active.");

      const installments = await query(tx, "SELECT * FROM loanInstallments WHERE loanId = ? AND status = 'Scheduled' ORDER BY number", [loan.id]);
      const next = installments[0];
      if (!next) throw new RequestError("This loan has no instalments left to pay.");

      const settings = await queryOne(tx, "SELECT value FROM settings WHERE key = 'clockOffsetDays'");
      const today = loanToday(Number(settings?.value) || 0);
      const lateFee = lateFeeFor(next, today);

      const settling = kind === "Payoff";
      const principalPaid = settling ? loan.outstandingPrincipal : next.principalDue;
      const amountDue = Math.round((principalPaid + next.interestDue) * 100) / 100;
      const total = Math.round((amountDue + lateFee) * 100) / 100;
      if (account.availableBalance < total) throw new RequestError(`Insufficient balance. This payment is $${total.toFixed(2)}.`);

      const balanceAfter = Math.round((account.currentBalance - total) * 100) / 100;
      const txn = {
        id: await nextReference(tx, "TXN", "transactions"),
        accountNumber: account.accountNumber,
        type: "Loan Repayment",
        direction: "Debit",
        amount: total,
        balanceAfter,
        description: `${loan.id} ${settling ? "early settlement" : `instalment ${next.number} of ${loan.termMonths}`}${lateFee ? ` incl. $${lateFee} late fee` : ""}`,
        status: "Completed",
        createdBy: actor.name || "Customer",
        createdAt: now
      };
      await insertRow(tx, "transactions", txn);
      await updateRow(tx, "accounts", "accountNumber", account.accountNumber, { currentBalance: balanceAfter, availableBalance: balanceAfter });

      await updateRow(tx, "loanInstallments", "id", next.id, { principalDue: principalPaid, amountDue, status: "Paid", paidAt: now, paidAmount: total, lateFee, paymentTransactionId: txn.id });
      if (settling) {
        for (const later of installments.slice(1)) await updateRow(tx, "loanInstallments", "id", later.id, { status: "Prepaid", paidAt: now, paymentTransactionId: txn.id });
      }

      const remaining = Math.round((loan.outstandingPrincipal - principalPaid) * 100) / 100;
      const finished = settling || installments.length === 1;
      await updateRow(tx, "loans", "id", loan.id, {
        outstandingPrincipal: finished ? 0 : remaining,
        paidInstallments: loan.paidInstallments + 1,
        status: finished ? "Paid Off" : "Active",
        closedAt: finished ? now : ""
      });
      await addAudit(tx, now, actor.name || "Customer", `${settling ? "Early settlement" : `Instalment ${next.number}`} of $${total.toFixed(2)} paid on loan ${loan.id}${finished ? " - loan paid off" : ""}`);
      return { id: loan.id, transaction: txn, paidOff: finished };
    });
  }));

  // ---- admin: demo clock ---------------------------------------------------

  apiRouter.post("/demo-clock", handle(async (request) => {
    const { actor = {}, days } = request.body || {};
    requireRole(actor, ["admin"], "change the demo clock");
    const offset = Number(days);
    if (!Number.isInteger(offset) || offset < 0 || offset > 3650) throw new RequestError("Enter a whole number of days between 0 and 3650.");
    const now = new Date().toISOString();
    return inTransaction(async (tx) => {
      await tx.execute({ sql: "INSERT INTO settings (key, value) VALUES ('clockOffsetDays', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [String(offset)] });
      await addAudit(tx, now, nameOf(actor), offset ? `Demo clock moved ${offset} days ahead so repayment due dates can be tested` : "Demo clock reset to the real date");
      return { clockOffsetDays: offset };
    });
  }));
}
