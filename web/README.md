# GOclinic — Patient Booking (React frontend)

Patient booking site for GOclinic: multi-clinic / multi-doctor appointment
booking with **manual CliQ payment only**. There is no card payment, no
Gate to Pay and no Stripe anywhere in this project — card payment was
cancelled by the clinic.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build into dist/
npm run preview  # serve the production build
```

The frontend talks to the ASP.NET Core API in `../api/`. By default it
uses `VITE_API_URL` (see `.env.example`, default `http://localhost:5000`).
In development, `/api` and `/uploads` are also proxied to
`http://localhost:5000` — see `vite.config.js`.

Copy `.env.example` to `.env` and change `VITE_API_URL` if the API runs
somewhere else.

## Routes (hash routing, no react-router)

| Route | Page |
| --- | --- |
| `#/book?clinic=<slug>&doctor=<id>` or `#/book/:clinicSlug/:doctorId` | Patient booking: doctor → service (price shows automatically) → date/time → patient details → confirm (30-minute hold) |
| `#/payment/:bookingId` | CliQ payment: clinic CliQ alias + exact amount, transaction reference, amount, screenshot upload (image only, max 5 MB) |
| `#/pending/:bookingId` | Pending confirmation: hold countdown, status (polls every 30 s), what happens next |
| `#/admin` | Doctor admin (demo login — see below) |

## What the booking flow does

1. **Doctor & service** — doctors from `GET /api/doctors`, services from
   `GET /api/doctors/{id}/services`. Picking a service shows its price and
   duration (service duration determines the appointment length, up to
   300 minutes).
2. **Date & time** — slots from `GET /api/availability?doctorId=&serviceId=&date=YYYY-MM-DD`.
   If a slot is taken (409), the API returns 3 nearest available slots,
   shown as "Nearest available" suggestions the patient can pick.
3. **Patient details** — Name, Phone, Email, all mandatory, validated
   client-side. Phone is noted as the SMS-confirmation channel.
4. **Confirm** — `POST /api/bookings` creates a 30-minute hold and returns
   `bookingId` + `holdExpiresAt`; the patient is sent to the payment page.
5. **CliQ payment** — the clinic CliQ alias and exact amount are shown
   prominently; the patient pays from their own bank app, then submits the
   transaction reference, amount and a screenshot via
   `POST /api/bookings/{id}/payment` (multipart/form-data). The page lists
   the automatic checks (amount = service price; alias matches clinic
   CliQ; date/time recent; reference not used before) and states the honest
   limit plainly: *a screenshot alone cannot be proven 100% real
   automatically — the booking stays pending until the clinic checks the
   payment in its bank/CliQ app and confirms it (within the 30-minute
   hold).*

## Doctor admin (`#/admin`)

Dark-slate sidebar: **Services, Schedule, Pending Payments, Appointments,
Finance, Clinic Settings**.

- **Services** — full CRUD (`/api/admin/services`): name, type, price,
  duration 1–300 minutes (validated).
- **Schedule** — `GET/PUT /api/doctors/{id}/schedule`: working days
  Sun–Sat with start/end per day, max appointments per day/month,
  holidays (add/remove), breaks (add/remove). Seed hours: Sun–Thu
  09:00–17:00, Friday off.
- **Pending Payments** — `GET /api/admin/payments/pending`: patient,
  doctor, service, amount, reference, screenshot thumbnail (link to
  `/uploads/...`), submitted time, hold remaining. **Confirm** posts to
  `/api/admin/payments/{id}/confirm` and shows the resulting voucher
  reference (revenue is recorded in Finance automatically by the API);
  **Reject** posts a reason to `/api/admin/payments/{id}/reject`.
- **Appointments** — `GET /api/admin/appointments?doctorId=&date=`, with
  status (Held / PendingPayment / Confirmed / Rejected / Expired /
  Cancelled), patient, service, start/end, payment status.
- **Finance** — `GET /api/admin/finance?from=&to=`: revenue entries
  (date, patient, service, amount, Debit CliQ account, Credit Revenue
  FID 4, voucher no., CliQ reference) plus totals.
- **Clinic Settings** — `GET/PUT /api/admin/clinics/{id}/settings`:
  clinic CliQ alias, CliQ account mapping (chart-of-accounts code),
  Revenue account (default FID 4), currency.

> **Demo login only:** the admin sign-in accepts any email + password in
> demo mode. It must be replaced by the main GOclinic system's auth
> before real use. No real auth system is built here, and no credentials
> are stored in this code.

## Design & language

- Matches the main GOclinic site: dark slate/charcoal header & sidebar,
  white header band, pale grey-blue page background (`#eef2f7`), white
  cards with light-grey header bars, small rounded buttons (navy primary
  `#1f2a44`, teal, purple, green, orange +Add, red Save/Delete, blue
  Print/Reset). Footer: `Version 0.26.09.01-pre — Copyright © 2004-2026
  GoClinic. All rights reserved.`
- **EN / ع toggle** in the header translates the main labels
  (`src/i18n.js`); the page switches to RTL for Arabic.
- Dates are shown **DD/MM/YYYY** consistently.
- Laptop-first: on small screens a polite note is shown; nothing is
  blocked.

## Seed demo data (served by the API)

- Clinic: **Motasem Clinic** (`motasem-clinic`)
- Doctor: **Dr. Motasem** (general/dental)
- Services: **Consulting Fees** — 25 JOD, 30 min (existing GOclinic
  service ID 1000); **Dental Check-up & Cleaning** — 50 JOD, 120 min
- Working hours: Sun–Thu 09:00–17:00, Friday off

## Files

- `package.json`, `vite.config.js`, `index.html`, `.env.example`
- `src/main.jsx`, `src/App.jsx` (hash router, language toggle, header/footer)
- `src/api.js` — all fetch calls + error handling, date/money/countdown helpers
- `src/i18n.js` — EN/AR strings + weekday names
- `src/styles.css` — GOclinic look
- `src/components/HoldCountdown.jsx` — live 30:00 hold countdown
- `src/pages/BookingPage.jsx`, `PaymentPage.jsx`, `PendingPage.jsx`, `AdminPage.jsx`
