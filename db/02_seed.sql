/* ============================================================================
   GOclinic Patient Booking — 02_seed.sql
   ----------------------------------------------------------------------------
   Seed data for database GOclinicBooking (run AFTER 01_schema.sql).

   IMPORTANT — DEMO DATA ONLY:
   The real demo clinic is largely empty (live check 2026-12-08: dashboard
   Patients 2, Users 2, everything else 0, no invoices today). Nothing in
   this file is real clinic data. Every value below is a clearly-marked
   demo/placeholder that MUST be replaced per clinic before go-live:
     - Clinic name/slug, CliQ alias "MOTASEM.CLIQ" and CliQ account code
       '110102' are placeholders. The real CliQ alias comes from the
       clinic, and the real CliQ account code must match the CliQ account
       actually created in Chart of Accounts (Chartofaccounts1.aspx) on
       the main GOclinic system.
     - The demo patient and demo appointment are optional examples only —
       delete them (or the whole seed) on a real clinic database; do not
       invent real patients.
     - Service prices are examples in JOD (25 / 50).

   Schedule seeded: Sunday–Thursday 09:00–17:00 working, Friday + Saturday
   off (matches the main system's Settings > General today: Sunday start,
   09:00 AM–05:00 PM, Weekends Friday — Saturday added as off because the
   demo clinic does not work it; change per clinic).
   DayOfWeek: 0 = Sunday … 6 = Saturday.
   MaxPerDay 16, MaxAppointmentsPerMonth 300 (doctor-level cap).
   ============================================================================ */

USE GOclinicBooking;
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* --- Clinic: "Motasem Clinic" (DEMO) -------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM dbo.Clinics WHERE Slug = N'motasem-clinic')
BEGIN
    INSERT INTO dbo.Clinics
        (Name, Slug, CliQAlias, CliQAccountCode, CliQAccountId, RevenueAccountFid, Currency)
    VALUES
        (N'Motasem Clinic',      -- DEMO name — replace per clinic
         N'motasem-clinic',
         N'MOTASEM.CLIQ',        -- DEMO placeholder CliQ alias — replace with the clinic's real alias
         N'110102',              -- DEMO CliQ account code — MUST match the real CliQ account
                                 -- created in Chart of Accounts (Chartofaccounts1.aspx)
         NULL,                   -- CliQAccountId: fill in once the Chart of Accounts row id is known
         4,                      -- Revenue FID 4 ('Revenue' / 'Sales') in the main Chart of Accounts
         N'JOD');
END
GO

DECLARE @ClinicId INT = (SELECT Id FROM dbo.Clinics WHERE Slug = N'motasem-clinic');

/* --- Doctor: "Dr. Motasem" (DEMO) ------------------------------------------ */
IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE ClinicId = @ClinicId AND FullName = N'Dr. Motasem')
BEGIN
    INSERT INTO dbo.Doctors
        (ClinicId, FullName, Specialty, Email, Phone, IsActive, MaxAppointmentsPerMonth, GracePeriodMinutes)
    VALUES
        (@ClinicId, N'Dr. Motasem', N'General', NULL, NULL, 1, 300, 30);  -- DEMO doctor; MaxPerMonth 300; grace period 30 min (doctor-set, 15–360)
END
GO
-- Keep the demo doctor's grace period at the default on re-runs.
DECLARE @ClinicId0 INT = (SELECT Id FROM dbo.Clinics WHERE Slug = N'motasem-clinic');
UPDATE dbo.Doctors SET GracePeriodMinutes = 30
WHERE ClinicId = @ClinicId0 AND FullName = N'Dr. Motasem' AND GracePeriodMinutes NOT BETWEEN 15 AND 360;
GO

DECLARE @ClinicId INT = (SELECT Id FROM dbo.Clinics WHERE Slug = N'motasem-clinic');
DECLARE @DoctorId INT = (SELECT TOP (1) Id FROM dbo.Doctors WHERE ClinicId = @ClinicId AND FullName = N'Dr. Motasem');

/* --- Weekly schedule: Sun–Thu 09:00–17:00, MaxPerDay 16; Fri + Sat off --- */
-- 0 = Sunday … 6 = Saturday
INSERT INTO dbo.DoctorSchedules (DoctorId, DayOfWeek, IsWorkingDay, StartTime, EndTime, MaxPerDay)
SELECT @DoctorId, v.DayOfWeek, v.IsWorkingDay, v.StartTime, v.EndTime, v.MaxPerDay
FROM (VALUES
    (0, 1, CAST('09:00' AS TIME(0)), CAST('17:00' AS TIME(0)), 16),  -- Sunday
    (1, 1, CAST('09:00' AS TIME(0)), CAST('17:00' AS TIME(0)), 16),  -- Monday
    (2, 1, CAST('09:00' AS TIME(0)), CAST('17:00' AS TIME(0)), 16),  -- Tuesday
    (3, 1, CAST('09:00' AS TIME(0)), CAST('17:00' AS TIME(0)), 16),  -- Wednesday
    (4, 1, CAST('09:00' AS TIME(0)), CAST('17:00' AS TIME(0)), 16),  -- Thursday
    (5, 0, NULL, NULL, NULL),                                        -- Friday (weekend)
    (6, 0, NULL, NULL, NULL)                                         -- Saturday (off)
) AS v (DayOfWeek, IsWorkingDay, StartTime, EndTime, MaxPerDay)
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.DoctorSchedules s
    WHERE s.DoctorId = @DoctorId AND s.DayOfWeek = v.DayOfWeek
);
GO

