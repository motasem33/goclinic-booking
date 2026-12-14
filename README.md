# GOclinic — Patient Booking System

Patient self-booking for GOclinic clinics, with **manual CliQ payment only**.

Each clinic that uses GOclinic gets its own patient booking page. The patient chooses a
doctor and a service, sees the price automatically, picks a date and time, and pays the
doctor by CliQ from their own bank app. The clinic confirms the payment manually, the
appointment is fixed, and the amount is recorded automatically as revenue in Finance.

Card payment (Visa / Mastercard) is intentionally **not** part of this system. Payment is
manual CliQ only: the doctor pre-enters the clinic's CliQ alias, the patient pays that
alias, uploads a payment screenshot with the transaction reference, and the clinic
confirms or rejects after checking its bank app.

![How the booking flow works](docs/images/booking-flow.svg)

## Features

- **Patient booking page** (React) — choose doctor, choose service (price and duration
  shown automatically), pick a date and time, enter name, phone, email and national ID
  (all mandatory). Opens per clinic and doctor, for example
  `#/book?clinic=motasem-clinic&doctor=1`.
- **Live availability** — checked against the doctor's schedule, breaks, holidays, daily
  and monthly caps, and existing appointments. If the chosen slot is taken, the patient
  is offered the **3 nearest available slots**.
- **No double-booking** — one slot is one patient only, enforced by a serializable
  transaction and a filtered unique index on `(DoctorId, StartUtc)` in SQL Server. Two
  simultaneous bookings for the same slot cannot both succeed; the second one receives
  HTTP 409 with the nearest available slots.
- **30-minute hold** — a booking holds its slot for 30 minutes while the patient pays.
  If the payment is not submitted and confirmed in time, the hold expires and the slot
  is released automatically.
- **Manual CliQ payment with automatic checks** — the payment page shows the clinic's
  CliQ alias and the exact amount. The patient enters the transaction reference, amount
  and national ID, and uploads a payment screenshot. The API checks that the amount
  equals the service price, the alias matches the clinic's CliQ alias, the proof was
  submitted inside the hold, the reference was not used before, and the national ID
  matches the booking.
- **Doctor confirmation** — pending payments appear in the doctor admin queue. The
  clinic checks the payment in its bank app and clicks Confirm or Reject. On confirm,
  the appointment is fixed and the doctor receives a notification that the named
  patient booked and paid.
- **Automatic finance posting** — on confirm, the API posts a Receipt Voucher:
  **Debit** the clinic's CliQ account, **Credit** Revenue (FID 4). The voucher reference
  and remarks carry the patient name, service, date and CliQ transaction reference.
- **No-show policy** — if a paid patient does not attend, there is no refund and the
  money stays as revenue. The patient may rebook **once** using the same CliQ reference
  and national ID, with no new payment and no second finance voucher. The doctor sets
  the grace period (15 minutes to 6 hours, measured from the appointment start time)
  after which a confirmed appointment becomes No-Show, automatically or by manual
  marking in the admin.
- **Per-doctor configuration** — services with price and duration (1–300 minutes, up to
  5 hours; the service duration determines the appointment length), weekly schedule,
  breaks, holidays, daily/monthly appointment caps, and the no-show grace period.
- **English / Arabic interface** with a language toggle on every page, and a
  mobile-responsive layout.

## Architecture

![System architecture](docs/images/architecture.svg)

| Part | Technology | Folder |
|---|---|---|
| Frontend | React 18 + Vite | `web/` |
| API | ASP.NET Core 8, Entity Framework Core, Swagger | `api/` |
| Database | SQL Server (schema, seed and finance scripts) | `db/` |

## Project structure

