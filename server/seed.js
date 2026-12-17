import { creditScoreFor, debtToIncome, interestRateFor, monthlyPaymentFor, originationFeeFor, riskGradeFor } from "./rules.js";

// Baseline demo data. Loaded when the database is empty and re-loaded by
// POST /api/reset so every teammate can get back to a known state.

export const seedData = {
  customers: [
    {
      customerId: "C1001",
      ownerUsername: "customer",
      firstName: "Priya",
      lastName: "Nair",
      dob: "1992-04-16",
      gender: "Female",
      email: "priya.nair@example.com",
      mobile: "5552149001",
      address: "24 Market Street",
      city: "Austin",
      state: "TX",
      zip: "73301",
      nationalId: "TX-4432-7812",
      idType: "Driver License",
      idNumber: "D7821192",
      occupation: "Product Analyst",
      employer: "Northstar Retail",
      income: 82000,
      createdAt: "2026-06-11T09:30:00.000Z"
    }
  ],
  applications: [
    {
      id: "APP-24001",
      ownerUsername: "customer",
      customerId: "C1001",
      status: "Approved",
      firstName: "Priya",
      lastName: "Nair",
      dob: "1992-04-16",
      gender: "Female",
      email: "priya.nair@example.com",
      mobile: "5552149001",
      address: "24 Market Street",
      city: "Austin",
      state: "TX",
      zip: "73301",
      nationalId: "TX-4432-7812",
      idType: "Driver License",
      idNumber: "D7821192",
      occupation: "Product Analyst",
      employer: "Northstar Retail",
      income: 82000,
      accountType: "Savings",
      initialDeposit: 500,
      branch: "Downtown",
      submittedAt: "2026-06-10T10:12:00.000Z",
      reviewer: "Mina Patel",
      reviewerComments: "KYC checks complete.",
      decisionAt: "2026-06-11T09:30:00.000Z",
      accountNumber: "8001200101",
      documents: "drivers-license.pdf"
    },
    {
      id: "APP-24002",
      ownerUsername: "applicant",
      customerId: null,
      status: "Submitted",
      firstName: "Noah",
      lastName: "Bennett",
      dob: "1988-09-03",
      gender: "Male",
      email: "noah.bennett@example.com",
      mobile: "5557781203",
      address: "85 Lake View Road",
      city: "Columbus",
      state: "OH",
      zip: "43004",
      nationalId: "OH-9931-2277",
      idType: "Passport",
      idNumber: "P8821002",
      occupation: "Consultant",
      employer: "Freelance",
      income: 69000,
      accountType: "Checking",
      initialDeposit: 250,
      branch: "Digital",
      submittedAt: "2026-06-19T14:55:00.000Z",
      reviewer: "",
      reviewerComments: "",
      decisionAt: "",
      accountNumber: "",
      documents: "passport.pdf"
    }
  ],
  accounts: [
    {
      customerId: "C1001",
      ownerUsername: "customer",
      accountNumber: "8001200101",
      accountType: "Savings",
      status: "Active",
      branch: "Downtown",
      openedAt: "2026-06-11T09:30:00.000Z",
      closedAt: "",
      currentBalance: 1725,
      availableBalance: 1725
    }
  ],
  transactions: [
    { id: "TXN-900001", accountNumber: "8001200101", type: "Initial Funding", direction: "Credit", amount: 500, balanceAfter: 500, description: "Opening deposit", status: "Completed", createdBy: "Jon Mercer", createdAt: "2026-06-11T10:00:00.000Z" },
    { id: "TXN-900002", accountNumber: "8001200101", type: "Cash Deposit", direction: "Credit", amount: 1250, balanceAfter: 1750, description: "Counter cash deposit", status: "Completed", createdBy: "Jon Mercer", createdAt: "2026-06-15T12:40:00.000Z" },
    { id: "TXN-900003", accountNumber: "8001200101", type: "Service Fee", direction: "Debit", amount: 25, balanceAfter: 1725, description: "Monthly account fee", status: "Completed", createdBy: "System", createdAt: "2026-06-18T03:00:00.000Z" }
  ],
  closureRequests: [],
  transfers: [],
  audit: [
    { at: "2026-06-10T10:12:00.000Z", actor: "Priya Nair", action: "Application APP-24001 submitted" },
    { at: "2026-06-11T09:30:00.000Z", actor: "Mina Patel", action: "Application APP-24001 approved and account 8001200101 created" },
    { at: "2026-06-11T10:00:00.000Z", actor: "Jon Mercer", action: "Initial funding completed for account 8001200101" },
    { at: "2026-06-19T14:55:00.000Z", actor: "Noah Bennett", action: "Application APP-24002 submitted" }
  ]
};

