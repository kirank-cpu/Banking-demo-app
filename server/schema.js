// The schema lives in JS rather than a .sql file so it is always bundled into
// the Vercel serverless function, which has no reliable filesystem to read from.
//
// Column names are camelCase on purpose: the REST API hands rows straight to the
// React client, so the SQL shape and the UI shape stay identical.

export const schema = `
CREATE TABLE IF NOT EXISTS customers (
  customerId    TEXT PRIMARY KEY,
  ownerUsername TEXT,
  firstName     TEXT NOT NULL,
  lastName      TEXT NOT NULL,
  dob           TEXT NOT NULL,
  gender        TEXT,
  email         TEXT NOT NULL,
  mobile        TEXT,
  address       TEXT,
  city          TEXT,
  state         TEXT,
  zip           TEXT,
  nationalId    TEXT,
  idType        TEXT,
  idNumber      TEXT,
  occupation    TEXT,
  employer      TEXT,
  income        REAL,
  createdAt     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id               TEXT PRIMARY KEY,
  ownerUsername    TEXT NOT NULL,
  customerId       TEXT REFERENCES customers(customerId),
  status           TEXT NOT NULL,
  firstName        TEXT,
  lastName         TEXT,
  dob              TEXT,
  gender           TEXT,
  email            TEXT,
  mobile           TEXT,
  address          TEXT,
  city             TEXT,
  state            TEXT,
  zip              TEXT,
  nationalId       TEXT,
  idType           TEXT,
  idNumber         TEXT,
  occupation       TEXT,
  employer         TEXT,
  income           REAL,
  accountType      TEXT,
  initialDeposit   REAL,
  branch           TEXT,
  submittedAt      TEXT,
  reviewer         TEXT DEFAULT '',
  reviewerComments TEXT DEFAULT '',
  decisionAt       TEXT DEFAULT '',
  accountNumber    TEXT DEFAULT '',
  documents        TEXT
);

CREATE TABLE IF NOT EXISTS accounts (
  accountNumber    TEXT PRIMARY KEY,
  customerId       TEXT NOT NULL REFERENCES customers(customerId),
  ownerUsername    TEXT,
  accountType      TEXT,
  status           TEXT NOT NULL,
  branch           TEXT,
  openedAt         TEXT,
  closedAt         TEXT DEFAULT '',
  currentBalance   REAL NOT NULL DEFAULT 0,
  availableBalance REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id            TEXT PRIMARY KEY,
  accountNumber TEXT NOT NULL REFERENCES accounts(accountNumber),
  type          TEXT NOT NULL,
  direction     TEXT NOT NULL,
  amount        REAL NOT NULL,
  balanceAfter  REAL NOT NULL,
  description   TEXT,
  status        TEXT NOT NULL,
  createdBy     TEXT,
  createdAt     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS closureRequests (
  id                  TEXT PRIMARY KEY,
  accountNumber       TEXT NOT NULL REFERENCES accounts(accountNumber),
  customerId          TEXT,
  ownerUsername       TEXT,
  accountHolder       TEXT,
  reason              TEXT NOT NULL,
  details             TEXT,
  payoutMethod        TEXT NOT NULL,
  payoutReference     TEXT,
  status              TEXT NOT NULL,
  submittedAt         TEXT NOT NULL,
  reviewer            TEXT DEFAULT '',
  reviewerComments    TEXT DEFAULT '',
  decisionAt          TEXT DEFAULT '',
  closingBalance      REAL DEFAULT 0,
  payoutTransactionId TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS transfers (
  id                  TEXT PRIMARY KEY,
  fromAccountNumber   TEXT NOT NULL REFERENCES accounts(accountNumber),
  transferType        TEXT NOT NULL,
  toAccountNumber     TEXT NOT NULL,
  beneficiaryName     TEXT DEFAULT '',
  bankName            TEXT DEFAULT '',
  routingNumber       TEXT DEFAULT '',
  amount              REAL NOT NULL,
  description         TEXT DEFAULT '',
  status              TEXT NOT NULL,
  createdBy           TEXT,
  createdAt           TEXT NOT NULL,
  debitTransactionId  TEXT DEFAULT '',
  creditTransactionId TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS audit (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  actor  TEXT,
  action TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loanApplications (
  id                  TEXT PRIMARY KEY,
  ownerUsername       TEXT,
  customerId          TEXT NOT NULL REFERENCES customers(customerId),
  applicantName       TEXT,
  accountNumber       TEXT NOT NULL REFERENCES accounts(accountNumber),
  loanType            TEXT NOT NULL,
  purpose             TEXT,
  amount              REAL NOT NULL,
  termMonths          INTEGER NOT NULL,
  employmentStatus    TEXT,
  annualIncome        REAL,
  monthlyDebt         REAL DEFAULT 0,
  documents           TEXT,
  status              TEXT NOT NULL,
  submittedAt         TEXT NOT NULL,
  officer             TEXT DEFAULT '',
  identityVerified    INTEGER DEFAULT 0,
  incomeVerified      INTEGER DEFAULT 0,
  verificationNotes   TEXT DEFAULT '',
  creditScore         INTEGER,
  riskGrade           TEXT DEFAULT '',
  dti                 REAL,
  creditCheckedAt     TEXT DEFAULT '',
  recommendation      TEXT DEFAULT '',
  officerComments     TEXT DEFAULT '',
  referredAt          TEXT DEFAULT '',
  infoRequest         TEXT DEFAULT '',
  infoRequestedBy     TEXT DEFAULT '',
  customerResponse    TEXT DEFAULT '',
  underwriter         TEXT DEFAULT '',
  underwriterComments TEXT DEFAULT '',
  decisionAt          TEXT DEFAULT '',
  approvedAmount      REAL,
  approvedTermMonths  INTEGER,
  interestRate        REAL,
  monthlyPayment      REAL,
  originationFee      REAL,
  offerExpiresAt      TEXT DEFAULT '',
  acceptedAt          TEXT DEFAULT '',
  closedReason        TEXT DEFAULT '',
  disbursedBy         TEXT DEFAULT '',
  disbursedAt         TEXT DEFAULT '',
  loanId              TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS loans (
  id                         TEXT PRIMARY KEY,
  applicationId              TEXT NOT NULL REFERENCES loanApplications(id),
  customerId                 TEXT NOT NULL REFERENCES customers(customerId),
  accountNumber              TEXT NOT NULL REFERENCES accounts(accountNumber),
  loanType                   TEXT NOT NULL,
  principal                  REAL NOT NULL,
  interestRate               REAL NOT NULL,
  termMonths                 INTEGER NOT NULL,
  monthlyPayment             REAL NOT NULL,
  originationFee             REAL DEFAULT 0,
  status                     TEXT NOT NULL,
  disbursedAt                TEXT NOT NULL,
  outstandingPrincipal       REAL NOT NULL,
  paidInstallments           INTEGER DEFAULT 0,
  closedAt                   TEXT DEFAULT '',
  disbursementTransactionId  TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS loanInstallments (
  id                   TEXT PRIMARY KEY,
  loanId               TEXT NOT NULL REFERENCES loans(id),
  number               INTEGER NOT NULL,
  dueDate              TEXT NOT NULL,
  principalDue         REAL NOT NULL,
  interestDue          REAL NOT NULL,
  amountDue            REAL NOT NULL,
  status               TEXT NOT NULL,
  paidAt               TEXT DEFAULT '',
  paidAmount           REAL DEFAULT 0,
  lateFee              REAL DEFAULT 0,
  paymentTransactionId TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idxLoanAppsCustomer    ON loanApplications(customerId);
CREATE INDEX IF NOT EXISTS idxLoansCustomer       ON loans(customerId);
CREATE INDEX IF NOT EXISTS idxInstallmentsLoan    ON loanInstallments(loanId);
CREATE INDEX IF NOT EXISTS idxTransactionsAccount ON transactions(accountNumber);
CREATE INDEX IF NOT EXISTS idxAccountsCustomer    ON accounts(customerId);
CREATE INDEX IF NOT EXISTS idxClosureAccount      ON closureRequests(accountNumber);
CREATE INDEX IF NOT EXISTS idxTransfersFrom        ON transfers(fromAccountNumber);
`;