```
goclinic-booking/
├── README.md                 this file
├── HANDOVER.md               integration handover for the main-website programmer
├── TEST_CHECKLIST_AR.md      manual end-to-end test checklist (Arabic)
├── docs/images/              diagrams used in this README
├── api/                      ASP.NET Core 8 Web API
│   ├── Controllers/          public booking endpoints + doctor admin endpoints
│   ├── Data/                 EF Core DbContext and demo seeder
│   ├── Models/               entities and status constants
│   ├── Services/             availability, booking, finance, background sweep
│   ├── appsettings.example.json   configuration template (copy to appsettings.json)
│   └── Program.cs
├── web/                      React + Vite frontend
│   └── src/pages/            Booking, Payment, Pending, Rebook, Admin pages
└── db/
    ├── 01_schema.sql         SQL Server schema, including the no-double-booking index
    ├── 02_seed.sql           demo clinic, doctor, services and schedule
    └── 03_finance_mapping.sql  finance mapping reference and stored procedure
```

## How to run

### Prerequisites

- .NET SDK 8
- Node.js 18 or newer (with npm)
- SQL Server 2019 or newer (SQL Server Express works), with SQL Server Management
  Studio (SSMS) or `sqlcmd`

### 1. Create the database

Run the schema script, then the seed script. In SSMS, open each file and click Execute,
or from a terminal:

```bash
sqlcmd -S localhost\SQLEXPRESS -E -i db/01_schema.sql
sqlcmd -S localhost\SQLEXPRESS -E -i db/02_seed.sql
```

`01_schema.sql` creates the `GOclinicBooking` database and all tables. It is safe to
re-run: existing tables and indexes are kept, and missing columns are repaired.
`02_seed.sql` inserts the demo clinic, doctor, services and schedule.
`03_finance_mapping.sql` is optional reference material for the finance integration.

### 2. Configure and run the API

The real configuration file is **not** in this repository, because it contains the
database password and the admin API key. Create it from the template:

```bash
cd api
cp appsettings.example.json appsettings.json
```

Then edit `api/appsettings.json`:

- `ConnectionStrings:DefaultConnection` — your SQL Server name, database, and either
  Windows authentication (`Trusted_Connection=True`) or a SQL login and password.
  Examples are included in the template file.
- `AdminApiKey` — replace the placeholder with a strong secret. The admin frontend
  sends it as the `X-Api-Key` header.

`appsettings.json` is listed in `.gitignore`, so your server name, database password
and API key are never committed or pushed to GitHub.

Run the API:

```bash
dotnet restore
dotnet run
```

The API listens on `http://localhost:5000`. Check it with
`GET http://localhost:5000/health`, and browse the endpoints in Swagger at
`http://localhost:5000/swagger`.

### 3. Run the frontend

```bash
cd web
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies API calls to
`http://localhost:5000`. If the API runs elsewhere, set `VITE_API_URL` in `web/.env`
(see `web/.env.example`). For a production build, run `npm run build` and copy
`web/dist/` into `api/wwwroot/` so the API serves the site.

### 4. Try the demo

The seed creates demo data only:

- Clinic: **Motasem Clinic** (`motasem-clinic`), CliQ alias `MOTASEM.CLIQ`
  (placeholder — replace with the clinic's real alias before real use).
- Doctor: **Dr. Motasem**, working Sunday to Thursday, 09:00–17:00.
- Services: **Consulting Fees** 25.00 JOD (30 minutes) and
  **Dental Check-up & Cleaning** 50.00 JOD (120 minutes).

Open these pages:

- Booking: `http://localhost:5173/#/book?clinic=motasem-clinic&doctor=1`
- Rebook (no-show): `http://localhost:5173/#/rebook`
- Doctor admin: `http://localhost:5173/#/admin` (demo login — any email and password
  are accepted in the demo; this must be replaced by the main GOclinic system login
  before real use)

A full manual test — book, pay by CliQ, confirm as the doctor, mark No-Show, rebook
with the same payment, and verify a second rebook is refused and Finance still shows
exactly one voucher — is documented in `TEST_CHECKLIST_AR.md`.

## Configuration

| Setting | Where | Purpose |
|---|---|---|
| `ConnectionStrings:DefaultConnection` | `api/appsettings.json` | SQL Server connection (server, database, credentials) |
| `AdminApiKey` | `api/appsettings.json` | Secret sent by the admin frontend as `X-Api-Key` |
| `Booking:ClinicTimeZone` | `api/appsettings.json` | Clinic timezone, `Asia/Amman`. Stored times are UTC |
| `Booking:HoldMinutes` | `api/appsettings.json` | Payment hold length, default 30 |
| `Booking:MaxScreenshotMB` | `api/appsettings.json` | Maximum payment screenshot size, default 5 |
| `Booking:RevenueAccountFid` | `api/appsettings.json` | Revenue account in the chart of accounts, default 4 |
| `VITE_API_URL` | `web/.env` | API base URL for the frontend |

## API at a glance

| Endpoint | Purpose |
|---|---|
| `GET /api/clinics`, `GET /api/clinics/{slug}` | Clinic list / clinic by slug |
| `GET /api/doctors?clinicId=&clinicSlug=` | Doctors for a clinic |
| `GET /api/doctors/{id}/services` | Services with prices and durations |
| `GET /api/doctors/{id}/schedule` | Working days, holidays, breaks |
| `GET /api/availability?doctorId=&serviceId=&date=YYYY-MM-DD` | Day slots and 3 nearest available |
| `POST /api/bookings` | Create booking and 30-minute hold (409 with nearest slots if taken) |
| `GET /api/bookings/{id}` | Booking and payment status |
| `POST /api/bookings/{id}/payment` | Submit CliQ proof (reference, amount, national ID, screenshot) |
| `POST /api/bookings/rebook` | No-show rebook using a confirmed payment's credit |
| `GET /api/admin/payments/pending` | Pending CliQ payments queue (admin) |
| `POST /api/admin/payments/{id}/confirm` | Confirm payment, fix appointment, post revenue voucher |
| `POST /api/admin/payments/{id}/reject` | Reject payment and release the slot |
| `GET /api/admin/appointments?doctorId=&date=` | Appointments list (admin) |
| `POST /api/admin/appointments/{id}/no-show` | Mark a confirmed appointment No-Show (admin) |
| `GET /api/admin/doctors/{id}/settings`, `PUT /api/admin/doctors/{id}/grace-period` | No-show grace period, 15–360 minutes (admin) |
| `GET/POST/PUT/DELETE /api/admin/services` | Services management (admin) |
| `PUT /api/admin/doctors/{id}/schedule` | Doctor schedule editor (admin) |
| `GET/PUT /api/admin/clinics/{id}/settings` | CliQ alias and finance mapping (admin) |
| `GET /api/admin/finance?from=&to=` | Revenue vouchers and totals (admin) |
| `GET /api/admin/notifications?doctorId=` | Doctor notifications (admin) |

Admin endpoints require the `X-Api-Key` header. Full request and response payloads are
in `HANDOVER.md` and in Swagger.

## Finance mapping

When the doctor confirms a CliQ payment, the API posts one Receipt Voucher:

| Line | Account | Amount |
|---|---|---|
| Debit | Clinic CliQ account (configured per clinic) | Service price |
| Credit | Revenue, FID 4 | Service price |

The CliQ account must exist in the clinic's chart of accounts and be mapped in the
clinic settings. A no-show rebook posts **no** voucher, because the revenue was already
recorded when the original payment was confirmed.

## Honest limit of screenshot payment proof

A payment screenshot alone cannot be proven 100% real automatically, because images can
be edited or reused. This system therefore does not claim automatic proof of payment.
It runs automatic checks (amount, alias, recency, reference uniqueness, national ID
match), holds the slot for 30 minutes, and requires **manual confirmation by the
clinic** after checking its bank app. Full automatic verification would require a real
CliQ transaction-check API from a bank or payment provider, which is not part of this
project.

## Security notes

- Never commit `api/appsettings.json` or `web/.env`. They are covered by `.gitignore`;
  use `api/appsettings.example.json` and `web/.env.example` as templates.
- Change the demo `AdminApiKey` and database credentials before any real use, and
  replace the demo admin login with the main GOclinic system authentication.
- Uploaded payment screenshots are stored under `api/wwwroot/uploads/` and are excluded
  from Git. In production, serve them only to the owning clinic, and define size,
  scanning and retention rules.
- Restrict CORS to the real booking and main-site origins before production.
- All stored times are UTC; the clinic timezone is Asia/Amman and dates are displayed
  as DD/MM/YYYY. Currency is JOD.
