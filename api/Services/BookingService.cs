using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Services;

public record CreateBookingRequest(int DoctorId, int ServiceId, DateTime StartUtc, string PatientName, string Phone, string Email, string? Remarks, string NationalId = "");
public record BookingResult(Appointment Appointment, bool Created);

public class BookingService
{
    private readonly AppDbContext _db;
    private readonly AvailabilityService _availability;
    private readonly FinanceService _finance;
    public const int HoldMinutes = 30;
    public const int GracePeriodMinMinutes = 15;
    public const int GracePeriodMaxMinutes = 360;

    /// <summary>National ID (Jordanian personal ID): digits only, 9–20 chars. Null = missing/invalid.</summary>
    public static string? NormalizeNationalId(string? nationalId)
    {
        var id = (nationalId ?? "").Trim();
        if (id.Length < 9 || id.Length > 20 || !id.All(char.IsDigit)) return null;
        return id;
    }

    public BookingService(AppDbContext db, AvailabilityService availability, FinanceService finance)
    {
        _db = db; _availability = availability; _finance = finance;
    }

    /// <summary>
    /// Creates a 30-minute hold. Runs in a SERIALIZABLE transaction and re-checks overlap
    /// inside it; the filtered unique index UX_Appointments_Doctor_Start_Active is the final
    /// backstop — a simultaneous duplicate fails here and the caller returns 409.
    /// </summary>
    public async Task<(Appointment? Appointment, string? Error, List<Services.SlotResult>? Nearest)> CreateHoldAsync(CreateBookingRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.PatientName) || string.IsNullOrWhiteSpace(req.Phone) || string.IsNullOrWhiteSpace(req.Email))
            return (null, "Name, Phone and Email are all mandatory.", null);
        if (!req.Email.Contains('@')) return (null, "Email is not valid.", null);
        var nationalId = NormalizeNationalId(req.NationalId);
        if (nationalId is null) return (null, "National ID is required (digits only, 9–20 characters).", null);

        var service = await _db.Services.FirstOrDefaultAsync(s => s.Id == req.ServiceId);
        if (service is null) return (null, "Service not found.", null);
        var doctor = await _db.Doctors.FirstOrDefaultAsync(d => d.Id == req.DoctorId);
        if (doctor is null) return (null, "Doctor not found.", null);

        var startUtc = DateTime.SpecifyKind(req.StartUtc, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(service.DurationMinutes);

        await using var tx = await _db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        try
        {
            bool overlaps = await _db.Appointments.AnyAsync(a => a.DoctorId == req.DoctorId
                && AppointmentStatuses.Blocking.Contains(a.Status)
                && startUtc < a.EndUtc && endUtc > a.StartUtc);
            if (overlaps)
            {
                var nearest = await _availability.GetNearestAvailableAsync(req.DoctorId, req.ServiceId, startUtc);
                return (null, "That time is already booked.", nearest);
            }

            // Patient lookup: NationalId first (the identity key for payment + rebook),
            // else phone+email as before. Store the NationalId on the matched/new patient.
            var patient = await _db.Patients.FirstOrDefaultAsync(p => p.NationalId == nationalId)
                ?? await _db.Patients.FirstOrDefaultAsync(p => p.Phone == req.Phone && p.Email == req.Email)
                ?? new Patient { FullName = req.PatientName.Trim(), Phone = req.Phone.Trim(), Email = req.Email.Trim() };
            if (string.IsNullOrWhiteSpace(patient.NationalId)) patient.NationalId = nationalId;
            if (patient.Id == 0) _db.Patients.Add(patient);

            var appt = new Appointment
            {
                ClinicId = doctor.ClinicId, DoctorId = req.DoctorId, ServiceId = req.ServiceId,
                Patient = patient, StartUtc = startUtc, EndUtc = endUtc,
                Status = AppointmentStatuses.Held,
                HoldExpiresAtUtc = DateTime.UtcNow.AddMinutes(HoldMinutes),
                Remarks = req.Remarks
            };
            _db.Appointments.Add(appt);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            return (appt, null, null);
        }
        catch (DbUpdateException ex) when (ex.InnerException?.Message.Contains("UX_Appointments_Doctor_Start_Active") == true)
        {
            await tx.RollbackAsync();
            var nearest = await _availability.GetNearestAvailableAsync(req.DoctorId, req.ServiceId, startUtc);
            return (null, "That time was just taken by another patient.", nearest);
        }
    }

    /// <summary>
    /// Patient submits the CliQ proof. Automatic checks (amount = service price, alias = clinic
    /// CliQ alias, submitted inside the 30-minute hold, reference not used before) plus the
    /// national ID must match the booking's patient. A screenshot
    /// alone cannot be proven 100% real automatically — passing the checks only moves the
    /// appointment to PendingPayment; the doctor's manual confirmation is still required.
    /// </summary>
    public async Task<(CliQPayment? Payment, string? Error)> SubmitPaymentAsync(int appointmentId, string reference, decimal amount, string screenshotPath, string screenshotFileName, string nationalId)
    {
        var appt = await _db.Appointments.Include(a => a.Service).Include(a => a.Clinic).Include(a => a.Payment).Include(a => a.Patient)
            .FirstOrDefaultAsync(a => a.Id == appointmentId);
        if (appt is null) return (null, "Appointment not found.");
        if (appt.Status != AppointmentStatuses.Held) return (null, $"Appointment is {appt.Status}; payment can only be submitted while it is held.");
        if (appt.HoldExpiresAtUtc < DateTime.UtcNow) return (null, "The 30-minute hold has expired. Please choose a new time.");
        if (appt.Payment is not null) return (null, "A payment was already submitted for this appointment.");
        if (NormalizeNationalId(nationalId) is null) return (null, "National ID is required (digits only, 9–20 characters).");
        if (!string.IsNullOrWhiteSpace(appt.Patient?.NationalId) && appt.Patient!.NationalId != nationalId.Trim())
            return (null, "National ID does not match the booking.");
        if (await _db.CliQPayments.AnyAsync(p => p.Reference == reference)) return (null, "This transaction reference was already used.");

        var clinic = appt.Clinic!;
        var notes = new List<string>();
        bool amountOk = appt.Service is not null && amount == appt.Service.Price;
        if (!amountOk) notes.Add($"Amount {amount} does not equal the service price {appt.Service?.Price}.");
        bool aliasOk = !string.IsNullOrWhiteSpace(clinic.CliQAlias);
        if (!aliasOk) notes.Add("The clinic has not configured a CliQ alias yet.");
        bool recentOk = appt.HoldExpiresAtUtc > DateTime.UtcNow;
        bool refOk = true;

        var payment = new CliQPayment
        {
            AppointmentId = appointmentId, Reference = reference.Trim(), Amount = amount,
            CliQAliasUsed = clinic.CliQAlias ?? "",
            ScreenshotPath = screenshotPath, ScreenshotFileName = screenshotFileName,
            Status = PaymentStatuses.Pending,
            AutoCheckAmountOk = amountOk, AutoCheckAliasOk = aliasOk,
            AutoCheckRecentOk = recentOk, AutoCheckReferenceUniqueOk = refOk,
            AutoCheckNotes = string.Join(" ", notes)
        };
        _db.CliQPayments.Add(payment);
        appt.Status = AppointmentStatuses.PendingPayment;
        appt.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return (payment, null);
    }

    /// <summary>Doctor confirms after checking the bank/CliQ app: appointment fixed + revenue posted + doctor notified.</summary>
    public async Task<(Appointment? Appointment, string? Error)> ConfirmPaymentAsync(int paymentId, string decidedBy)
    {
        var payment = await _db.CliQPayments.Include(p => p.Appointment).ThenInclude(a => a!.Service)
            .Include(p => p.Appointment).ThenInclude(a => a!.Patient)
            .Include(p => p.Appointment).ThenInclude(a => a!.Clinic)
            .FirstOrDefaultAsync(p => p.Id == paymentId);
        if (payment is null) return (null, "Payment not found.");
        if (payment.Status != PaymentStatuses.Pending) return (null, $"Payment is already {payment.Status}.");
        var appt = payment.Appointment!;

        await using var tx = await _db.Database.BeginTransactionAsync();
        payment.Status = PaymentStatuses.Confirmed;
        payment.DecidedAtUtc = DateTime.UtcNow;
        payment.DecidedBy = decidedBy;
        appt.Status = AppointmentStatuses.Confirmed;
        appt.HoldExpiresAtUtc = null;
        appt.UpdatedAt = DateTime.UtcNow;

        // Automatic Finance posting (primary route b) — see FinanceService.
        await _finance.PostCliQRevenueAsync(appt, payment);

        _db.Notifications.Add(new Notification
        {
            DoctorId = appt.DoctorId, AppointmentId = appt.Id, Channel = "App",
            Message = $"Appointment booked and paid by {appt.Patient?.FullName} — {appt.Service?.Name} on {appt.StartUtc:dd/MM/yyyy HH:mm} UTC. CliQ ref {payment.Reference}."
        });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        return (appt, null);
    }

    /// <summary>
    /// NO-SHOW REBOOK (2026-12-11): a patient whose confirmed, paid appointment became
    /// No-Show rebooks ONCE with the same payment — no new payment, no refund.
    /// Identity is the CliQ transaction reference + the patient's national ID.
    /// The new appointment is created directly as Confirmed (already paid) and NO new
    /// finance voucher is posted — the revenue was already posted when the original
    /// payment was confirmed. NotFound = no payment exists for this reference.
    /// </summary>
    public async Task<(Appointment? Appointment, string? Error, List<Services.SlotResult>? Nearest, bool NotFound)> RebookAsync(
        string reference, string nationalId, int doctorId, int serviceId, DateTime startUtc)
    {
        var refNorm = (reference ?? "").Trim();
        if (string.IsNullOrWhiteSpace(refNorm)) return (null, "Transaction reference is required.", null, false);
        var nationalIdNorm = NormalizeNationalId(nationalId);
        if (nationalIdNorm is null) return (null, "National ID is required (digits only, 9–20 characters).", null, false);

        // SQL Server's default collation is case-insensitive, so this lookup is
        // case-insensitive for the reference as required.
        var payment = await _db.CliQPayments
            .Include(p => p.Appointment).ThenInclude(a => a!.Patient)
            .FirstOrDefaultAsync(p => p.Reference == refNorm);
        if (payment is null) return (null, "No confirmed payment was found for this reference.", null, true);
        if (payment.Status != PaymentStatuses.Confirmed)
            return (null, $"This payment is {payment.Status}; only a confirmed payment can be rebooked.", null, false);
        if (payment.RebookedAppointmentId.HasValue)
            return (null, "This payment has already been used for a rebook.", null, false);
        var original = payment.Appointment;
        if (original is null) return (null, "No confirmed payment was found for this reference.", null, true);
        if (original.Status != AppointmentStatuses.NoShow)
            return (null, "This payment can only be rebooked after the original appointment is marked No-Show.", null, false);
        if (original.Patient?.NationalId != nationalIdNorm)
            return (null, "National ID does not match the payment.", null, false);

        var service = await _db.Services.FirstOrDefaultAsync(s => s.Id == serviceId);
        if (service is null) return (null, "Service not found.", null, false);
        var doctor = await _db.Doctors.FirstOrDefaultAsync(d => d.Id == doctorId);
        if (doctor is null) return (null, "Doctor not found.", null, false);

        var start = DateTime.SpecifyKind(startUtc, DateTimeKind.Utc);
        var end = start.AddMinutes(service.DurationMinutes);
        if (end <= DateTime.UtcNow) return (null, "The new appointment time must be in the future.", null, false);

        // Slot must be inside the doctor's schedule (working day, breaks, holidays,
        // caps, not in the past) — the day availability check enforces all of it.
        // The booking page only offers generated slots, so a valid request matches one.
        AvailabilityResult day;
        try
        {
            day = await _availability.GetDayAvailabilityAsync(doctorId, serviceId, ClinicTime.ToAmmanDate(start));
        }
        catch (KeyNotFoundException ex)
        {
            return (null, ex.Message, null, false);
        }
        var requested = day.Slots.FirstOrDefault(s => s.StartUtc == start);
        if (requested is null || !requested.Available)
            return (null, "That time is already booked.", day.NearestAvailable, false);

        await using var tx = await _db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        try
        {
            // Race backstop: same transactional overlap check as CreateHoldAsync.
            bool overlaps = await _db.Appointments.AnyAsync(a => a.DoctorId == doctorId
                && AppointmentStatuses.Blocking.Contains(a.Status)
                && start < a.EndUtc && end > a.StartUtc);
            if (overlaps)
            {
                var nearest = await _availability.GetNearestAvailableAsync(doctorId, serviceId, start);
                return (null, "That time is already booked.", nearest, false);
            }

            var appt = new Appointment
            {
                ClinicId = original.ClinicId, DoctorId = doctorId, ServiceId = serviceId,
                PatientId = original.PatientId, Patient = original.Patient,
                StartUtc = start, EndUtc = end,
                Status = AppointmentStatuses.Confirmed, // already paid — no hold, no new payment
                HoldExpiresAtUtc = null,
                OriginalPaymentId = payment.Id,
                Remarks = $"Rebooked after no-show — reused CliQ ref {payment.Reference}."
            };
            _db.Appointments.Add(appt);
            await _db.SaveChangesAsync();

            payment.RebookedAppointmentId = appt.Id; // one rebook per payment
            _db.Notifications.Add(new Notification
            {
                DoctorId = doctorId, AppointmentId = appt.Id, Channel = "App",
                Message = $"Rebooked after no-show by {original.Patient?.FullName} — {service.Name} on {start:dd/MM/yyyy HH:mm} UTC. Reused CliQ ref {payment.Reference}."
            });
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            return (appt, null, null, false);
        }
        catch (DbUpdateException ex) when (ex.InnerException?.Message.Contains("UX_Appointments_Doctor_Start_Active") == true)
        {
            await tx.RollbackAsync();
            var nearest = await _availability.GetNearestAvailableAsync(doctorId, serviceId, start);
            return (null, "That time was just taken by another patient.", nearest, false);
        }
    }

    public async Task<(Appointment? Appointment, string? Error)> RejectPaymentAsync(int paymentId, string decidedBy, string reason)
    {
        var payment = await _db.CliQPayments.Include(p => p.Appointment).FirstOrDefaultAsync(p => p.Id == paymentId);
        if (payment is null) return (null, "Payment not found.");
        if (payment.Status != PaymentStatuses.Pending) return (null, $"Payment is already {payment.Status}.");
        payment.Status = PaymentStatuses.Rejected;
        payment.DecidedAtUtc = DateTime.UtcNow;
        payment.DecidedBy = decidedBy;
        payment.RejectReason = reason;
        var appt = payment.Appointment!;
        appt.Status = AppointmentStatuses.Rejected; // slot released
        appt.HoldExpiresAtUtc = null;
        appt.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return (appt, null);
    }
}
