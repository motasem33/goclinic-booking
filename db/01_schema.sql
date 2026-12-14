/* ============================================================================
   GOclinic Patient Booking — 01_schema.sql
   ----------------------------------------------------------------------------
   Database : GOclinicBooking
   Target   : Microsoft SQL Server (T-SQL)
   Purpose  : Schema for the separate patient-booking site
              (booking.goclinic.me) that sits beside the main GOclinic system
              (goclinic.me) and is linked to it by API + a simple button.

   Verified context (live checks 2026-12-08, GOclinic account "motasem",
   Professional Subscription, expiry 08/01/2027):
     - The main GOclinic system has NO CliQ screen, field, payment method
       or account. Invoice Type is only Credit/Cash (Invoice page also
       shows Insurance). Invoice Paid field is READ-ONLY in the New
       Invoice form.
     - There is NO menu item literally called "Finance" or "Accounting" —
       the sidebar heading is "Financial" (Invoices, Draft Invoices,
       Financial Transaction, Reports, Insurance).
     - Financial Transaction / Receipt Voucher (Transactions1.aspx) is a
       generic double-entry form: From/To account search (e.g. 110101
       Cash), Debit/Credit/Remarks, no patient/invoice/payment-method
       field. It is the SECONDARY recording point for CliQ revenue.
     - Services live under Inventory (Items.aspx?id=-1&TypeID=1) and today
       have Name, Price, Minimum Price, Tax Scheme, Pricing Mode — NO
       duration field and NO CliQ-alias field. Only Clinic service today
       is ID 1000 "Consulting Fees", Price 25, Fixed.
     - DoctorSchedule.aspx is a week table Sun–Sat with A/B/C columns
       (three unnamed Search dropdowns in the day editor) — no times,
       no duration. Appointment grid is hourly 09:00 AM–06:00 PM.
       Duration today is global in Settings > General: Sunday start,
       09:00 AM–05:00 PM, Visit Time 15 min, Weekends Friday.
     - The demo clinic is largely empty (dashboard Patients 2, Users 2,
       everything else 0, no invoices today) — no real paid-invoice
       example could be observed. Automatic invoice-to-Revenue posting
       was NOT verified live and is NOT claimed here.

   Payment model (agreed 2026-12-08 ~17:09):
     - Manual CliQ ONLY. Visa/Mastercard via Gate to Pay is CANCELLED —
       do not build any card payment in this schema or in the API.
     - Patient pays the clinic's CliQ alias from their own bank app,
       then uploads a payment screenshot on the booking page.
     - A temporary hold lasts 30 minutes; if the CliQ payment is not
       confirmed in time, the hold expires and the slot is freed.
     - Service duration (1–300 min, i.e. up to 5 hours) determines the
       appointment length. One slot = one patient: enforced at the
       DATABASE level by a unique filtered index (see Appointments).

   Conventions:
     - All timestamps are UTC (DATETIME2). The booking UI converts to
       the clinic's local time (Asia/Amman) for display only.
     - DayOfWeek follows .NET System.DayOfWeek: 0 = Sunday … 6 = Saturday.
     - Money is JOD. DECIMAL(18,2) throughout.
     - Idempotent where practical: every CREATE TABLE / INDEX is guarded
       by IF NOT EXISTS / sys checks, so the script can be re-run.
       (ALTERs that add a column are guarded the same way.)
     - No passwords or credentials are stored anywhere in this schema.
   ============================================================================ */

USE master;
GO

IF NOT EXISTS (SELECT 1 FROM sys.databases WHERE name = N'GOclinicBooking')
BEGIN
    CREATE DATABASE GOclinicBooking;
END
GO

USE GOclinicBooking;
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------------------
   Clinics
   One row per clinic that buys GOclinic and gets its own booking page.
   CliQAlias / CliQAccountCode are the clinic's own values, entered by the
   doctor/clinic admin in Settings > Financial on the MAIN site (new fields —
   Settings.aspx today has only Default Invoice Type, Credit/Cash).
   CliQAccountCode must match the CliQ account created in Chart of Accounts
   (Chartofaccounts1.aspx) on the main system, otherwise auto-posting
   cannot map to a real account.
   RevenueAccountFid = 4 ("Revenue") in the main Chart of Accounts.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Clinics')
BEGIN
    CREATE TABLE dbo.Clinics (
        Id                  INT IDENTITY(1,1) NOT NULL,
        Name                NVARCHAR(200) NOT NULL,
        Slug                NVARCHAR(100) NOT NULL,   -- URL slug, e.g. 'motasem-clinic'
        CliQAlias           NVARCHAR(100) NULL,       -- clinic's CliQ alias, shown to patients
        CliQAccountCode     NVARCHAR(50)  NULL,       -- e.g. '110102'; must exist in Chart of Accounts
        CliQAccountId       INT           NULL,       -- main-system Chart of Accounts row id, if known
        RevenueAccountFid   INT           NOT NULL CONSTRAINT DF_Clinics_RevenueAccountFid DEFAULT (4),
        Currency            NCHAR(3)      NOT NULL CONSTRAINT DF_Clinics_Currency DEFAULT (N'JOD'),
        CreatedAt           DATETIME2(0)  NOT NULL CONSTRAINT DF_Clinics_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt           DATETIME2(0)  NOT NULL CONSTRAINT DF_Clinics_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Clinics PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT UQ_Clinics_Slug UNIQUE NONCLUSTERED (Slug)
    );
