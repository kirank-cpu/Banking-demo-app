// Shared between the Express API and the React client so the browser and the
// database never disagree about what a valid request looks like.

export const accountTypes = ["Savings", "Checking", "Current"];
export const branches = ["Downtown", "North Park", "West End", "Digital"];
export const transactionTypes = ["Initial Funding", "Cash Deposit", "Withdrawal", "Internal Transfer", "External Transfer", "Service Fee", "Interest Credit", "Refund", "Closure Payout", "Loan Disbursement", "Loan Repayment"];
export const debitTypes = ["Withdrawal", "Service Fee", "Closure Payout", "External Transfer", "Loan Repayment"];

// Transfers are posted by their own endpoint, which writes both sides of a
// same-bank move. Keeping them out of the teller's manual form stops anyone
// creating a one-sided transfer that leaves the ledger unbalanced.
export const transferTransactionTypes = ["Internal Transfer", "External Transfer"];
export const tellerTransactionTypes = transactionTypes.filter((type) => !["Initial Funding", "Closure Payout", "Loan Disbursement", "Loan Repayment", ...transferTransactionTypes].includes(type));

export const transferTypes = ["Same bank", "Other bank"];

export const closureReasons = ["Moving to another bank", "Duplicate account", "High fees", "Relocating abroad", "Account no longer needed", "Other"];
export const payoutMethods = ["Transfer to another bank account", "Cashier's cheque by post", "Cash at branch"];
export const openClosureStatuses = ["Submitted", "Under Review", "Needs More Info"];

export const applicationRequiredFields = ["firstName", "lastName", "dob", "gender", "email", "mobile", "address", "city", "state", "zip", "nationalId", "idType", "idNumber", "occupation", "employer", "income", "accountType", "initialDeposit", "branch"];

export function ageFromDob(dob) {
  const birth = new Date(dob);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const month = today.getMonth() - birth.getMonth();
  if (month < 0 || (month === 0 && today.getDate() < birth.getDate())) age -= 1;
  return age;
}

export function validateApplication(form, applications) {
  if (applicationRequiredFields.some((field) => !String(form[field] ?? "").trim())) return "Please complete all required fields.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return "Enter a valid email address.";
  if (!/^\d{10}$/.test(form.mobile)) return "Mobile number must be 10 digits.";
  if (ageFromDob(form.dob) < 18) return "Applicant must be at least 18 years old.";
  if (Number(form.initialDeposit) < 100) return "Initial deposit must be at least $100.";
  if (Number(form.income) <= 0) return "Annual income must be greater than zero.";
  if (!form.terms) return "Confirm the customer details before submitting.";
  if (applications.some((app) => String(app.email || "").toLowerCase() === String(form.email).toLowerCase() || app.nationalId === form.nationalId)) return "An application already exists for this email or national ID.";
  return "";
}

/**
 * @param form     the transfer being requested
 * @param account  the source account row (undefined when not found)
 * @param accounts every account at this bank, used to resolve a same-bank destination
 */
export function validateTransfer(form, account, accounts) {
  if (!account) return "Select the account to transfer from.";
  if (account.status === "Closed") return "This account is closed and cannot send transfers.";
  if (account.status !== "Active") return "This account is not active yet, so it cannot send transfers.";
  if (!transferTypes.includes(form.transferType)) return "Choose whether the money is going to this bank or another bank.";

  const destination = String(form.toAccountNumber || "").trim();
  if (!destination) return "Enter the destination account number.";

  const amount = Number(form.amount);
  if (!Number.isFinite(amount) || amount <= 0) return "Amount must be greater than zero.";
  if (amount > account.availableBalance) return "Insufficient balance for this transfer.";

  if (form.transferType === "Same bank") {
    if (destination === account.accountNumber) return "Choose a different account to transfer to.";
    const target = accounts.find((item) => item.accountNumber === destination);
    if (!target) return "No account at this bank matches that account number.";
    if (target.status === "Closed") return "The destination account is closed.";
  } else {
    if (!/^\d{6,}$/.test(destination)) return "Destination account number must be at least 6 digits.";
    if (!String(form.beneficiaryName || "").trim()) return "Enter the beneficiary name.";
    if (!String(form.bankName || "").trim()) return "Enter the destination bank name.";
    if (!/^[A-Za-z0-9]{6,15}$/.test(String(form.routingNumber || "").trim())) return "Enter a valid routing / IFSC code (6-15 letters or digits).";
  }

  if (!form.confirm) return "Confirm the transfer details before sending.";
  return "";
}

/**
 * @param form    the closure request being submitted
 * @param account the account row it targets (undefined when not found)
 * @param requests every existing closure request, used to block duplicates
 * @param loans    every loan, used to block closing an account that still services one
 */