// ---------------------------------------------------------------------------
// Lending samples: one application at each desk, all for the seeded customer.
// Priya's national ID ends in 2, so the demo bureau scores her 616 (grade C).
// ---------------------------------------------------------------------------

const priya = seedData.customers[0];
const score = creditScoreFor(priya.nationalId);
const grade = riskGradeFor(score);

function loanBase(id, loanType, amount, termMonths, purpose, submittedAt) {
  return {
    id,
    ownerUsername: "customer",
    customerId: priya.customerId,
    applicantName: `${priya.firstName} ${priya.lastName}`,
    accountNumber: "8001200101",
    loanType,
    purpose,
    amount,
    termMonths,
    employmentStatus: "Employed full-time",
    annualIncome: priya.income,
    monthlyDebt: 450,
    documents: "payslip-may.pdf, bank-statement.pdf",
    submittedAt
  };
}

const referredRate = interestRateFor("Home Improvement Loan", grade, 36);
const referredPayment = monthlyPaymentFor(12000, referredRate, 36);
const acceptedRate = interestRateFor("Auto Loan", grade, 48);
const acceptedPayment = monthlyPaymentFor(15000, acceptedRate, 48);

seedData.loanApplications = [
  { ...loanBase("LAP-30001", "Personal Loan", 6000, 24, "Consolidate two store cards into one payment", "2026-06-20T09:15:00.000Z"), status: "Submitted" },
  {
    ...loanBase("LAP-30002", "Home Improvement Loan", 12000, 36, "Replace the kitchen cabinets and countertops", "2026-06-18T13:40:00.000Z"),
    status: "Pending Underwriting",
    officer: "Lena Brooks",
    identityVerified: 1,
    incomeVerified: 1,
    verificationNotes: "Payslip matches stated employer. ID checked against the account file.",
    creditScore: score,
    riskGrade: grade,
    dti: debtToIncome(priya.income, 450, referredPayment),
    creditCheckedAt: "2026-06-19T10:05:00.000Z",
    recommendation: "Approve",
    officerComments: "Stable employment, clean file. Grade C pricing applies.",
    referredAt: "2026-06-19T10:20:00.000Z"
  },
  {
    ...loanBase("LAP-30003", "Auto Loan", 15000, 48, "Used hatchback for commuting", "2026-06-12T11:00:00.000Z"),
    status: "Offer Accepted",
    officer: "Lena Brooks",
    identityVerified: 1,
    incomeVerified: 1,
    verificationNotes: "Dealer invoice and payslip verified.",
    creditScore: score,
    riskGrade: grade,
    dti: debtToIncome(priya.income, 450, acceptedPayment),
    creditCheckedAt: "2026-06-13T09:30:00.000Z",
    recommendation: "Approve",
    officerComments: "Meets policy.",
    referredAt: "2026-06-13T09:45:00.000Z",
    underwriter: "Marcus Hale",
    underwriterComments: "Approved as requested.",
    decisionAt: "2026-06-14T15:10:00.000Z",
    approvedAmount: 15000,
    approvedTermMonths: 48,
    interestRate: acceptedRate,
    monthlyPayment: acceptedPayment,
    originationFee: originationFeeFor(15000),
    offerExpiresAt: "2026-06-28T15:10:00.000Z",
    acceptedAt: "2026-06-15T08:20:00.000Z"
  }
];

seedData.loanAudit = [
  { at: "2026-06-12T11:00:00.000Z", actor: "Priya Nair", action: "Loan application LAP-30003 submitted" },
  { at: "2026-06-13T09:45:00.000Z", actor: "Lena Brooks", action: "Loan application LAP-30003 referred to underwriting (recommend Approve)" },
  { at: "2026-06-14T15:10:00.000Z", actor: "Marcus Hale", action: "Loan application LAP-30003 approved - offer issued" },
  { at: "2026-06-15T08:20:00.000Z", actor: "Priya Nair", action: "Loan application LAP-30003 offer accepted" },
  { at: "2026-06-18T13:40:00.000Z", actor: "Priya Nair", action: "Loan application LAP-30002 submitted" },
  { at: "2026-06-19T10:20:00.000Z", actor: "Lena Brooks", action: "Loan application LAP-30002 referred to underwriting (recommend Approve)" },
  { at: "2026-06-20T09:15:00.000Z", actor: "Priya Nair", action: "Loan application LAP-30001 submitted" }
];
