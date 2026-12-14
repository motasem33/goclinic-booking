using System.ComponentModel.DataAnnotations;

namespace GoClinicBooking.Api.Models;

/// <summary>A clinic that buys GOclinic. Each clinic gets its own booking page/link.</summary>
public class Clinic
{
    public int Id { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(100)] public string Slug { get; set; } = "";          // e.g. "motasem-clinic" -> /book?clinic=motasem-clinic
    [MaxLength(100)] public string? CliQAlias { get; set; }          // set by the clinic in Settings > Financial (NEW field, mirrors GOclinic Settings.aspx)
    [MaxLength(50)] public string? CliQAccountCode { get; set; }     // chart-of-accounts code of the CliQ/bank account, e.g. "110102". Must be created in Chart of Accounts first.
    public int RevenueAccountFid { get; set; } = 4;                  // GOclinic Revenue account FID 4 (children: Sales, Sales Return, Other Revenue)
    [MaxLength(10)] public string Currency { get; set; } = "JOD";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public ICollection<Doctor> Doctors { get; set; } = new List<Doctor>();
    public ICollection<Service> Services { get; set; } = new List<Service>();
}

public class Doctor
{
    public int Id { get; set; }
    public int ClinicId { get; set; }
    public Clinic? Clinic { get; set; }
    [MaxLength(200)] public string FullName { get; set; } = "";
    [MaxLength(100)] public string? Specialty { get; set; }
    [MaxLength(200)] public string? Email { get; set; }
    [MaxLength(50)] public string? Phone { get; set; }
    public bool IsActive { get; set; } = true;
    public int? MaxAppointmentsPerMonth { get; set; }                // NEW per-doctor limit (GOclinic has no such field today)
    /// <summary>No-show grace period in minutes (15–360, default 30), set by the doctor.
    /// A Confirmed appointment becomes No-Show once now &gt; StartUtc + GracePeriodMinutes.</summary>
    [Range(15, 360)] public int GracePeriodMinutes { get; set; } = 30;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public ICollection<DoctorSchedule> Schedules { get; set; } = new List<DoctorSchedule>();
    public ICollection<Service> Services { get; set; } = new List<Service>();
}

/// <summary>One row per weekday. NEW: GOclinic's DoctorSchedule.aspx is only a week table with unnamed A/B/C dropdowns — no times.</summary>
public class DoctorSchedule
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public int DayOfWeek { get; set; }                               // 0 = Sunday … 6 = Saturday (GOclinic week starts Sunday)
    public bool IsWorkingDay { get; set; }
    public TimeOnly? StartTime { get; set; }                          // e.g. 09:00
    public TimeOnly? EndTime { get; set; }                            // e.g. 17:00
    public int? MaxPerDay { get; set; }                              // NEW per-doctor daily cap
}

public class DoctorHoliday
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public DateOnly HolidayDate { get; set; }
    [MaxLength(200)] public string? Reason { get; set; }
}

public class DoctorBreak
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public int DayOfWeek { get; set; }
    public TimeOnly StartTime { get; set; }
    public TimeOnly EndTime { get; set; }
}

