# GOclinic Patient Booking — Integration Handover

**For:** the programmer who owns the full main GOclinic website (goclinic.me)
**From:** the team building the separate patient-booking site (booking.goclinic.me)
**Date:** 2026-12-08
**Status:** booking site (ASP.NET Core API + React web app) and SQL Server database
(`GOclinicBooking`) are being built in parallel. This document is the contract
between the two sides. Everything marked **NEW** does not exist in the main
system today; everything marked **EXISTS** was verified live on 2026-12-08
(account "motasem", Professional Subscription, expiry 08/01/2027).

---

## 1. What this project is — the agreed spec in 10 lines

1. A **separate patient-booking website** (booking.goclinic.me), split from
   goclinic.me, opening in a **new tab**, **laptop only**, design matching the
   main site.
2. It serves **many clinics** — each doctor/clinic that buys GOclinic gets its
   own booking page/button as part of the service.
3. Patient flow: open page → choose doctor → choose appointment → enter
   **Name, Phone, Email (all mandatory; phone is for SMS confirmation)** →
   Confirm → quick availability check → pay → appointment auto-created on the
   doctor's Appointments page.
4. **Payment is manual CliQ ONLY.** The patient sees the clinic's CliQ alias,
   pays from their own bank app, then uploads a payment screenshot on the
   same page.
5. **Visa/Mastercard via Gate to Pay is CANCELLED** (decided 2026-12-08
   ~17:09). Do not build any card payment. Gate to Pay is not needed unless
   later used for automatic CliQ verification.
6. **No double-booking:** one slot = one patient only. Same doctor, same
   date/time can never be booked twice — enforced at the database level
   (unique filtered index, §6).
7. **30-minute hold:** when a patient starts paying, the slot is held for 30
   minutes. If the CliQ payment is not submitted/confirmed in time, the hold
   expires and the slot is freed.
8. **Service duration determines appointment length.** Duration is 1–300
   minutes (up to **5 hours**, not limited to 30/60) — e.g. a 2-hour service
   books 2 hours.
9. Each doctor has **their own schedule**: working days, start/end times,
   slot duration, max appointments per day/month, different days off and
   holidays, breaks. The booking page checks availability against that
   **plus** existing appointments. If a slot is taken, the patient is shown
   the nearest available slots (e.g. 3 close slots, or after an hour) or can
   pick again.
10. **Services are a new feature:** the doctor defines the services he offers,
    their types and each service's price; the patient selects a service and
    the price appears automatically. On confirmation the doctor gets an **app
    notification** that the appointment was booked by [patient name] and paid,
    and the amount goes down automatically as **revenue/income in
    Finance/Accounting**.

---

## 2. Per-clinic booking link / button

**No API is needed for the button itself.** It is a plain link that opens the
booking site in a new tab, with the clinic (and optionally the doctor) as URL
parameters:

```html
<a href="https://booking.goclinic.me/book?clinic=motasem-clinic&doctor=1"
   target="_blank" rel="noopener">Book an Appointment</a>
```

- `clinic` = the clinic's slug (e.g. `motasem-clinic`). **Required.**
- `doctor` = the doctor's id on the booking site. Optional — if omitted, the
  patient picks a doctor on the booking page.
- Put this button wherever patients reach the clinic: the clinic's public
  page / doctor profile on the main site, and anywhere else you link out to
  booking. The booking site handles doctor choice, availability, payment and
  confirmation; the main site only opens it.
- The booking site is a separate site on its own domain
  (`booking.goclinic.me` — confirm the final domain with Baraa); it is not a
  page embedded inside goclinic.me.

---

## 3. What you must add on the MAIN site

All page names/URLs below are the real ones, verified live 2026-12-08.
Items marked **NEW** are features to build; **EXISTS** is what is already
there (and what it lacks).

### (a) Services: duration field + CliQ alias field — NEW

- **Where:** Services live under **Inventory → Items** (`Items.aspx?id=-1&TypeID=1`).
- **EXISTS today:** the service form has Name, Price, Minimum Price, Tax
  Scheme, Pricing Mode. It has **NO duration field and NO CliQ-alias field**.
  The only Clinic service today is ID **1000 "Consulting Fees", Price 25,
  Fixed**.