END
GO

/* ---------------------------------------------------------------------------
   Doctors
   MaxAppointmentsPerMonth is the per-doctor monthly cap set by the
   doctor/clinic admin (new — the main system has no such field today).
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Doctors')
BEGIN
    CREATE TABLE dbo.Doctors (
        Id                      INT IDENTITY(1,1) NOT NULL,
        ClinicId                INT           NOT NULL,
        FullName                NVARCHAR(200) NOT NULL,
        Specialty               NVARCHAR(200) NULL,
        Email                   NVARCHAR(200) NULL,
        Phone                   NVARCHAR(50)  NULL,
        IsActive                BIT           NOT NULL CONSTRAINT DF_Doctors_IsActive DEFAULT (1),
        MaxAppointmentsPerMonth INT           NULL,   -- NULL = no monthly cap
        GracePeriodMinutes      INT           NOT NULL CONSTRAINT DF_Doctors_GracePeriodMinutes DEFAULT (30), -- no-show grace, minutes, 15–360 (set by the doctor)
        CreatedAt               DATETIME2(0)  NOT NULL CONSTRAINT DF_Doctors_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt               DATETIME2(0)  NOT NULL CONSTRAINT DF_Doctors_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Doctors PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_Doctors_Clinics FOREIGN KEY (ClinicId)
            REFERENCES dbo.Clinics (Id),
        CONSTRAINT CK_Doctors_GracePeriodMinutes CHECK (GracePeriodMinutes BETWEEN 15 AND 360)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Doctors_ClinicId')
    CREATE NONCLUSTERED INDEX IX_Doctors_ClinicId ON dbo.Doctors (ClinicId);
GO

/* ---------------------------------------------------------------------------
   DoctorSchedules — one row per weekday per doctor.
   NEW feature: the main system (DoctorSchedule.aspx) is only a week table
   with A/B/C dropdowns and no times, so working days / start / end /
   max-per-day are all defined here (and mirrored into the main site by
   the main-site programmer — see HANDOVER.md).
   DayOfWeek: 0 = Sunday … 6 = Saturday.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'DoctorSchedules')
BEGIN
    CREATE TABLE dbo.DoctorSchedules (
        Id           INT IDENTITY(1,1) NOT NULL,
        DoctorId     INT          NOT NULL,
        DayOfWeek    INT          NOT NULL,   -- 0=Sunday … 6=Saturday
        IsWorkingDay BIT          NOT NULL CONSTRAINT DF_DoctorSchedules_IsWorkingDay DEFAULT (1),
        StartTime    TIME(0)      NULL,       -- e.g. 09:00
        EndTime      TIME(0)      NULL,       -- e.g. 17:00
        MaxPerDay    INT          NULL,       -- NULL = no daily cap
        CreatedAt    DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorSchedules_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt    DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorSchedules_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_DoctorSchedules PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_DoctorSchedules_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT UQ_DoctorSchedules_Doctor_Day UNIQUE NONCLUSTERED (DoctorId, DayOfWeek),
        CONSTRAINT CK_DoctorSchedules_DayOfWeek CHECK (DayOfWeek BETWEEN 0 AND 6),
        CONSTRAINT CK_DoctorSchedules_Times CHECK (
            (IsWorkingDay = 0 AND StartTime IS NULL AND EndTime IS NULL)
            OR (IsWorkingDay = 1 AND StartTime IS NOT NULL AND EndTime IS NOT NULL AND EndTime > StartTime)
        )
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DoctorSchedules_DoctorId')
    CREATE NONCLUSTERED INDEX IX_DoctorSchedules_DoctorId ON dbo.DoctorSchedules (DoctorId);
GO

/* ---------------------------------------------------------------------------
   DoctorHolidays — specific dates the doctor is off (holidays / leave).
   Overrides the weekly schedule for that date.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'DoctorHolidays')
BEGIN
    CREATE TABLE dbo.DoctorHolidays (
        Id          INT IDENTITY(1,1) NOT NULL,
        DoctorId    INT          NOT NULL,
        HolidayDate DATE         NOT NULL,
        Reason      NVARCHAR(200) NULL,
        CreatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorHolidays_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorHolidays_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_DoctorHolidays PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_DoctorHolidays_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT UQ_DoctorHolidays_Doctor_Date UNIQUE NONCLUSTERED (DoctorId, HolidayDate)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DoctorHolidays_DoctorId')
    CREATE NONCLUSTERED INDEX IX_DoctorHolidays_DoctorId ON dbo.DoctorHolidays (DoctorId);
GO

/* ---------------------------------------------------------------------------
   DoctorBreaks — recurring daily breaks within a working day
   (e.g. lunch 13:00–14:00 every Sunday). Breaks are excluded from
   availability. DayOfWeek: 0 = Sunday … 6 = Saturday.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'DoctorBreaks')
BEGIN
    CREATE TABLE dbo.DoctorBreaks (
        Id        INT IDENTITY(1,1) NOT NULL,
        DoctorId  INT          NOT NULL,
        DayOfWeek INT          NOT NULL,   -- 0=Sunday … 6=Saturday
        StartTime TIME(0)      NOT NULL,
        EndTime   TIME(0)      NOT NULL,
        CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorBreaks_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DoctorBreaks_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_DoctorBreaks PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_DoctorBreaks_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT CK_DoctorBreaks_DayOfWeek CHECK (DayOfWeek BETWEEN 0 AND 6),
        CONSTRAINT CK_DoctorBreaks_Times CHECK (EndTime > StartTime)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DoctorBreaks_DoctorId')
    CREATE NONCLUSTERED INDEX IX_DoctorBreaks_DoctorId ON dbo.DoctorBreaks (DoctorId);
GO

/* ---------------------------------------------------------------------------
   Services — the services a doctor offers, with price and duration.
   NEW fields vs the main system: DurationMinutes (1–300, i.e. up to 5 h)
   and the link to the clinic's CliQ alias lives on Clinics, not here.
   In the main system services live under Inventory
   (Items.aspx?id=-1&TypeID=1) with Name, Price, Minimum Price, Tax Scheme,
   Pricing Mode — NO duration, NO CliQ field. ExternalItemId links a
   booking service back to its main-system inventory item
   (e.g. 1000 = "Consulting Fees").
   ServiceType is free text so the doctor can define his own types
   (e.g. 'Consultation', 'Check-up', 'Cleaning', 'Procedure').
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Services')
BEGIN
    CREATE TABLE dbo.Services (
        Id             INT IDENTITY(1,1) NOT NULL,
        DoctorId       INT           NULL,       -- NULL = clinic-wide service (any doctor)
        ClinicId       INT           NOT NULL,
        Name           NVARCHAR(200) NOT NULL,
        ServiceType    NVARCHAR(100) NULL,
        Price          DECIMAL(18,2) NOT NULL,
        DurationMinutes INT          NOT NULL CONSTRAINT DF_Services_DurationMinutes DEFAULT (30),
        IsActive       BIT           NOT NULL CONSTRAINT DF_Services_IsActive DEFAULT (1),
        ExternalItemId INT           NULL,       -- main-system Items id, e.g. 1000
        CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_Services_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_Services_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Services PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_Services_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT FK_Services_Clinics FOREIGN KEY (ClinicId)
            REFERENCES dbo.Clinics (Id),
        CONSTRAINT CK_Services_Price CHECK (Price >= 0),
        CONSTRAINT CK_Services_DurationMinutes CHECK (DurationMinutes BETWEEN 1 AND 300)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Services_DoctorId')
    CREATE NONCLUSTERED INDEX IX_Services_DoctorId ON dbo.Services (DoctorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Services_ClinicId')
    CREATE NONCLUSTERED INDEX IX_Services_ClinicId ON dbo.Services (ClinicId);
GO

/* ---------------------------------------------------------------------------
   Patients
   Name, Phone and Email are all mandatory at booking (phone is used for
   the SMS confirmation). Unique on (Phone, Email) so the same person is
   not duplicated; the API upserts on this key.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Patients')
BEGIN
    CREATE TABLE dbo.Patients (
        Id        INT IDENTITY(1,1) NOT NULL,
        FullName  NVARCHAR(200) NOT NULL,
        Phone     NVARCHAR(50)  NOT NULL,
        Email     NVARCHAR(200) NOT NULL,
        NationalId NVARCHAR(20) NOT NULL CONSTRAINT DF_Patients_NationalId DEFAULT (N''), -- Jordanian personal ID, mandatory at booking; identity key for payment + no-show rebook
        CreatedAt DATETIME2(0)  NOT NULL CONSTRAINT DF_Patients_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt DATETIME2(0)  NOT NULL CONSTRAINT DF_Patients_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Patients PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT UQ_Patients_Phone_Email UNIQUE NONCLUSTERED (Phone, Email)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Patients_NationalId')
    CREATE NONCLUSTERED INDEX IX_Patients_NationalId ON dbo.Patients (NationalId);
GO

/* ---------------------------------------------------------------------------
   Appointments
   ---------------------------------------------------------------------------
   EndUtc is STORED, not a persisted computed column, because it depends
   on the chosen Service's DurationMinutes (a cross-table value). The API
   computes EndUtc = StartUtc + Service.DurationMinutes at booking time
   and the CHECK below guarantees EndUtc > StartUtc. DurationMinutes is
   also derivable as DATEDIFF(MINUTE, StartUtc, EndUtc).

   Status lifecycle:
     Held            – slot reserved while the patient is on the payment
                       page; HoldExpiresAtUtc = CreatedAt + 30 minutes.
     PendingPayment  – CliQ payment screenshot submitted, awaiting the
                       doctor/clinic decision.
     Confirmed       – CliQ payment confirmed (see CliQPayments) and the
                       appointment is live on the doctor's Appointments page.
     Rejected        – CliQ payment rejected (fake / wrong amount / wrong
                       alias / duplicate reference).
     Expired         – the 30-minute hold lapsed without a payment
                       submission; the slot is freed.
     Cancelled       – cancelled by patient or clinic after confirmation.
     NoShow          – confirmed + paid, but the patient did not attend
                       past StartUtc + the doctor's grace period (15–360
                       min). NO refund: the payment stays as revenue and
                       its credit can be rebooked ONCE
                       (CliQPayments.RebookedAppointmentId /
                       Appointments.OriginalPaymentId).

   NO-DOUBLE-BOOKING — the critical constraint:
     UX_Appointments_Doctor_Start_Active is a UNIQUE FILTERED INDEX on
     (DoctorId, StartUtc) for rows whose Status is Held, PendingPayment
     or Confirmed. The same doctor can never hold two live appointments
     at the same start time, even under concurrent requests — the
     database rejects the second insert, and the API surfaces that as
     "slot just taken, here are the nearest available slots".
     (The index is on StartUtc only: services have different durations,
     so overlapping-but-different-start appointments are prevented by
     the API's availability check, which tests the whole
     [StartUtc, EndUtc) interval against live appointments AND the
     doctor's schedule/breaks/holidays before inserting. The filtered
     index is the last-resort guard for the exact-start race.)
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Appointments')
BEGIN
    CREATE TABLE dbo.Appointments (
        Id               INT IDENTITY(1,1) NOT NULL,
        DoctorId         INT           NOT NULL,
        ServiceId        INT           NOT NULL,
        PatientId        INT           NOT NULL,
        ClinicId         INT           NOT NULL,
        StartUtc         DATETIME2(0)  NOT NULL,
        EndUtc           DATETIME2(0)  NOT NULL,   -- StartUtc + Service.DurationMinutes (set by API)
        Status           VARCHAR(20)   NOT NULL CONSTRAINT DF_Appointments_Status DEFAULT ('Held'),
        HoldExpiresAtUtc DATETIME2(0)  NULL,       -- CreatedAt + 30 min while Status = 'Held'
        OriginalPaymentId INT          NULL,       -- no-show rebook only: the confirmed CliQPayment whose credit was reused
        Remarks          NVARCHAR(500) NULL,       -- patient remarks from the booking form (EF Appointment.Remarks)
        CreatedAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_Appointments_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_Appointments_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Appointments PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_Appointments_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT FK_Appointments_Services FOREIGN KEY (ServiceId)
            REFERENCES dbo.Services (Id),
        CONSTRAINT FK_Appointments_Patients FOREIGN KEY (PatientId)
            REFERENCES dbo.Patients (Id),
        CONSTRAINT FK_Appointments_Clinics FOREIGN KEY (ClinicId)
            REFERENCES dbo.Clinics (Id),
        -- NOTE: FK_Appointments_OriginalPayment -> CliQPayments is added in the
        -- no-show upgrade block at the end of this script, because CliQPayments
        -- is created after Appointments and the referenced table must exist first.
        CONSTRAINT CK_Appointments_Status CHECK (Status IN ('Held','PendingPayment','Confirmed','Rejected','Expired','Cancelled','NoShow')),
        CONSTRAINT CK_Appointments_EndAfterStart CHECK (EndUtc > StartUtc)
    );
END
GO

/* The no-double-booking guard. Filtered unique index: only live
   (Held / PendingPayment / Confirmed) appointments block a slot. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Appointments_Doctor_Start_Active')
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_Appointments_Doctor_Start_Active
        ON dbo.Appointments (DoctorId, StartUtc)
        WHERE Status IN ('Held', 'PendingPayment', 'Confirmed');
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Appointments_Doctor_Start')
    CREATE NONCLUSTERED INDEX IX_Appointments_Doctor_Start ON dbo.Appointments (DoctorId, StartUtc);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Appointments_PatientId')
    CREATE NONCLUSTERED INDEX IX_Appointments_PatientId ON dbo.Appointments (PatientId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Appointments_ClinicId')
    CREATE NONCLUSTERED INDEX IX_Appointments_ClinicId ON dbo.Appointments (ClinicId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Appointments_ServiceId')
    CREATE NONCLUSTERED INDEX IX_Appointments_ServiceId ON dbo.Appointments (ServiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Appointments_Status')
    CREATE NONCLUSTERED INDEX IX_Appointments_Status ON dbo.Appointments (Status);
GO

/* ---------------------------------------------------------------------------
   CliQPayments — one manual CliQ payment per appointment.
   Flow: patient pays the clinic's CliQ alias in their own bank app, then
   uploads a screenshot on the payment page. The API runs automatic checks
   (amount = service price, alias = clinic CliQ alias, payment recent,
   reference not reused before) and stores the results; the doctor/clinic
   then confirms or rejects. A screenshot alone can NEVER be proven real
   automatically — see HANDOVER.md "honest limit". Full automatic
   verification would need a real CliQ transaction check via Gate to Pay
   or a bank API, which is NOT built (card payment via Gate to Pay was
   cancelled 2026-12-08).
   Reference is the bank transaction/reference number the patient types
   in (or that OCR reads from the screenshot); it must be unique so the
   same payment cannot be used for two bookings.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'CliQPayments')
BEGIN
    CREATE TABLE dbo.CliQPayments (
        Id                          INT IDENTITY(1,1) NOT NULL,
        AppointmentId               INT           NOT NULL,
        Reference                   NVARCHAR(100) NOT NULL,   -- bank transaction reference, must be unique
        Amount                      DECIMAL(18,2) NOT NULL,   -- amount the patient says they paid
        CliQAliasUsed               NVARCHAR(100) NOT NULL CONSTRAINT DF_CliQPayments_CliQAliasUsed DEFAULT (N''),   -- alias the patient paid to
        ScreenshotPath              NVARCHAR(500) NULL,       -- server storage path of the upload
        ScreenshotFileName          NVARCHAR(255) NULL,
        Status                      VARCHAR(20)   NOT NULL CONSTRAINT DF_CliQPayments_Status DEFAULT ('Pending'),
        AutoCheckAmountOk           BIT           NOT NULL CONSTRAINT DF_CliQPayments_AutoCheckAmountOk DEFAULT (0),           -- Amount = Service.Price ?
        AutoCheckAliasOk            BIT           NOT NULL CONSTRAINT DF_CliQPayments_AutoCheckAliasOk DEFAULT (0),            -- CliQAliasUsed = Clinics.CliQAlias ?
        AutoCheckRecentOk           BIT           NOT NULL CONSTRAINT DF_CliQPayments_AutoCheckRecentOk DEFAULT (0),           -- payment date/time recent (same day) ?
        AutoCheckReferenceUniqueOk  BIT           NOT NULL CONSTRAINT DF_CliQPayments_AutoCheckReferenceUniqueOk DEFAULT (0),  -- Reference not used before ?
        AutoCheckNotes              NVARCHAR(1000) NULL,     -- human-readable summary of the checks
        SubmittedAtUtc              DATETIME2(0)  NOT NULL CONSTRAINT DF_CliQPayments_SubmittedAtUtc DEFAULT (SYSUTCDATETIME()),
        DecidedAtUtc                DATETIME2(0)  NULL,
        DecidedBy                   NVARCHAR(200) NULL,       -- doctor/clinic user who decided
        RejectReason                NVARCHAR(500) NULL,
        RebookedAppointmentId       INT           NULL,       -- no-show rebook: the new appointment reusing this payment's credit (at most once)
        CreatedAt                   DATETIME2(0)  NOT NULL CONSTRAINT DF_CliQPayments_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt                   DATETIME2(0)  NOT NULL CONSTRAINT DF_CliQPayments_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_CliQPayments PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_CliQPayments_Appointments FOREIGN KEY (AppointmentId)
            REFERENCES dbo.Appointments (Id),
        CONSTRAINT FK_CliQPayments_RebookedAppointment FOREIGN KEY (RebookedAppointmentId)
            REFERENCES dbo.Appointments (Id),
        CONSTRAINT UQ_CliQPayments_Appointment UNIQUE NONCLUSTERED (AppointmentId),
        CONSTRAINT UQ_CliQPayments_Reference UNIQUE NONCLUSTERED (Reference),
        -- NOTE: one-rebook-per-payment is a FILTERED unique index created in the
        -- no-show upgrade block at the end of this script, NOT a table constraint:
        -- RebookedAppointmentId is NULL until a rebook, and SQL Server allows only
        -- ONE NULL in an unfiltered unique index, so a plain UNIQUE constraint here
        -- would make the second CliQ payment ever submitted fail.
        CONSTRAINT CK_CliQPayments_Status CHECK (Status IN ('Pending','Confirmed','Rejected','Expired')),
        CONSTRAINT CK_CliQPayments_Amount CHECK (Amount > 0)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CliQPayments_Status')
    CREATE NONCLUSTERED INDEX IX_CliQPayments_Status ON dbo.CliQPayments (Status);
GO

/* ---------------------------------------------------------------------------
   FinanceVouchers + FinanceVoucherLines
   The auto-posting record created when a CliQ payment is CONFIRMED.
   Primary route (b) — Receipt Voucher, mirroring the main system's
   Financial Transaction (Transactions1.aspx):
     Line 1: Debit  CliQ account (Clinics.CliQAccountCode, e.g. '110102')
     Line 2: Credit Revenue FID 4 ('Revenue' / 'Sales')
   Reference/Remarks carry: patient name + service + date + CliQ reference.
   The voucher is the booking system's own record of the posting; the
   main-system programmer mirrors it into GOclinic's Financial
   Transaction / Chart of Accounts (see 03_finance_mapping.sql and
   HANDOVER.md). The CliQ account must first be created in Chart of
   Accounts (Chartofaccounts1.aspx) — without it there is nothing to
   debit. Automatic invoice-to-Revenue posting was NOT verified live.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'FinanceVouchers')
BEGIN
    CREATE TABLE dbo.FinanceVouchers (
        Id           INT IDENTITY(1,1) NOT NULL,
        AppointmentId INT          NOT NULL,
        VoucherNo    NVARCHAR(50) NOT NULL,   -- e.g. 'CV-2026-0001'; generated by the API
        VoucherDate  DATE         NOT NULL CONSTRAINT DF_FinanceVouchers_VoucherDate DEFAULT (CAST(SYSUTCDATETIME() AS DATE)),
        Reference    NVARCHAR(200) NOT NULL CONSTRAINT DF_FinanceVouchers_Reference DEFAULT (N''),      -- CliQ reference
        Remarks      NVARCHAR(500) NOT NULL CONSTRAINT DF_FinanceVouchers_Remarks DEFAULT (N''),      -- patient + service + date + CliQ ref
        TotalAmount  DECIMAL(18,2) NOT NULL,
        CreatedAt    DATETIME2(0) NOT NULL CONSTRAINT DF_FinanceVouchers_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt    DATETIME2(0) NOT NULL CONSTRAINT DF_FinanceVouchers_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_FinanceVouchers PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_FinanceVouchers_Appointments FOREIGN KEY (AppointmentId)
            REFERENCES dbo.Appointments (Id),
        CONSTRAINT UQ_FinanceVouchers_VoucherNo UNIQUE NONCLUSTERED (VoucherNo),
        CONSTRAINT UQ_FinanceVouchers_Appointment UNIQUE NONCLUSTERED (AppointmentId),
        CONSTRAINT CK_FinanceVouchers_TotalAmount CHECK (TotalAmount > 0)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'FinanceVoucherLines')
BEGIN
    CREATE TABLE dbo.FinanceVoucherLines (
        Id          INT IDENTITY(1,1) NOT NULL,
        VoucherId   INT           NOT NULL,
        [LineNo]      INT           NOT NULL,   -- 1 = Debit CliQ, 2 = Credit Revenue
        AccountFid  INT           NOT NULL,   -- main-system Chart of Accounts FID (Revenue = 4)
        AccountName NVARCHAR(200) NOT NULL CONSTRAINT DF_FinanceVoucherLines_AccountName DEFAULT (N''),
        Debit       DECIMAL(18,2) NOT NULL CONSTRAINT DF_FinanceVoucherLines_Debit DEFAULT (0),
        Credit      DECIMAL(18,2) NOT NULL CONSTRAINT DF_FinanceVoucherLines_Credit DEFAULT (0),
        Remarks     NVARCHAR(500) NULL,
        CreatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_FinanceVoucherLines_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_FinanceVoucherLines_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_FinanceVoucherLines PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_FinanceVoucherLines_Vouchers FOREIGN KEY (VoucherId)
            REFERENCES dbo.FinanceVouchers (Id) ON DELETE CASCADE,
        CONSTRAINT UQ_FinanceVoucherLines_Voucher_Line UNIQUE NONCLUSTERED (VoucherId, [LineNo]),
        CONSTRAINT CK_FinanceVoucherLines_Amounts CHECK (Debit >= 0 AND Credit >= 0 AND (Debit > 0 OR Credit > 0))
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FinanceVoucherLines_VoucherId')
    CREATE NONCLUSTERED INDEX IX_FinanceVoucherLines_VoucherId ON dbo.FinanceVoucherLines (VoucherId);
GO

/* ---------------------------------------------------------------------------
   Notifications — doctor/clinic notifications.
   On a confirmed booking the doctor gets an app notification:
   "Appointment booked by [patient name] and paid" (Channel = 'App').
   Channel is free text ('App', 'SMS', 'Email') so the SMS provider for
   patient confirmation can be added later — see HANDOVER.md open
   questions. IsRead lets the doctor's app show unread counts.
   --------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = N'Notifications')
BEGIN
    CREATE TABLE dbo.Notifications (
        Id            INT IDENTITY(1,1) NOT NULL,
        DoctorId      INT           NULL,
        AppointmentId INT           NULL,
        Channel       NVARCHAR(50)  NOT NULL CONSTRAINT DF_Notifications_Channel DEFAULT (N'App'),
        Message       NVARCHAR(1000) NOT NULL,
        IsRead        BIT           NOT NULL CONSTRAINT DF_Notifications_IsRead DEFAULT (0),
        CreatedAt     DATETIME2(0)  NOT NULL CONSTRAINT DF_Notifications_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt     DATETIME2(0)  NOT NULL CONSTRAINT DF_Notifications_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_Notifications PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_Notifications_Doctors FOREIGN KEY (DoctorId)
            REFERENCES dbo.Doctors (Id),
        CONSTRAINT FK_Notifications_Appointments FOREIGN KEY (AppointmentId)
            REFERENCES dbo.Appointments (Id)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Notifications_DoctorId')
    CREATE NONCLUSTERED INDEX IX_Notifications_DoctorId ON dbo.Notifications (DoctorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Notifications_AppointmentId')
    CREATE NONCLUSTERED INDEX IX_Notifications_AppointmentId ON dbo.Notifications (AppointmentId);
GO

/* ---------------------------------------------------------------------------
   NO-SHOW UPGRADE BLOCK (2026-12-11) — re-runnable on an existing demo DB
   created by an earlier version of this script (or by EF EnsureCreated).
   Adds the no-show columns / constraints that the CREATE TABLEs above
   already contain for a fresh install. Every step is guarded by a sys
   check, so the block is safe to run twice.
   NOTE: a database created by EF EnsureCreated has EF-generated constraint
   names, so the CK_Appointments_Status drop/recreate below only applies
   when the script-named constraint exists. On an EF-created DB, delete
   the database and run this script instead (the documented demo flow).
   --------------------------------------------------------------------------- */