export function validateClosureRequest(form, account, requests, loans = []) {
  if (!account) return "Select the account you want to close.";
  if (account.status === "Closed") return "This account is already closed.";
  if (loans.some((loan) => loan.accountNumber === account.accountNumber && loan.status === "Active")) return "This account is linked to an active loan. Repay the loan before closing the account.";
  if (!form.reason) return "Select a reason for closing the account.";
  if (!closureReasons.includes(form.reason)) return "Select a valid closure reason.";
  if (form.reason === "Other" && !String(form.details || "").trim()) return "Describe your reason when selecting 'Other'.";
  if (!form.payoutMethod) return "Select how the remaining balance should be paid out.";
  if (!payoutMethods.includes(form.payoutMethod)) return "Select a valid payout method.";
  if (form.payoutMethod === "Transfer to another bank account" && !/^\d{6,}$/.test(String(form.payoutReference || "").trim())) return "Enter the destination account number (at least 6 digits).";
  if (!form.confirm) return "Confirm that you want to close this account.";
  if (requests.some((request) => request.accountNumber === account.accountNumber && openClosureStatuses.includes(request.status))) return "A closure request for this account is already in progress.";
  return "";
}

// ---------------------------------------------------------------------------
// Lending
// ---------------------------------------------------------------------------

export const loanProducts = {
  "Personal Loan": { min: 1000, max: 50000, minTerm: 6, maxTerm: 60, baseRate: 9.5 },
  "Auto Loan": { min: 5000, max: 80000, minTerm: 12, maxTerm: 84, baseRate: 6.9 },
  "Home Improvement Loan": { min: 5000, max: 100000, minTerm: 12, maxTerm: 120, baseRate: 7.5 },
  "Education Loan": { min: 2000, max: 60000, minTerm: 12, maxTerm: 120, baseRate: 5.5 },
  "Business Loan": { min: 5000, max: 150000, minTerm: 12, maxTerm: 84, baseRate: 10.5 }
};
export const loanTypes = Object.keys(loanProducts);
export const employmentStatuses = ["Employed full-time", "Employed part-time", "Self-employed", "Retired", "Student", "Unemployed"];

/** Applications that still need somebody to act. A customer can only have one open per product. */
export const openLoanApplicationStatuses = ["Submitted", "In Verification", "Needs More Info", "Pending Underwriting", "Offer Issued", "Offer Accepted"];
/** Statuses in which the customer may still pull out. */
export const withdrawableLoanStatuses = openLoanApplicationStatuses;

export const MIN_LOAN_INCOME = 15000;
export const MAX_ACTIVE_LOANS = 3;
export const DTI_REFER_LIMIT = 43; // above this the officer should think twice
export const DTI_HARD_LIMIT = 50; // above this underwriting cannot approve
export const MIN_CREDIT_SCORE = 600; // grade D, below this nothing can be approved
export const LATE_FEE = 25;
export const GRACE_DAYS = 5;
export const OFFER_VALID_DAYS = 14;

/** Roles that may take each lending action. Enforced by the API; the UI hides what it cannot do. */
export const loanOfficerRoles = ["loanofficer", "admin"];
export const underwriterRoles = ["underwriter", "admin"];
export const loanOpsRoles = ["loanops", "admin"];

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Stand-in for a credit bureau, and deliberately predictable so testers can steer
 * the outcome: the score comes from the last digit of the applicant's national ID.
 * 0 -> 560, 1 -> 588 ... 9 -> 812. Scores under 600 (IDs ending 0 or 1) are grade D and cannot be approved.
 */
export function creditScoreFor(nationalId) {
  const digits = String(nationalId || "").replace(/\D/g, "");
  if (!digits) return 650;
  return 560 + Number(digits[digits.length - 1]) * 28;
}

export function riskGradeFor(score) {
  if (score >= 740) return "A";
  if (score >= 680) return "B";
  if (score >= MIN_CREDIT_SCORE) return "C";
  return "D";
}

const gradeSpread = { A: 0, B: 2, C: 4.5 };

/** Annual percentage rate for a product, risk grade and term. Grade D is not priced. */
export function interestRateFor(loanType, grade, termMonths) {
  const product = loanProducts[loanType];
  if (!product || !(grade in gradeSpread)) return null;
  return round2(product.baseRate + gradeSpread[grade] + (Number(termMonths) > 60 ? 0.5 : 0));
}

export function monthlyPaymentFor(principal, annualRate, months) {
  const rate = Number(annualRate) / 1200;
  const count = Number(months);
  if (!(principal > 0) || !(count > 0)) return 0;
  if (rate === 0) return round2(principal / count);
  return round2((principal * rate) / (1 - Math.pow(1 + rate, -count)));
}