- **NEW — add to the service form:**
  - `DurationMinutes` — integer, **1–300** minutes (up to 5 hours). This is
    what makes a 2-hour service book 2 hours. (The booking DB already has
    this as `Services.DurationMinutes` with a `CHECK 1–300`.)
  - The **CliQ alias is NOT a per-service field** — it is per clinic (see
    (c)). Do not add it to the service form.
- **Sync:** the booking site keeps its own `Services` table
  (`ExternalItemId` links back to your Items id, e.g. 1000). Until a live
  sync is built, the booking API is the source of truth for booking
  services; if you change a service (price/duration) on the main site,
  update it through the booking admin API too (see `PUT /api/doctors/{id}/schedule`
  and the services endpoints in §4), or tell us the main-site DB table so we
  can read it directly (open question, §8).

### (b) Schedule config per doctor — NEW

- **Where:** **DoctorSchedule.aspx** (Doctor Schedule page).
- **EXISTS today:** a week table Sun–Sat with A/B/C columns. The day editor
  shows only **three unnamed Search dropdowns (A/B/C) — no times, no
  duration**. The appointment grid is hourly 09:00 AM–06:00 PM, duration
  implied, not entered. Duration today is **global** in Settings > General:
  Sunday start, 09:00 AM–05:00 PM, Visit Time 15 min, Weekends Friday.
- **NEW — the doctor/clinic admin must be able to set, per doctor:**
  - working days (which weekdays are on/off),
  - start time and end time per working day,
  - slot duration / service duration (see (a)),
  - max appointments per day, max appointments per month,
  - holidays / days off (specific dates),
  - breaks (e.g. lunch) within a working day.
- The booking site stores all of this in `DoctorSchedules`,
  `DoctorHolidays`, `DoctorBreaks` and `Doctors.MaxAppointmentsPerMonth`
  (see §6). Your new schedule UI should write to the same fields — either
  through the booking API (`GET/PUT /api/doctors/{id}/schedule`) or, if you
  prefer, by writing to the booking database directly once we agree the
  connection (open question, §8). Do **not** keep a second, separate copy of
  the schedule on the main site that can drift from the booking site's copy.

### (c) Settings > Financial: CliQ alias + CliQ account + Revenue mapping — NEW

- **Where:** **Settings.aspx → Financial** (Settings > Financial).
- **EXISTS today:** only **Default Invoice Type (Credit/Cash)**. There is
  **no bank/gateway/alias/CliQ field at all**.
- **NEW — add these fields:**
  - `CliQAlias` — the clinic's CliQ alias, shown to patients on the payment
    page (e.g. demo value `MOTASEM.CLIQ` — placeholder, replace per clinic).
  - `CliQAccountCode` / `CliQAccountId` — the CliQ account in the Chart of
    Accounts (see (e)), used as the **Debit** account when a payment is
    confirmed.
  - `RevenueAccountFid` — default **4** ("Revenue"), the **Credit** account.
- The booking DB already has these on `Clinics`
  (`CliQAlias`, `CliQAccountCode`, `CliQAccountId`, `RevenueAccountFid`
  default 4, `Currency` default `'JOD'`). Your settings screen is the UI
  that fills them; the booking site reads them at payment time.

### (d) CliQ payment button — on the INVOICE page, NOT the Appointments page — NEW

- **Where:** the **Invoice page** (`Invoice.aspx?ID=-1`) and the **Patient
  Receivable list** (`InvoiceSearch.aspx?Status=patient_receivable`),
  **beside Paid/Remaining**.
- **Why the Invoice page:** it is the only place with a price/charge.
  **Do NOT put the payment button on the Appointments page**
  (`Appointment.aspx`) — its +Add dialog has only Name/Doctor/Date/Time/
  Remarks and the page has **no price/charge field at all**.
- **EXISTS today:** Invoice Type is **Credit/Cash/Insurance only** — there
  is no CliQ type. The **Invoice Paid field appeared READ-ONLY** in the New
  Invoice form, so today there is no way to record a CliQ payment against
  an invoice from the UI.
