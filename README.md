# QA's Trust Bank - demo banking app

A practice banking application for QA work: customer onboarding, reviewer approvals,
teller funding, account closure, loans, and a transaction ledger. All customer, account,
transaction, application, closure, and audit data lives in a shared SQLite database
behind an Express API, so several teammates can work against the same records.

## Loans

Account holders can borrow against an active account. A loan moves through four desks,
each with its own sign-in (all use password `demo123`):

| Role | Username | What they do |
| --- | --- | --- |
| Account holder | sign in with Account ID + DOB (try `8001200101`, `1992-04-16`) | Apply, answer questions, accept or decline the offer, repay or settle early |
| Lending Hub Officer | `loanofficer` | Picks up the application, verifies identity and income, runs the credit check, then refers (or declines / asks for more info) |
| Credit Underwriter | `underwriter` | Approves (optionally a smaller counter-offer), declines, or asks for more info on referred applications |
| Loan Operations | `loanops` | Disburses accepted offers; watches the loan book for overdue repayments |
| Admin | `admin` | Sees everything and controls the loan calendar |

`Submitted -> In Verification -> Pending Underwriting -> Offer Issued -> Offer Accepted -> Disbursed`,
with `Needs More Info` (back to the customer), `Declined` and `Withdrawn` as side exits.

Rules worth knowing when testing:

- **Credit score is predictable.** The simulated bureau uses the last digit of the applicant's national ID:
  `0` gives 560, each digit adds 28, `9` gives 812. Below 600 (grade D) can only be declined.
  Grades A/B/C add 0 / 2 / 4.5 points to the product's base rate.
- **Policy limits.** Debt-to-income above 50% cannot be approved; a customer can hold one open application
  per product and three active loans; unemployed applicants and income under $15,000 are rejected.
- **Separation of duties.** Only an underwriter approves, and not the officer who verified it. The API enforces roles.
- **Fees.** 1% origination fee (min $25, max $500) is debited at disbursement; a $25 late fee applies once an instalment is
  more than 5 days overdue. Offers expire after 14 days.
- **Repayments** are monthly annuity instalments paid from the customer's account (`Loan Repayment` in the ledger).
  An account that services an active loan cannot be closed.
- **Loan calendar.** Instalments fall due a month apart, so the admin Control Center has a "Loan calendar" panel
  to move lending dates forward (+7 / +30 days) and test due, overdue and late-fee behaviour. It only affects loans.

Three sample applications (one per desk) are seeded for the existing customer, including into databases that
predate lending.

## Running it

Install once:

```bash
npm install
```

### Everyone shares one host (recommended for a team)

One person runs the whole thing from a single process:

```bash
npm start          # builds the UI, then serves UI + API on http://localhost:4000
```

Teammates open `http://<that-machine>:4000` in a browser. No install needed on their side.

### Working on the code

Two terminals:

```bash
npm run server     # API + database on http://localhost:4000
npm run dev        # Vite dev server on http://localhost:5173, proxies /api to :4000
```

To develop against a colleague's database instead of your own:

```bash
BANKING_API_URL=http://192.168.1.20:4000 npm run dev
```

## Deploying to Vercel

The frontend and the API deploy together: `api/index.js` serves the same Express app
as a serverless function, and the `rewrites` block in `vercel.json` sends every `/api/*`
request to it. The only thing that can't live on
Vercel is the database file - serverless instances have no persistent, shared disk - so
production uses **Turso**, which is hosted SQLite. Same SQL, same code path.

1. Create the database and a token:

   ```bash
   turso db create banking-demo
   turso db show banking-demo --url     # libsql://banking-demo-....turso.io
   turso db tokens create banking-demo
   ```

2. In **Vercel → Project → Settings → Environment Variables**, add:

   | Name | Value |
   | --- | --- |
   | `TURSO_DATABASE_URL` | the `libsql://...` URL |
   | `TURSO_AUTH_TOKEN` | the token |
   | `BANKING_ACCESS_CODE` | any shared phrase - see below |

3. Push. The tables are created and seeded automatically on the first request.

Set both variables and it uses Turso; leave them unset and it falls back to a local
SQLite file. That is the *only* difference between your machine and production, and it is
why `npm run dev` still works with no cloud account at all.

## Keeping strangers out