-- Doctors.GracePeriodMinutes (15–360, default 30)
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Doctors') AND name = N'GracePeriodMinutes')
BEGIN
    ALTER TABLE dbo.Doctors ADD GracePeriodMinutes INT NOT NULL CONSTRAINT DF_Doctors_GracePeriodMinutes DEFAULT (30);
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Doctors_GracePeriodMinutes')
BEGIN
    ALTER TABLE dbo.Doctors ADD CONSTRAINT CK_Doctors_GracePeriodMinutes CHECK (GracePeriodMinutes BETWEEN 15 AND 360);
END
GO

-- Patients.NationalId
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Patients') AND name = N'NationalId')
BEGIN
    ALTER TABLE dbo.Patients ADD NationalId NVARCHAR(20) NOT NULL CONSTRAINT DF_Patients_NationalId DEFAULT (N'');
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Patients_NationalId')
    CREATE NONCLUSTERED INDEX IX_Patients_NationalId ON dbo.Patients (NationalId);
GO

-- Appointments.OriginalPaymentId + FK to CliQPayments
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Appointments') AND name = N'OriginalPaymentId')
BEGIN
    ALTER TABLE dbo.Appointments ADD OriginalPaymentId INT NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Appointments_OriginalPayment')
BEGIN
    ALTER TABLE dbo.Appointments ADD CONSTRAINT FK_Appointments_OriginalPayment FOREIGN KEY (OriginalPaymentId)
        REFERENCES dbo.CliQPayments (Id);