- **NEW — build a new payment-type/receipt path:**
  - a "CliQ" payment type/option on the invoice,
  - a way to record a confirmed CliQ payment (amount + CliQ reference)
    against the invoice, so Patient Paid rises and Patient Remaining falls,
    and the amount appears in the Paid Invoice Summary.
  - The booking API exposes confirmed payments at
    `GET /api/admin/finance` (§4) — consume that, or read
    `FinanceVouchers` / `CliQPayments` from the booking DB (open question,
    §8). Do not re-type the reference by hand if you can avoid it.
- Until this path exists, the **primary** finance recording is the Receipt
  Voucher route in §5; the invoice route is a **manual / main-system step**.

### (e) CliQ account creation in Chart of Accounts — NEW, prerequisite

- **Where:** **Chart of Accounts** (`Chartofaccounts1.aspx`).
- **EXISTS today:** Revenue is **FID 4 "Revenue"** (children: Sales, Sales
  Return, Other Revenue). There is **NO CliQ account** — the word "CliQ"
  was not found anywhere in Chart of Accounts, Settings, Invoice,
  Financial Transaction, Services or Appointments.
- **NEW — before auto-posting can work, create a CliQ account** (asset/bank
  type, e.g. code `110102` — demo value; use the clinic's real code) with a
  defined mapping, and put its code/id into the Settings fields from (c).
  Without this account there is nothing to debit, and the posting procedure
  (`sp_PostCliQRevenue`, `db/03_finance_mapping.sql`) will refuse to post
  and raise an error naming the missing mapping.

### (f) Doctor app notification on confirmed booking — NEW

- **EXISTS today:** nothing — there is no booking notification.
- **NEW — when a CliQ payment is confirmed and the appointment is created:**
  the doctor gets an **app notification**: "Appointment booked by [patient
  name] and paid" (with service, date and time). The booking side records
  it in `Notifications` (Channel `'App'`) and exposes it at
  `GET /api/notifications` (§4). How the doctor's app receives it (push,
  in-app feed, polling) is your side — see open question in §8.

---

## 4. API endpoints + payloads

Base URL (to confirm): `https://booking.goclinic.me/api`
All timestamps in requests/responses are **UTC ISO 8601** (`2026-12-13T10:00:00Z`).
Money is **JOD**, `decimal(18,2)`.

### Auth

- **Server-to-server calls from the main site** (confirm, reject, finance,
  admin appointments, schedule writes): header **`X-Api-Key: <key>`**.
  The key is issued per clinic, stored server-side only, and rotated by us.
  **Never put the key in a page, in JavaScript, or in a URL.**
- **Public booking calls** (availability, doctors, services, create booking,
  submit payment) need no key — they are rate-limited and validated
  server-side; the patient never sees the key.
- **Demo admin login** in the booking admin UI is **demo-only** (a light
  lock for the demo, like the portfolio admin). It is not a substitute for
  the API key and must not be treated as real security.
- **CORS:** in production, only `https://goclinic.me` (and
  `https://www.goclinic.me`) origins are allowed to call the API from a
  browser. Any other origin is rejected.

### `GET /api/doctors?clinic={slug}` — list doctors of a clinic

Response `200`:

```json
{
  "clinic": { "slug": "motasem-clinic", "name": "Motasem Clinic", "currency": "JOD" },
  "doctors": [
    { "id": 1, "fullName": "Dr. Motasem", "specialty": "General", "isActive": true }
  ]
}
```

### `GET /api/doctors/{id}/services` — services of a doctor

Response `200`:

```json
{
  "doctorId": 1,
  "services": [
    { "id": 1, "name": "Consulting Fees", "serviceType": "Consultation",
      "price": 25.00, "durationMinutes": 30, "externalItemId": 1000 },
    { "id": 2, "name": "Dental Check-up & Cleaning", "serviceType": "Check-up",
      "price": 50.00, "durationMinutes": 120, "externalItemId": null }
  ]
}
```