A public Vercel URL is reachable by anyone who finds it, and this app has no user
accounts - the "roles" are a demo fiction, not a security boundary. Set
`BANKING_ACCESS_CODE` and the API rejects every request without a matching
`x-access-code` header; the UI asks for the code once and remembers it in that browser.

```bash
BANKING_ACCESS_CODE="whatever-your-team-agrees" npm run server
```

Leave the variable unset and the API is open, so local development and the test
suites need no setup.

Be clear-eyed about what this is: **one shared code for the whole team, held in the
browser.** It stops strangers and crawlers hitting a public URL. It does not stop
anyone who has the code - and that includes reading it out of their own browser
storage. Don't put anything real behind it.

For a stronger gate that the browser never holds, Vercel's own **Deployment
Protection** (Settings → Deployment Protection) puts SSO or a password in front of the
whole deployment before any of this code runs. It's a dashboard toggle, and password
protection needs a paid plan. The two can be used together.

To point local development at the deployed API instead of your own server:

```bash
BANKING_API_URL=https://your-app.vercel.app npm run dev
```

## The database

Locally, a SQLite file at `server/banking.db`, created and seeded automatically on first
start. It is gitignored, so everyone's local copy is their own unless they point at a
shared host or set the Turso variables.

| Table | Holds |
| --- | --- |
| `customers` | People, created when an application is approved |
| `accounts` | Account number, type, branch, status, balances |
| `transactions` | The ledger, including closure payouts |
| `applications` | Account-opening requests and their review decisions |
| `closureRequests` | Account-closing requests and their review decisions |
| `transfers` | Money moved to another account here or at another bank |
| `audit` | Chronological record of every state change |

Useful knobs:

- `PORT` - API port (default `4000`)
- `BANKING_DB` - path to the local database file, handy for a throwaway copy
- `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` - use hosted Turso instead of a local file
- `BANKING_ACCESS_CODE` - require a shared code; unset means open
- `BANKING_API_URL` - where `npm run dev` proxies `/api` to

The seed data is loaded once, when the database is empty. There is no in-app reset:
the database is shared, so wiping it is not something a single tester should be able to
do by accident. To start over, delete the local file (or drop the Turso database) and
restart the server.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/state` | Whole dataset, in the shape the UI renders |
| `POST` | `/api/applications` | Submit an account-opening application |
| `POST` | `/api/applications/:id/decision` | Approve / reject / request info |
| `POST` | `/api/transactions` | Post a teller transaction |
| `POST` | `/api/transfers` | Transfer funds to this bank or another bank |
| `POST` | `/api/closure-requests` | Submit an account-closure request |
| `POST` | `/api/closure-requests/:id/decision` | Approve / reject / request info |
| `GET` | `/api/health` | Liveness plus which database file is in use |

Every mutation replies with `{ state }` - the freshly re-read dataset - so the UI never
drifts from what is actually stored. Validation rules live in `server/rules.js` and are
imported by both the API and the browser, so the two can't disagree.

## Sign-in

Staff users (password `demo123`): `applicant`, `reviewer`, `teller`, `admin`.

Account holders sign in with an **account ID** and **date of birth** - seeded example:
account `8001200101`, DOB `1992-04-16`.

A refresh keeps you signed in and on the same screen. The session is held in
`sessionStorage`, so it is **per tab**: you can keep a reviewer in one tab and a
customer in another and refresh either without them fighting over one identity.
Closing the tab ends the session, and signing out clears it immediately.

## Workflows

**Opening an account.** Applicant submits an application -> reviewer approves -> a customer
record and an account are created (`Pending Funding`) -> teller posts the opening deposit ->
account becomes `Active`.

**Transferring money.** Account holder opens **Transfer Funds** and chooses a destination
at this bank or at another bank. A same-bank transfer debits the sender and credits the
recipient in one database transaction, so the ledger always balances. Money going to
another bank is a single debit - the extra beneficiary, bank, and routing details are
required and stored against the transfer. Both are blocked by insufficient balance, and
a closed account can neither send nor receive.

**Closing an account.** Account holder submits a closure request from **Close Account**
(reason, payout method, confirmation) -> reviewer opens it under **Closure Requests** ->
on approval the remaining balance is paid out as a `Closure Payout` transaction, the balance
goes to zero, and the account becomes `Closed`. Closed accounts reject further transactions.
Rejecting or requesting more information leaves the account untouched.