END
GO
-- Appointments status CHECK: add 'NoShow' (drop + recreate the script-named constraint)
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Appointments_Status')
BEGIN
    ALTER TABLE dbo.Appointments DROP CONSTRAINT CK_Appointments_Status;
    ALTER TABLE dbo.Appointments ADD CONSTRAINT CK_Appointments_Status CHECK (Status IN ('Held','PendingPayment','Confirmed','Rejected','Expired','Cancelled','NoShow'));
END
GO

-- CliQPayments.RebookedAppointmentId + FK to Appointments + one-rebook unique index
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'RebookedAppointmentId')
BEGIN
    ALTER TABLE dbo.CliQPayments ADD RebookedAppointmentId INT NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CliQPayments_RebookedAppointment')
BEGIN
    ALTER TABLE dbo.CliQPayments ADD CONSTRAINT FK_CliQPayments_RebookedAppointment FOREIGN KEY (RebookedAppointmentId)
        REFERENCES dbo.Appointments (Id);
END
GO
-- One rebook per payment: FILTERED unique index (WHERE ... IS NOT NULL).
-- Repair path: an earlier version of this script created this as an UNFILTERED
-- unique constraint/index, which allows only one NULL RebookedAppointmentId in
-- the whole table — i.e. only one CliQ payment could ever be submitted. If such
-- an unfiltered index/constraint exists, drop it first, then create the filtered one.
IF EXISTS (SELECT 1 FROM sys.indexes
           WHERE name = N'UQ_CliQPayments_RebookedAppointment'
             AND object_id = OBJECT_ID(N'dbo.CliQPayments')
             AND filter_definition IS NULL)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.key_constraints
               WHERE name = N'UQ_CliQPayments_RebookedAppointment' AND type = 'UQ')
        ALTER TABLE dbo.CliQPayments DROP CONSTRAINT UQ_CliQPayments_RebookedAppointment;
    ELSE
        DROP INDEX UQ_CliQPayments_RebookedAppointment ON dbo.CliQPayments;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_CliQPayments_RebookedAppointment')
    CREATE UNIQUE NONCLUSTERED INDEX UQ_CliQPayments_RebookedAppointment
        ON dbo.CliQPayments (RebookedAppointmentId)
        WHERE RebookedAppointmentId IS NOT NULL;