### `GET /api/availability?doctorId=1&serviceId=1&date=2026-12-13` — free slots

- `date` is the local clinic date (`YYYY-MM-DD`, Asia/Amman).
- The API checks, in order: doctor's weekly schedule for that weekday →
  holidays → breaks → existing live appointments (Held / PendingPayment /
  Confirmed) → max-per-day and max-per-month caps. Slots are generated from
  the service duration (a 120-minute service produces 120-minute slots).
- If the requested slot is taken, the response includes the nearest
  alternatives.

Response `200`:

```json
{
  "doctorId": 1,
  "serviceId": 1,
  "date": "2026-12-13",
  "durationMinutes": 30,
  "slots": [
    { "startUtc": "2026-12-13T07:00:00Z", "endUtc": "2026-12-13T07:30:00Z", "available": true },
    { "startUtc": "2026-12-13T08:00:00Z", "endUtc": "2026-12-13T08:30:00Z", "available": false }
  ],
  "nearestAvailable": [
    { "startUtc": "2026-12-13T09:00:00Z", "endUtc": "2026-12-13T09:30:00Z" }
  ]
}
```

### `POST /api/bookings` — create a booking (hold the slot)

Request:

```json
{
  "clinicSlug": "motasem-clinic",
  "doctorId": 1,
  "serviceId": 1,
  "patient": { "fullName": "Ahmad Ali", "phone": "+962791234567", "email": "ahmad@example.com" },
  "startUtc": "2026-12-13T07:00:00Z"
}
```

- `EndUtc` is computed server-side as `StartUtc + Service.DurationMinutes`.
- Name, Phone and Email are all mandatory (phone is for SMS confirmation).
- Response `201` — the slot is now **Held** for **30 minutes**:

```json
{
  "appointmentId": 42,
  "status": "Held",
  "doctorId": 1,
  "service": { "id": 1, "name": "Consulting Fees", "price": 25.00, "durationMinutes": 30 },
  "startUtc": "2026-12-13T07:00:00Z",
  "endUtc": "2026-12-13T07:30:00Z",
  "holdExpiresAtUtc": "2026-12-13T07:30:00Z",
  "cliqAlias": "MOTASEM.CLIQ",
  "amountDue": 25.00,
  "currency": "JOD"
}
```

- Response `409` — the slot was just taken by someone else (the DB filtered
  unique index rejected the second insert). The response carries
  `nearestAvailable` slots so the patient can pick again immediately.

### `POST /api/bookings/{id}/payment` — submit the CliQ payment (multipart)

`multipart/form-data`:

| Field | Type | Notes |
|---|---|---|
| `reference` | text | bank transaction/reference number — **required, must be unique** |
| `amount` | text/number | amount the patient paid — must equal the service price |
| `cliqAliasUsed` | text | the alias the patient paid to |
| `screenshot` | file | payment screenshot (jpg/png) — required |

- On success the appointment moves `Held → PendingPayment` and the payment
  row is created with the automatic check results (see §7).
- Response `200`:

```json
{
  "appointmentId": 42,
  "paymentId": 7,
  "status": "PendingPayment",
  "autoChecks": {
    "amountOk": true,
    "aliasOk": true,
    "recentOk": true,
    "referenceUniqueOk": true,
    "notes": "Amount 25.00 matches service price; alias matches clinic CliQ alias; payment date today; reference not used before."
  },
  "message": "Payment submitted. The clinic will confirm it shortly."
}
```

- If the 30-minute hold already expired, response `410` and the slot is
  freed — the patient must book again.

### `POST /api/admin/payments/{id}/confirm` — confirm a CliQ payment (X-Api-Key)