/* --- Services (DEMO prices in JOD) ------------------------------------------
   "Consulting Fees" mirrors the one real service in the main system today:
   Inventory Items.aspx, ID 1000, Price 25, Fixed — so ExternalItemId 1000.
   Duration 30 min is new (the main system has no duration field).
   "Dental Check-up & Cleaning" is an example of a longer service:
   50 JOD, 120 min (2 hours). Duration may be up to 300 min (5 hours). */
DECLARE @ClinicId2 INT = (SELECT Id FROM dbo.Clinics WHERE Slug = N'motasem-clinic');
DECLARE @DoctorId2 INT = (SELECT TOP (1) Id FROM dbo.Doctors WHERE ClinicId = @ClinicId2 AND FullName = N'Dr. Motasem');

IF NOT EXISTS (SELECT 1 FROM dbo.Services WHERE ClinicId = @ClinicId2 AND Name = N'Consulting Fees')
BEGIN
    INSERT INTO dbo.Services
        (DoctorId, ClinicId, Name, ServiceType, Price, DurationMinutes, IsActive, ExternalItemId)
    VALUES
        (@DoctorId2, @ClinicId2, N'Consulting Fees', N'Consultation', 25.00, 30, 1, 1000);
END

IF NOT EXISTS (SELECT 1 FROM dbo.Services WHERE ClinicId = @ClinicId2 AND Name = N'Dental Check-up & Cleaning')
BEGIN
    INSERT INTO dbo.Services
        (DoctorId, ClinicId, Name, ServiceType, Price, DurationMinutes, IsActive, ExternalItemId)
    VALUES
        (@DoctorId2, @ClinicId2, N'Dental Check-up & Cleaning', N'Check-up', 50.00, 120, 1, NULL);
END
GO

/* --- Demo patient + demo confirmed appointment (OPTIONAL, DEMO ONLY) --------
   Clearly-marked example rows so the booking/confirm/finance flow can be
   exercised end-to-end. There is NO real patient behind these rows — the
   real demo clinic has only 2 patients and 0 appointments. Delete this
   block on any real clinic database.
   The appointment is set on the next Sunday after the seed runs, 10:00 UTC
   (13:00 Asia/Amman, UTC+3), 30 minutes (Consulting Fees).                        */
DECLARE @ClinicId3 INT = (SELECT Id FROM dbo.Clinics WHERE Slug = N'motasem-clinic');
DECLARE @DoctorId3 INT = (SELECT TOP (1) Id FROM dbo.Doctors WHERE ClinicId = @ClinicId3 AND FullName = N'Dr. Motasem');
DECLARE @ServiceId3 INT = (SELECT TOP (1) Id FROM dbo.Services WHERE ClinicId = @ClinicId3 AND Name = N'Consulting Fees');

IF NOT EXISTS (SELECT 1 FROM dbo.Patients WHERE Phone = N'+962700000000' AND Email = N'demo.patient@example.com')
BEGIN
    INSERT INTO dbo.Patients (FullName, Phone, Email, NationalId)
    VALUES (N'Demo Patient', N'+962700000000', N'demo.patient@example.com', N'1000000000');  -- DEMO ONLY
END
-- Backfill the demo national ID on re-runs (demo value only).
UPDATE dbo.Patients SET NationalId = N'1000000000'
WHERE Phone = N'+962700000000' AND Email = N'demo.patient@example.com' AND (NationalId IS NULL OR NationalId = N'');

DECLARE @PatientId3 INT = (SELECT Id FROM dbo.Patients WHERE Phone = N'+962700000000' AND Email = N'demo.patient@example.com');

/* Next Sunday 10:00 UTC. DATEFIRST 7 (US English default) makes
   DATEPART(WEEKDAY) return 1 for Sunday, so days-until-Sunday is
   (8 - WEEKDAY) % 7; 0 means today is Sunday, so use 7 (next week). */
SET DATEFIRST 7;
DECLARE @DaysToSunday INT =
    (8 - DATEPART(WEEKDAY, CAST(SYSUTCDATETIME() AS DATE))) % 7;
IF @DaysToSunday = 0 SET @DaysToSunday = 7;
DECLARE @DemoStart DATETIME2(0) =
    DATEADD(HOUR, 10,
        CAST(DATEADD(DAY, @DaysToSunday, CAST(SYSUTCDATETIME() AS DATE)) AS DATETIME2(0)));

IF NOT EXISTS (
    SELECT 1 FROM dbo.Appointments
    WHERE DoctorId = @DoctorId3 AND StartUtc = @DemoStart AND Status = N'Confirmed'
)
BEGIN
    INSERT INTO dbo.Appointments
        (DoctorId, ServiceId, PatientId, ClinicId, StartUtc, EndUtc, Status, HoldExpiresAtUtc)
    VALUES
        (@DoctorId3, @ServiceId3, @PatientId3, @ClinicId3,
         @DemoStart,
         DATEADD(MINUTE, 30, @DemoStart),   -- Consulting Fees = 30 min
         'Confirmed',
         NULL);  -- no hold once confirmed
END
GO

PRINT N'GOclinicBooking seed data inserted (demo only — replace per clinic).';
GO