/// <summary>
/// Service offered by a doctor/clinic. NEW fields vs GOclinic Inventory &gt; Services
/// (Items.aspx): DurationMinutes (1–300) and the clinic-level CliQAlias do NOT exist there today.
/// </summary>
public class Service
{
    public int Id { get; set; }
    public int ClinicId { get; set; }
    public Clinic? Clinic { get; set; }
    public int? DoctorId { get; set; }                               // null = offered by the whole clinic
    public Doctor? Doctor { get; set; }
    [MaxLength(200)] public string Name { get; set; } = "";
    [MaxLength(100)] public string? ServiceType { get; set; }
    [Range(0, 100000)] public decimal Price { get; set; }
    [Range(1, 300)] public int DurationMinutes { get; set; } = 30;   // 1–300 min (up to 5 hours). Duration determines appointment length.
    public bool IsActive { get; set; } = true;
    public int? ExternalItemId { get; set; }                         // GOclinic Inventory item id, e.g. 1000 = "Consulting Fees"
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Patient
{
    public int Id { get; set; }
    [MaxLength(200)] public string FullName { get; set; } = "";
    [MaxLength(50)] public string Phone { get; set; } = "";          // mandatory — SMS confirmation
    [MaxLength(200)] public string Email { get; set; } = "";         // mandatory
    /// <summary>Jordanian national ID (personal ID), mandatory at booking.
    /// Re-entered and verified at payment; the identity key for a no-show rebook.</summary>
    [MaxLength(20)] public string NationalId { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Appointment statuses: Held (created, awaiting payment page) → PendingPayment (CliQ proof submitted) → Confirmed / Rejected / Expired. Cancelled by clinic. NoShow: confirmed + paid, but the patient did not attend past start + the doctor's grace period — no refund, the payment credit can be rebooked once (see CliQPayment.RebookedAppointmentId).</summary>
public static class AppointmentStatuses
{
    public const string Held = "Held";
    public const string PendingPayment = "PendingPayment";
    public const string Confirmed = "Confirmed";
    public const string Rejected = "Rejected";
    public const string Expired = "Expired";
    public const string Cancelled = "Cancelled";
    public const string NoShow = "NoShow";
    public static readonly string[] Blocking = { Held, PendingPayment, Confirmed }; // statuses that occupy the slot
}

public class Appointment
{
    public int Id { get; set; }
    public int ClinicId { get; set; }
    public Clinic? Clinic { get; set; }
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public int ServiceId { get; set; }
    public Service? Service { get; set; }
    public int PatientId { get; set; }
    public Patient? Patient { get; set; }
    public DateTime StartUtc { get; set; }
    public DateTime EndUtc { get; set; }                             // StartUtc + service DurationMinutes
    [MaxLength(30)] public string Status { get; set; } = AppointmentStatuses.Held;
    public DateTime? HoldExpiresAtUtc { get; set; }                   // Start of hold + 30 min; slot released when it passes without confirmation
    /// <summary>When this appointment is a no-show rebook, the confirmed CliQPayment whose credit was reused. Null for normal bookings.</summary>
    public int? OriginalPaymentId { get; set; }
    public CliQPayment? OriginalPayment { get; set; }
    [MaxLength(500)] public string? Remarks { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public CliQPayment? Payment { get; set; }
}

public static class PaymentStatuses
{
    public const string Pending = "Pending";
    public const string Confirmed = "Confirmed";
    public const string Rejected = "Rejected";
    public const string Expired = "Expired";
}

/// <summary>Manual CliQ payment proof submitted by the patient, with the automatic checks recorded.</summary>
public class CliQPayment
{
    public int Id { get; set; }
    public int AppointmentId { get; set; }
    public Appointment? Appointment { get; set; }
    [MaxLength(100)] public string Reference { get; set; } = "";     // transaction reference from the patient's bank app — must be unique
    public decimal Amount { get; set; }
    [MaxLength(100)] public string CliQAliasUsed { get; set; } = ""; // alias the patient paid to; must equal the clinic's configured CliQAlias
    [MaxLength(500)] public string? ScreenshotPath { get; set; }     // relative path under wwwroot/uploads
    [MaxLength(200)] public string? ScreenshotFileName { get; set; }
    [MaxLength(30)] public string Status { get; set; } = PaymentStatuses.Pending;
    // Automatic checks (all must pass; the doctor's manual confirmation is still required — see README honest limit)
    public bool AutoCheckAmountOk { get; set; }
    public bool AutoCheckAliasOk { get; set; }
    public bool AutoCheckRecentOk { get; set; }
    public bool AutoCheckReferenceUniqueOk { get; set; }
    [MaxLength(1000)] public string? AutoCheckNotes { get; set; }
    public DateTime SubmittedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? DecidedAtUtc { get; set; }
    [MaxLength(200)] public string? DecidedBy { get; set; }
    [MaxLength(500)] public string? RejectReason { get; set; }
    /// <summary>Set when this confirmed payment's credit is used for a no-show rebook:
    /// the new appointment's Id. A payment may be rebooked at most once.</summary>
    public int? RebookedAppointmentId { get; set; }
    public Appointment? RebookedAppointment { get; set; }
}

/// <summary>
/// Receipt Voucher posted automatically when a CliQ payment is confirmed.
/// PRIMARY route (b): Debit CliQ account, Credit Revenue FID 4.
/// Mirrors GOclinic Financial Transaction &gt; Transactions1.aspx (Receipt Voucher) and
/// Reports &gt; Revenue (report.aspx?type=AccountStatement&amp;FID=4).
/// NOTE: automatic invoice-to-Revenue posting was NOT verified live — this voucher is the posting.
/// The Invoice Paid route (a) remains a main-system step (Paid is read-only in the New Invoice form
/// and Invoice Type has no CliQ option); the voucher Reference/Remarks carry the data for it.
/// </summary>
public class FinanceVoucher
{
    public int Id { get; set; }
    public int? AppointmentId { get; set; }
    public Appointment? Appointment { get; set; }
    [MaxLength(50)] public string VoucherNo { get; set; } = "";      // e.g. RV-20261208-0001
    public DateTime VoucherDate { get; set; } = DateTime.UtcNow;
    [MaxLength(200)] public string Reference { get; set; } = "";     // CliQ transaction reference
    [MaxLength(500)] public string Remarks { get; set; } = "";       // patient name + service + date + CliQ reference
    public decimal TotalAmount { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public ICollection<FinanceVoucherLine> Lines { get; set; } = new List<FinanceVoucherLine>();
}

public class FinanceVoucherLine
{
    public int Id { get; set; }
    public int VoucherId { get; set; }
    public FinanceVoucher? Voucher { get; set; }
    public int LineNo { get; set; }
    public int AccountFid { get; set; }                              // e.g. CliQ account code, or 4 = Revenue
    [MaxLength(200)] public string AccountName { get; set; } = "";
    public decimal Debit { get; set; }
    public decimal Credit { get; set; }
    [MaxLength(500)] public string? Remarks { get; set; }
}

/// <summary>Doctor app notification (in-app record; the doctor app / push channel is the main system's job — see HANDOVER.md).</summary>
public class Notification
{
    public int Id { get; set; }
    public int? DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public int? AppointmentId { get; set; }
    public Appointment? Appointment { get; set; }
    [MaxLength(50)] public string Channel { get; set; } = "App";
    [MaxLength(500)] public string Message { get; set; } = "";
    public bool IsRead { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