- Only for a payment in `Pending` status. On success:
  1. Payment → `Confirmed`, appointment → `Confirmed`,
  2. the finance voucher is posted automatically (§5),
  3. a notification is created for the doctor ("Appointment booked by
     [patient name] and paid").
- Response `200`:

```json
{
  "paymentId": 7,
  "appointmentId": 42,
  "status": "Confirmed",
  "voucherNo": "CV-2026-0001",
  "voucher": {
    "totalAmount": 25.00,
    "lines": [
      { "lineNo": 1, "account": "CliQ (110102)", "debit": 25.00, "credit": 0.00 },
      { "lineNo": 2, "account": "Revenue", "accountFid": 4, "debit": 0.00, "credit": 25.00 }
    ]
  }
}
```

### `POST /api/admin/payments/{id}/reject` — reject a CliQ payment (X-Api-Key)

Request:

```json
{ "reason": "Screenshot does not show a payment to the clinic CliQ alias." }
```

- Payment → `Rejected`, appointment → `Rejected`, the slot is freed.
- Response `200`: `{ "paymentId": 7, "appointmentId": 42, "status": "Rejected" }`.

### `GET /api/doctors/{id}/schedule` and `PUT /api/doctors/{id}/schedule` (X-Api-Key for PUT)

`GET` response `200`:

```json
{
  "doctorId": 1,
  "maxAppointmentsPerMonth": 300,
  "weekly": [
    { "dayOfWeek": 0, "isWorkingDay": true, "startTime": "09:00", "endTime": "17:00", "maxPerDay": 16 },
    { "dayOfWeek": 5, "isWorkingDay": false, "startTime": null, "endTime": null, "maxPerDay": null }
  ],
  "holidays": [ { "date": "2026-12-25", "reason": "Christmas" } ],
  "breaks": [ { "dayOfWeek": 0, "startTime": "13:00", "endTime": "14:00" } ]
}
```

`PUT` accepts the same shape (weekly / holidays / breaks replaced as sent).
`dayOfWeek`: 0 = Sunday … 6 = Saturday.

### `GET /api/admin/finance?clinic={slug}&from=2026-12-01&to=2026-12-31` (X-Api-Key)

Confirmed CliQ payments and their vouchers — this is what the main site
consumes for the invoice route (§3d) and for reporting.

Response `200`:

```json
{
  "clinic": "motasem-clinic",
  "vouchers": [
    {
      "voucherNo": "CV-2026-0001",
      "voucherDate": "2026-12-13",
      "appointmentId": 42,
      "patient": "Ahmad Ali",
      "service": "Consulting Fees",
      "reference": "DEMO-REF-0001",
      "totalAmount": 25.00,
      "lines": [
        { "lineNo": 1, "account": "CliQ (110102)", "debit": 25.00, "credit": 0.00 },
        { "lineNo": 2, "account": "Revenue", "accountFid": 4, "debit": 0.00, "credit": 25.00 }
      ]
    }
  ]
}
```

### `GET /api/admin/appointments?clinic={slug}&date=2026-12-13&status=Confirmed` (X-Api-Key)

Appointments for the doctor's Appointments page (the main site reads this
to show online bookings beside manually added ones, until a direct DB sync
is agreed — §8).

Response `200`:

```json
{
  "appointments": [
    {
      "id": 42, "doctorId": 1, "patient": "Ahmad Ali", "phone": "+962791234567",
      "service": "Consulting Fees", "price": 25.00, "durationMinutes": 30,
      "startUtc": "2026-12-13T07:00:00Z", "endUtc": "2026-12-13T07:30:00Z",
      "status": "Confirmed", "paymentReference": "DEMO-REF-0001"
    }
  ]
}
```

### `GET /api/notifications?doctorId=1` (X-Api-Key)

Response `200`:

```json
{
  "notifications": [
    {
      "id": 3, "doctorId": 1, "appointmentId": 42, "channel": "App",
      "message": "Appointment booked by Ahmad Ali and paid — Consulting Fees, 2026-12-13 10:00.",
      "isRead": false, "createdAtUtc": "2026-12-13T07:05:00Z"
    }
  ]
}
```

`POST /api/notifications/{id}/read` marks one as read.

### No-show rule — `POST /api/bookings/rebook` + grace period (added 2026-12-11)