GO

-- DayOfWeek type repair (2026-12-13): earlier versions of this script created
-- DoctorSchedules.DayOfWeek / DoctorBreaks.DayOfWeek as TINYINT, but the EF model
-- declares them int — reading them threw InvalidCastException (Byte -> Int32) in
-- AvailabilityService on the first booking-page load. The CREATE TABLEs above now
-- use INT; this block repairs a database already created with TINYINT.
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.DoctorSchedules') AND name = N'DayOfWeek'
             AND system_type_id = TYPE_ID('tinyint'))
BEGIN
    IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_DoctorSchedules_Doctor_Day')
        ALTER TABLE dbo.DoctorSchedules DROP CONSTRAINT UQ_DoctorSchedules_Doctor_Day;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DoctorSchedules_DayOfWeek')
        ALTER TABLE dbo.DoctorSchedules DROP CONSTRAINT CK_DoctorSchedules_DayOfWeek;
    ALTER TABLE dbo.DoctorSchedules ALTER COLUMN DayOfWeek INT NOT NULL;
    ALTER TABLE dbo.DoctorSchedules ADD CONSTRAINT UQ_DoctorSchedules_Doctor_Day
        UNIQUE NONCLUSTERED (DoctorId, DayOfWeek);
    ALTER TABLE dbo.DoctorSchedules ADD CONSTRAINT CK_DoctorSchedules_DayOfWeek
        CHECK (DayOfWeek BETWEEN 0 AND 6);