export function originationFeeFor(principal) {
  return Math.min(500, Math.max(25, round2(Number(principal) * 0.01)));
}

/** Debt-to-income as a percentage, counting the new payment on top of existing debt. */
export function debtToIncome(annualIncome, monthlyDebt, newPayment) {
  const monthlyIncome = Number(annualIncome) / 12;
  if (!(monthlyIncome > 0)) return 100;
  return Math.round(((Number(monthlyDebt || 0) + Number(newPayment || 0)) / monthlyIncome) * 1000) / 10;
}

export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Same day next month, clamped to month end (31 Jan + 1 month -> 28/29 Feb). */
export function addMonths(isoDate, months) {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export function daysBetween(fromIso, toIso) {
  const parse = (value) => {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(toIso) - parse(fromIso)) / 86400000);
}

/** The repayment schedule; the last instalment absorbs rounding so the balance ends at exactly zero. */
export function buildSchedule(principal, annualRate, months, disbursedOn) {
  const rate = Number(annualRate) / 1200;
  const payment = monthlyPaymentFor(principal, annualRate, months);
  const rows = [];
  let balance = round2(principal);
  for (let number = 1; number <= months; number += 1) {
    const interestDue = round2(balance * rate);
    const principalDue = number === months ? balance : round2(payment - interestDue);
    rows.push({ number, dueDate: addMonths(disbursedOn, number), principalDue, interestDue, amountDue: round2(principalDue + interestDue) });
    balance = round2(balance - principalDue);
  }
  return rows;
}

/** "Today" for repayment purposes: the real date shifted by the admin's demo-clock offset. */
export function loanToday(clockOffsetDays = 0, now = new Date()) {
  return addDays(now.toISOString(), Number(clockOffsetDays) || 0);
}

export function lateFeeFor(installment, today) {
  if (installment.status !== "Scheduled") return 0;
  return daysBetween(installment.dueDate, today) > GRACE_DAYS ? LATE_FEE : 0;
}

/** What the UI should call an instalment: stored status, plus Overdue / Due soon derived from the date. */
export function installmentLabel(installment, today) {
  if (installment.status !== "Scheduled") return installment.status;
  const late = daysBetween(installment.dueDate, today);
  if (late > 0) return "Overdue";
  if (late >= -7) return "Due soon";
  return "Scheduled";
}

/**
 * @param form   what the customer typed
 * @param ctx    { account, applications, loans } - the chosen disbursement account, the
 *               customer's existing loan applications and loans
 */
export function validateLoanApplication(form, { account, applications = [], loans = [] }) {
  const product = loanProducts[form.loanType];
  if (!product) return "Select the type of loan you need.";
  if (["amount", "termMonths", "purpose", "accountNumber", "employmentStatus", "annualIncome", "monthlyDebt"].some((field) => !String(form[field] ?? "").trim())) return "Please complete all required fields.";

  const amount = Number(form.amount);
  const term = Number(form.termMonths);
  if (!Number.isFinite(amount) || amount < product.min || amount > product.max) return `${form.loanType} amounts must be between $${product.min.toLocaleString("en-US")} and $${product.max.toLocaleString("en-US")}.`;
  if (!Number.isInteger(term) || term < product.minTerm || term > product.maxTerm) return `${form.loanType} terms must be between ${product.minTerm} and ${product.maxTerm} months.`;
  if (String(form.purpose).trim().length < 10) return "Describe what the loan is for in at least 10 characters.";

  if (!employmentStatuses.includes(form.employmentStatus)) return "Select your employment status.";
  if (form.employmentStatus === "Unemployed") return "We can only lend to applicants with a regular source of income.";
  if (!Number.isFinite(Number(form.annualIncome)) || Number(form.annualIncome) < MIN_LOAN_INCOME) return `Annual income must be at least $${MIN_LOAN_INCOME.toLocaleString("en-US")} to apply for a loan.`;
  if (!Number.isFinite(Number(form.monthlyDebt)) || Number(form.monthlyDebt) < 0) return "Monthly debt payments cannot be negative. Enter 0 if you have none.";

  if (!account) return "Select the account the loan should be paid into.";
  if (account.status !== "Active") return "The disbursement account must be an active account.";
  if (loans.filter((loan) => loan.status === "Active").length >= MAX_ACTIVE_LOANS) return `You already have ${MAX_ACTIVE_LOANS} active loans, the maximum we allow.`;
  if (applications.some((application) => application.loanType === form.loanType && openLoanApplicationStatuses.includes(application.status))) return `You already have a ${form.loanType} application in progress.`;
  if (!form.consent) return "Authorise the credit check before submitting.";
  return "";
}