No refund for a no-show. A confirmed, paid appointment becomes `NoShow`
once `now > StartUtc + Doctor.GracePeriodMinutes` (doctor-set, **15–360
min, default 30**), marked automatically by the every-minute sweep
(`HoldExpiryService`) or manually by the doctor. The confirmed payment
stays as revenue — its Receipt Voucher is **not** reversed — and its
credit can be rebooked **once** with the same payment: the patient
re-enters the CliQ transaction reference + their national ID
(`Patients.NationalId`, collected at booking, verified at payment) and
books a new slot on `#/rebook`. The rebook page shows the same day
availability as the first booking (busy slots unavailable, 3 nearest
slots when a slot is taken). The new appointment is created directly as
`Confirmed` (already paid); **no new finance voucher is posted** and a
doctor notification is created instead.

`POST /api/bookings/rebook` — body:

```json
{ "reference": "DEMO-REF-0001", "nationalId": "1000000000", "doctorId": 1, "serviceId": 1, "startUtc": "2026-12-14T07:00:00Z" }
```

- `200` — `{ "bookingId": 43, "status": "Confirmed", "startUtc": "…", "endUtc": "…", "message": "Rebooked using your previous confirmed CliQ payment — no new payment needed." }`
- `404` — no payment exists for this reference.
- `409` — slot busy (`{ "error", "nearestAvailable": [...] }` — same 3 nearest slots as booking) or credit not eligible: already rebooked, original appointment not `NoShow`, or national ID mismatch.
- `400` — missing/invalid reference or national ID (digits, 9–20).

`GET /api/admin/doctors/{id}/settings` (X-Api-Key) — `{ "doctorId": 1, "fullName": "Dr. Motasem", "gracePeriodMinutes": 30, "maxAppointmentsPerMonth": 300 }`.

`PUT /api/admin/doctors/{id}/grace-period` (X-Api-Key) — body `{ "gracePeriodMinutes": 60 }`; `400` outside 15–360.

`POST /api/admin/appointments/{id}/no-show` (X-Api-Key) — only for a
`Confirmed` appointment, otherwise `409`. Sets status `NoShow`.
`GET /api/admin/appointments` now also returns `nationalId` and
`originalPaymentId` (set when the appointment is a no-show rebook).

---

## 5. Finance auto-posting contract

**Primary route (b) — Receipt Voucher (automatic, in the booking system):**

When a CliQ payment is confirmed (`POST /api/admin/payments/{id}/confirm`),
the booking system inserts one voucher (`FinanceVouchers` + two
`FinanceVoucherLines`, via `dbo.sp_PostCliQRevenue` in
`db/03_finance_mapping.sql`):

| Line | Account | Debit | Credit |
|---|---|---|---|
| 1 | CliQ account — `Clinics.CliQAccountCode` (e.g. `110102`; FID from `Clinics.CliQAccountId`) | amount | 0 |
| 2 | Revenue — **FID 4** (`Clinics.RevenueAccountFid`, default 4; child "Sales") | 0 | amount |

- `Reference` = the CliQ payment reference.
- `Remarks` = patient name + service + date + CliQ reference
  (e.g. `Ahmad Ali — Consulting Fees — 2026-12-13 10:00 — CliQ ref DEMO-REF-0001`).
- The voucher is **idempotent**: the procedure refuses to post a second
  voucher for the same appointment, refuses to post unless the payment is
  `Confirmed`, and refuses to post (with a clear error) if the clinic has
  no CliQ account configured — so a missing Chart of Accounts mapping fails
  loudly instead of posting to a wrong account.
- **Your side:** mirror this voucher into the main system as a Receipt
  Voucher in **Financial Transaction** (`Transactions1.aspx`): From = CliQ
  account, To = Revenue FID 4, same reference/remarks. It then appears in
  the Receipt Voucher list and in the Revenue statement
  (`report.aspx?type=AccountStatement&FID=4&today`).
- **No-show rebook posts NO voucher.** When a No-Show patient rebooks with
  the same payment (`POST /api/bookings/rebook`), the revenue was already
  posted for the original payment — the new appointment is created as
  `Confirmed` without any new finance posting. Do not mirror a second
  voucher for it.

**Secondary route (a) — Invoice Paid (manual / main-system step):**