END
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.DoctorBreaks') AND name = N'DayOfWeek'
             AND system_type_id = TYPE_ID('tinyint'))
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_DoctorBreaks_DayOfWeek')
        ALTER TABLE dbo.DoctorBreaks DROP CONSTRAINT CK_DoctorBreaks_DayOfWeek;
    ALTER TABLE dbo.DoctorBreaks ALTER COLUMN DayOfWeek INT NOT NULL;
    ALTER TABLE dbo.DoctorBreaks ADD CONSTRAINT CK_DoctorBreaks_DayOfWeek
        CHECK (DayOfWeek BETWEEN 0 AND 6);
END
GO

-- EF-model alignment repair (2026-12-13): the EF entities declare
-- Appointment.Remarks and several non-nullable strings/bools that earlier
-- versions of this script created as missing/nullable columns. Reading an
-- appointment threw SqlException 207 "Invalid column name 'Remarks'".
-- The CREATE TABLEs above are fixed; this block repairs an existing database.
IF NOT EXISTS (SELECT 1 FROM sys.columns
               WHERE object_id = OBJECT_ID(N'dbo.Appointments') AND name = N'Remarks')
    ALTER TABLE dbo.Appointments ADD Remarks NVARCHAR(500) NULL;
GO
UPDATE dbo.CliQPayments SET CliQAliasUsed = N'' WHERE CliQAliasUsed IS NULL;
UPDATE dbo.CliQPayments SET AutoCheckAmountOk = 0 WHERE AutoCheckAmountOk IS NULL;
UPDATE dbo.CliQPayments SET AutoCheckAliasOk = 0 WHERE AutoCheckAliasOk IS NULL;
UPDATE dbo.CliQPayments SET AutoCheckRecentOk = 0 WHERE AutoCheckRecentOk IS NULL;
UPDATE dbo.CliQPayments SET AutoCheckReferenceUniqueOk = 0 WHERE AutoCheckReferenceUniqueOk IS NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'CliQAliasUsed' AND is_nullable = 1)
    ALTER TABLE dbo.CliQPayments ALTER COLUMN CliQAliasUsed NVARCHAR(100) NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'AutoCheckAmountOk' AND is_nullable = 1)
    ALTER TABLE dbo.CliQPayments ALTER COLUMN AutoCheckAmountOk BIT NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'AutoCheckAliasOk' AND is_nullable = 1)
    ALTER TABLE dbo.CliQPayments ALTER COLUMN AutoCheckAliasOk BIT NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'AutoCheckRecentOk' AND is_nullable = 1)
    ALTER TABLE dbo.CliQPayments ALTER COLUMN AutoCheckRecentOk BIT NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.CliQPayments') AND name = N'AutoCheckReferenceUniqueOk' AND is_nullable = 1)
    ALTER TABLE dbo.CliQPayments ALTER COLUMN AutoCheckReferenceUniqueOk BIT NOT NULL;
GO
UPDATE dbo.FinanceVouchers SET Reference = N'' WHERE Reference IS NULL;
UPDATE dbo.FinanceVouchers SET Remarks = N'' WHERE Remarks IS NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.FinanceVouchers') AND name = N'Reference'
             AND (is_nullable = 1 OR max_length < 400))
    ALTER TABLE dbo.FinanceVouchers ALTER COLUMN Reference NVARCHAR(200) NOT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.FinanceVouchers') AND name = N'Remarks' AND is_nullable = 1)
    ALTER TABLE dbo.FinanceVouchers ALTER COLUMN Remarks NVARCHAR(500) NOT NULL;
GO
UPDATE dbo.FinanceVoucherLines SET AccountName = N'' WHERE AccountName IS NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID(N'dbo.FinanceVoucherLines') AND name = N'AccountName' AND is_nullable = 1)
    ALTER TABLE dbo.FinanceVoucherLines ALTER COLUMN AccountName NVARCHAR(200) NOT NULL;
GO

PRINT N'GOclinicBooking schema created (or already existed).';
GO