- Set the Invoice Paid amount = the confirmed CliQ amount, with
  Reference/Remarks = CliQ reference + patient + service + date.
- This is **not automatic** in the booking system: the Invoice Paid field
  is read-only in the New Invoice form and Invoice Type has no CliQ option,
  so it needs the new payment-type path from §3(d). Consume
  `GET /api/admin/finance` for the data.
- When done, Patient Paid rises, Patient Remaining falls, and the amount
  appears in the Paid Invoice Summary.

**Stated plainly: automatic invoice-to-Revenue posting was NOT verified
live** (the demo clinic had no invoices at all). Do not assume an invoice
automatically posts to Revenue — the voucher route above is the posting
that is actually built.

---

## 6. Data model summary

Database **`GOclinicBooking`** (SQL Server). Full DDL: `db/01_schema.sql`;
seed: `db/02_seed.sql`; finance mapping + posting procedure:
`db/03_finance_mapping.sql`.

| Table | Purpose |
|---|---|
| `Clinics` | Clinic + slug (unique) + CliQ alias + CliQ account code/id + Revenue FID (default 4) + currency `JOD` |
| `Doctors` | Doctor + clinic + specialty + `MaxAppointmentsPerMonth` |
| `DoctorSchedules` | One row per weekday per doctor: working day, start/end, `MaxPerDay`; unique `(DoctorId, DayOfWeek)` |
| `DoctorHolidays` | Specific off-dates; unique `(DoctorId, HolidayDate)` |
| `DoctorBreaks` | Recurring breaks per weekday (e.g. lunch 13:00–14:00) |
| `Services` | Name, type, price, `DurationMinutes` (CHECK 1–300), `ExternalItemId` (main-system Items id, e.g. 1000) |
| `Patients` | Name, Phone, Email; unique `(Phone, Email)` |
| `Appointments` | Doctor, service, patient, clinic, `StartUtc`, `EndUtc`, status, `HoldExpiresAtUtc` |
| `CliQPayments` | One payment per appointment; unique `Reference`; automatic-check flags |
| `FinanceVouchers` / `FinanceVoucherLines` | Receipt-voucher posting (Debit CliQ / Credit Revenue FID 4) |
| `Notifications` | Doctor notifications (Channel `'App'` / `'SMS'` / `'Email'`) |

**The double-booking guard** — the single most important constraint:

```sql
CREATE UNIQUE NONCLUSTERED INDEX UX_Appointments_Doctor_Start_Active
    ON dbo.Appointments (DoctorId, StartUtc)
    WHERE Status IN ('Held', 'PendingPayment', 'Confirmed');
```

- The same doctor can never have two **live** (Held / PendingPayment /
  Confirmed) appointments at the same start time — even under concurrent
  requests, the database rejects the second insert and the API returns
  `409` with nearest available slots.
- Statuses `Rejected`, `Expired` and `Cancelled` do **not** block the slot,
  so a freed slot can be rebooked immediately.
- Note the honest scope: the index guards the **exact start time**. Services
  have different durations, so overlapping-but-different-start appointments
  are prevented by the API's availability check, which tests the whole
  `[StartUtc, EndUtc)` interval against live appointments, the doctor's
  schedule, breaks and holidays **before** inserting. The filtered index is
  the last-resort guard for the exact-start race.
- `EndUtc` is stored (computed by the API as `StartUtc + Service.DurationMinutes`)
  with `CHECK (EndUtc > StartUtc)`; it cannot be a persisted computed column
  because it depends on another table's duration.

**30-minute hold + expiry job:**

- On booking, the appointment is `Held` with
  `HoldExpiresAtUtc = CreatedAt + 30 minutes`.
- A background job (in the booking API) runs every minute: any `Held`
  appointment whose `HoldExpiresAtUtc` has passed and which has no submitted
  payment becomes `Expired`, freeing the slot. A payment submitted at
  `Held` moves the appointment to `PendingPayment` (no longer subject to
  the hold expiry); if the payment is then rejected, the appointment
  becomes `Rejected` and the slot is freed.
- If a payment is submitted **after** the hold expired, the API returns
  `410` and the patient must book again.

---

## 7. Screenshot verification — the honest limit

- The API runs **automatic checks** when a screenshot is submitted and
  stores the result on `CliQPayments`:
  `AutoCheckAmountOk` (amount = service price),
  `AutoCheckAliasOk` (alias paid to = clinic's CliQ alias),
  `AutoCheckRecentOk` (payment date/time is recent — same day),
  `AutoCheckReferenceUniqueOk` (reference not used before — enforced by the
  unique index on `Reference`).
- **A screenshot alone cannot be proven real automatically.** A patient
  could upload an edited or reused screenshot that passes all four checks.
  That is why the flow is: automatic checks **+ hold + doctor/clinic manual
  confirmation** (`confirm` / `reject`). The doctor sees the screenshot and
  the check results before confirming.
- Full automatic verification would need a **real CliQ transaction check**
  via Gate to Pay or a bank API — **not built**, because card payment via
  Gate to Pay was cancelled and no bank API access exists today. If that
  ever becomes available, it plugs in at the `POST /api/bookings/{id}/payment`
  step and the manual-confirm step becomes optional.

---

## 8. Open questions for you

1. **Main-site DB access / connection for Appointments + Finance tables:**
   can the booking API read/write the main GOclinic database directly (which
   tables hold Appointments and Financial Transactions, and what connection
   do we get), or must everything go through the HTTP endpoints in §4?
   This decides whether confirmed online bookings appear on the doctor's
   Appointments page automatically, or only via `GET /api/admin/appointments`.
2. **Notification channel in the doctor app:** how does the doctor's app
   receive notifications — push, in-app feed, or polling
   `GET /api/notifications`? (The booking side records them and exposes the
   endpoint; delivery into the app is yours.)
3. **SMS provider for patient confirmation:** the patient gives a phone
   number for SMS confirmation. Which SMS provider/account does the clinic
   use, and who sends the message — the booking site or the main site?
   (Until this is decided, confirmation is shown on-screen after booking
   and the phone number is stored for the clinic to use.)

---

## 9. Files in this delivery

| File | Contents |
|---|---|
| `db/01_schema.sql` | Full SQL Server schema for `GOclinicBooking` (idempotent; run first) |
| `db/02_seed.sql` | Demo seed: clinic "Motasem Clinic", Dr. Motasem, Sun–Thu 09:00–17:00, services 25 / 50 JOD, one optional demo appointment |
| `db/03_finance_mapping.sql` | Finance posting rules + `dbo.sp_PostCliQRevenue` (transactional, idempotent) |
| `HANDOVER.md` | This document |

**Demo data warning (again, because it matters):** the seed values are
placeholders — CliQ alias `MOTASEM.CLIQ`, CliQ account code `110102`,
doctor "Dr. Motasem", the demo patient and demo appointment. The real demo
clinic is largely empty (Patients 2, Users 2, everything else 0, no invoices
today), so none of this is real data. Replace the alias, the account code
(after creating the real CliQ account in Chart of Accounts) and the
clinic/doctor rows per clinic before go-live, and delete the demo patient /
demo appointment on any real clinic database.

**What was verified live vs. what was not:**

- Verified live 2026-12-08: no CliQ anywhere in the main system; Invoice
  Type Credit/Cash/Insurance; Invoice Paid read-only; "Financial" sidebar
  (no "Finance"/"Accounting" menu); Receipt Voucher is a generic
  double-entry form; Revenue FID 4 with children Sales / Sales Return /
  Other Revenue; Services under Inventory with no duration/CliQ field
  (only item 1000 "Consulting Fees", 25, Fixed); DoctorSchedule is a week
  table with A/B/C dropdowns and no times; global duration in Settings >
  General (Sun, 09:00–17:00, Visit Time 15 min, Weekends Friday); Account
  ID 26120800, Account Name "motasem".
- **Not verified / not claimed:** automatic invoice-to-Revenue posting;
  any real paid-invoice example (none existed); the main-site DB schema for
  Appointments/Finance (hence open question 1); SMS provider; the final
  booking domain (`booking.goclinic.me` to be confirmed).
