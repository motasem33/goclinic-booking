using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Models;
using GoClinicBooking.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Controllers;

/// <summary>
/// Doctor/clinic admin. Protected by a simple X-Api-Key header (AdminApiKey in appsettings).
/// DEMO ONLY: the key "demo-admin-key" ships in appsettings for local testing — replace it with a
/// strong secret and the main GOclinic system's own auth before any production use (see HANDOVER.md).
/// </summary>
[ApiController]
[Route("api/admin")]
public class AdminController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly BookingService _bookings;
    private readonly IConfiguration _config;
    public AdminController(AppDbContext db, BookingService bookings, IConfiguration config)
    {
        _db = db; _bookings = bookings; _config = config;
    }

    private bool Authorized()
    {
        var expected = _config["AdminApiKey"];
        if (string.IsNullOrWhiteSpace(expected)) return false;
        return Request.Headers.TryGetValue("X-Api-Key", out var given) && given == expected;
    }

    private IActionResult? RequireAuth() => Authorized() ? null : Unauthorized(new { error = "Missing or invalid X-Api-Key header." });

    // ---------- Services ----------
    [HttpGet("services")]
    public async Task<IActionResult> Services([FromQuery] int? doctorId, [FromQuery] int? clinicId)
    {
        if (RequireAuth() is { } err) return err;
        var q = _db.Services.AsQueryable();
        if (doctorId.HasValue) q = q.Where(s => s.DoctorId == doctorId.Value);
        if (clinicId.HasValue) q = q.Where(s => s.ClinicId == clinicId.Value);
        return Ok(await q.Select(s => new ServiceDto(s.Id, s.ClinicId, s.DoctorId, s.Name, s.ServiceType, s.Price, s.DurationMinutes, s.ExternalItemId)).ToListAsync());
    }

    [HttpPost("services")]
    public async Task<IActionResult> CreateService([FromBody] CreateServiceDto dto)
    {
        if (RequireAuth() is { } err) return err;
        if (dto.DurationMinutes is < 1 or > 300) return BadRequest(new { error = "Duration must be between 1 and 300 minutes (up to 5 hours)." });
        if (dto.Price < 0) return BadRequest(new { error = "Price cannot be negative." });
        var clinicId = dto.DoctorId.HasValue
            ? (await _db.Doctors.FindAsync(dto.DoctorId.Value))?.ClinicId
            : await _db.Clinics.Select(c => c.Id).FirstOrDefaultAsync();
        if (clinicId is null or 0) return BadRequest(new { error = "Doctor or clinic not found." });
        var service = new Service { ClinicId = clinicId.Value, DoctorId = dto.DoctorId, Name = dto.Name.Trim(), ServiceType = dto.ServiceType, Price = dto.Price, DurationMinutes = dto.DurationMinutes, ExternalItemId = dto.ExternalItemId };
        _db.Services.Add(service);
        await _db.SaveChangesAsync();
        return Created($"/api/admin/services/{service.Id}", new ServiceDto(service.Id, service.ClinicId, service.DoctorId, service.Name, service.ServiceType, service.Price, service.DurationMinutes, service.ExternalItemId));
    }

    [HttpPut("services/{id:int}")]
    public async Task<IActionResult> UpdateService(int id, [FromBody] CreateServiceDto dto)
    {
        if (RequireAuth() is { } err) return err;
        if (dto.DurationMinutes is < 1 or > 300) return BadRequest(new { error = "Duration must be between 1 and 300 minutes (up to 5 hours)." });
        var service = await _db.Services.FindAsync(id);
        if (service is null) return NotFound(new { error = "Service not found." });
        service.Name = dto.Name.Trim(); service.ServiceType = dto.ServiceType; service.Price = dto.Price;
        service.DurationMinutes = dto.DurationMinutes; service.ExternalItemId = dto.ExternalItemId;
        await _db.SaveChangesAsync();
        return Ok(new ServiceDto(service.Id, service.ClinicId, service.DoctorId, service.Name, service.ServiceType, service.Price, service.DurationMinutes, service.ExternalItemId));
    }

    [HttpDelete("services/{id:int}")]
    public async Task<IActionResult> DeleteService(int id)
    {
        if (RequireAuth() is { } err) return err;
        var service = await _db.Services.FindAsync(id);
        if (service is null) return NotFound(new { error = "Service not found." });
        service.IsActive = false; // soft delete — past appointments keep their service
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // ---------- Clinic settings (CliQ alias + finance mapping) ----------
    // Mirrors the natural home in the main system: Settings > Financial (Settings.aspx),
    // which today has only Default Invoice Type (Credit/Cash) and no CliQ/bank/alias field.
    [HttpGet("clinics/{id:int}/settings")]
    public async Task<IActionResult> ClinicSettings(int id)
    {
        if (RequireAuth() is { } err) return err;
        var c = await _db.Clinics.FindAsync(id);
        return c is null ? NotFound(new { error = "Clinic not found." })
            : Ok(new ClinicSettingsDto(c.CliQAlias, c.CliQAccountCode, c.RevenueAccountFid, c.Currency));
    }

    [HttpPut("clinics/{id:int}/settings")]
    public async Task<IActionResult> UpdateClinicSettings(int id, [FromBody] ClinicSettingsDto dto)
    {
        if (RequireAuth() is { } err) return err;
        var c = await _db.Clinics.FindAsync(id);
        if (c is null) return NotFound(new { error = "Clinic not found." });
        c.CliQAlias = dto.CliQAlias?.Trim();
        c.CliQAccountCode = dto.CliQAccountCode?.Trim();
        c.RevenueAccountFid = dto.RevenueAccountFid;
        c.Currency = string.IsNullOrWhiteSpace(dto.Currency) ? "JOD" : dto.Currency.Trim();
        await _db.SaveChangesAsync();
        return Ok(new ClinicSettingsDto(c.CliQAlias, c.CliQAccountCode, c.RevenueAccountFid, c.Currency));
    }

    // ---------- Doctor settings (no-show grace period) ----------
    // The grace period (15–360 min, default 30) is set by the doctor: a Confirmed
    // appointment becomes No-Show once now > StartUtc + GracePeriodMinutes.
    public record GracePeriodDto(int GracePeriodMinutes);

    [HttpGet("doctors/{id:int}/settings")]
    public async Task<IActionResult> DoctorSettings(int id)
    {
        if (RequireAuth() is { } err) return err;
        var doctor = await _db.Doctors.FindAsync(id);
        return doctor is null ? NotFound(new { error = "Doctor not found." })
            : Ok(new { doctorId = doctor.Id, fullName = doctor.FullName, gracePeriodMinutes = doctor.GracePeriodMinutes, maxAppointmentsPerMonth = doctor.MaxAppointmentsPerMonth });
    }

    [HttpPut("doctors/{id:int}/grace-period")]
    public async Task<IActionResult> UpdateGracePeriod(int id, [FromBody] GracePeriodDto dto)
    {
        if (RequireAuth() is { } err) return err;
        if (dto.GracePeriodMinutes is < BookingService.GracePeriodMinMinutes or > BookingService.GracePeriodMaxMinutes)
            return BadRequest(new { error = "Grace period must be between 15 and 360 minutes." });
        var doctor = await _db.Doctors.FindAsync(id);
        if (doctor is null) return NotFound(new { error = "Doctor not found." });
        doctor.GracePeriodMinutes = dto.GracePeriodMinutes;
        await _db.SaveChangesAsync();
        return Ok(new { doctorId = doctor.Id, gracePeriodMinutes = doctor.GracePeriodMinutes });
    }

    // ---------- Schedule ----------
    public record UpdateScheduleDto(List<ScheduleDayDto> Days, List<UpdateHolidayDto> Holidays, List<UpdateBreakDto> Breaks, int? MaxAppointmentsPerMonth);
    public record UpdateHolidayDto(string Date, string? Reason);
    public record UpdateBreakDto(int DayOfWeek, string StartTime, string EndTime);

    [HttpPut("doctors/{id:int}/schedule")]
    public async Task<IActionResult> UpdateSchedule(int id, [FromBody] UpdateScheduleDto dto)
    {
        if (RequireAuth() is { } err) return err;
        var doctor = await _db.Doctors.Include(d => d.Schedules).FirstOrDefaultAsync(d => d.Id == id);
        if (doctor is null) return NotFound(new { error = "Doctor not found." });
        doctor.MaxAppointmentsPerMonth = dto.MaxAppointmentsPerMonth;
        foreach (var day in dto.Days)
        {
            var row = doctor.Schedules.FirstOrDefault(s => s.DayOfWeek == day.DayOfWeek);
            if (row is null) { row = new DoctorSchedule { DoctorId = id, DayOfWeek = day.DayOfWeek }; _db.DoctorSchedules.Add(row); }
            row.IsWorkingDay = day.IsWorkingDay;
            row.StartTime = string.IsNullOrWhiteSpace(day.StartTime) ? null : TimeOnly.Parse(day.StartTime);
            row.EndTime = string.IsNullOrWhiteSpace(day.EndTime) ? null : TimeOnly.Parse(day.EndTime);
            row.MaxPerDay = day.MaxPerDay;
        }
        var oldHolidays = await _db.DoctorHolidays.Where(h => h.DoctorId == id).ToListAsync();
        _db.DoctorHolidays.RemoveRange(oldHolidays);
        foreach (var h in dto.Holidays)
            if (DateOnly.TryParse(h.Date, out var d))
                _db.DoctorHolidays.Add(new DoctorHoliday { DoctorId = id, HolidayDate = d, Reason = h.Reason });
        var oldBreaks = await _db.DoctorBreaks.Where(b => b.DoctorId == id).ToListAsync();
        _db.DoctorBreaks.RemoveRange(oldBreaks);
        foreach (var b in dto.Breaks)
            _db.DoctorBreaks.Add(new DoctorBreak { DoctorId = id, DayOfWeek = b.DayOfWeek, StartTime = TimeOnly.Parse(b.StartTime), EndTime = TimeOnly.Parse(b.EndTime) });
        await _db.SaveChangesAsync();
        return Ok(new { message = "Schedule saved." });
    }

    // ---------- Pending CliQ payments ----------
    [HttpGet("payments/pending")]
    public async Task<IActionResult> PendingPayments()
    {
        if (RequireAuth() is { } err) return err;
        var list = await _db.CliQPayments
            .Where(p => p.Status == PaymentStatuses.Pending)
            .Include(p => p.Appointment).ThenInclude(a => a!.Patient)
            .Include(p => p.Appointment).ThenInclude(a => a!.Service)
            .Include(p => p.Appointment).ThenInclude(a => a!.Doctor)
            .OrderBy(p => p.SubmittedAtUtc).ToListAsync();
        return Ok(list.Select(p => new
        {
            paymentId = p.Id, p.Reference, p.Amount, p.CliQAliasUsed,
            screenshotPath = p.ScreenshotPath, screenshot = p.ScreenshotPath,
            submittedAtUtc = p.SubmittedAtUtc, submittedAt = p.SubmittedAtUtc,
            holdExpiresAt = p.Appointment?.HoldExpiresAtUtc, holdExpiresAtUtc = p.Appointment?.HoldExpiresAtUtc,
            bookingId = p.AppointmentId, startUtc = p.Appointment?.StartUtc, endUtc = p.Appointment?.EndUtc,
            patient = p.Appointment?.Patient?.FullName, patientName = p.Appointment?.Patient?.FullName,
            phone = p.Appointment?.Patient?.Phone,
            service = p.Appointment?.Service?.Name, serviceName = p.Appointment?.Service?.Name,
            doctor = p.Appointment?.Doctor?.FullName, doctorName = p.Appointment?.Doctor?.FullName,
            checks = new { p.AutoCheckAmountOk, p.AutoCheckAliasOk, p.AutoCheckRecentOk, p.AutoCheckReferenceUniqueOk, p.AutoCheckNotes }
        }));
    }

    public record DecideDto(string DecidedBy, string? Reason);

    [HttpPost("payments/{id:int}/confirm")]
    public async Task<IActionResult> ConfirmPayment(int id, [FromBody] DecideDto? dto)
    {
        if (RequireAuth() is { } err) return err;
        var (appt, error) = await _bookings.ConfirmPaymentAsync(id, dto?.DecidedBy ?? "Admin");
        if (appt is null) return Conflict(new { error });
        var voucher = await _db.FinanceVouchers.Where(v => v.AppointmentId == appt.Id).OrderByDescending(v => v.Id).FirstOrDefaultAsync();
        return Ok(new { message = "Payment confirmed. Appointment is fixed and revenue was posted.", bookingId = appt.Id, appt.Status, voucherNo = voucher?.VoucherNo, voucherAmount = voucher?.TotalAmount });
    }

    [HttpPost("payments/{id:int}/reject")]
    public async Task<IActionResult> RejectPayment(int id, [FromBody] DecideDto? dto)
    {
        if (RequireAuth() is { } err) return err;
        var (appt, error) = await _bookings.RejectPaymentAsync(id, dto?.DecidedBy ?? "Admin", dto?.Reason ?? "Rejected by clinic.");
        return appt is null ? Conflict(new { error }) : Ok(new { message = "Payment rejected. The slot was released.", bookingId = appt.Id, appt.Status });
    }

    // ---------- Appointments & finance ----------
    /// <summary>
    /// POST /api/admin/appointments/{id}/no-show — doctor marks a Confirmed appointment
    /// as No-Show (patient did not attend past start + grace period). Only Confirmed
    /// appointments can be marked; the confirmed payment is NOT refunded and NOT
    /// reversed — its credit can be rebooked once via POST /api/bookings/rebook.
    /// </summary>
    [HttpPost("appointments/{id:int}/no-show")]
    public async Task<IActionResult> MarkNoShow(int id)
    {
        if (RequireAuth() is { } err) return err;
        var appt = await _db.Appointments.Include(a => a.Patient).FirstOrDefaultAsync(a => a.Id == id);
        if (appt is null) return NotFound(new { error = "Appointment not found." });
        if (appt.Status != AppointmentStatuses.Confirmed)
            return Conflict(new { error = $"Only a Confirmed appointment can be marked No-Show; this one is {appt.Status}." });
        appt.Status = AppointmentStatuses.NoShow;
        appt.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(new { bookingId = appt.Id, appt.Status, appt.StartUtc, appt.EndUtc, patientName = appt.Patient?.FullName });
    }

    [HttpGet("appointments")]
    public async Task<IActionResult> Appointments([FromQuery] int? doctorId, [FromQuery] string? date)
    {
        if (RequireAuth() is { } err) return err;
        var q = _db.Appointments.Include(a => a.Patient).Include(a => a.Service).Include(a => a.Doctor).Include(a => a.Payment).AsQueryable();
        if (doctorId.HasValue) q = q.Where(a => a.DoctorId == doctorId.Value);
        if (DateOnly.TryParse(date, out var d))
        {
            var from = ClinicTime.ToUtc(d, new TimeOnly(0, 0));
            q = q.Where(a => a.StartUtc >= from && a.StartUtc < from.AddDays(1));
        }
        return Ok(await q.OrderBy(a => a.StartUtc).Select(a => new
        {
            bookingId = a.Id, a.Status, a.StartUtc, a.EndUtc, a.HoldExpiresAtUtc,
            patient = a.Patient!.FullName, patientName = a.Patient!.FullName, phone = a.Patient.Phone,
            nationalId = a.Patient == null ? null : a.Patient.NationalId,
            originalPaymentId = a.OriginalPaymentId,
            service = a.Service!.Name, serviceName = a.Service!.Name,
            servicePrice = a.Service.Price, doctor = a.Doctor!.FullName, doctorName = a.Doctor!.FullName,
            paymentStatus = a.Payment == null ? "None" : a.Payment.Status
        }).ToListAsync());
    }

    [HttpGet("finance")]
    public async Task<IActionResult> Finance([FromQuery] string? from, [FromQuery] string? to)
    {
        if (RequireAuth() is { } err) return err;
        var q = _db.FinanceVouchers.Include(v => v.Lines).Include(v => v.Appointment).ThenInclude(a => a!.Patient).AsQueryable();
        // from/to are clinic-local calendar dates (YYYY-MM-DD) from the admin
        // date inputs; VoucherDate is stored in UTC. Convert the local day
        // bounds to UTC — comparing against midnight of the "to" date would
        // hide every voucher created later that same day.
        if (DateOnly.TryParse(from, out var f))
        {
            var fromUtc = ClinicTime.ToUtc(f, new TimeOnly(0, 0));
            q = q.Where(v => v.VoucherDate >= fromUtc);
        }
        if (DateOnly.TryParse(to, out var t))
        {
            var toUtcExclusive = ClinicTime.ToUtc(t.AddDays(1), new TimeOnly(0, 0));
            q = q.Where(v => v.VoucherDate < toUtcExclusive);
        }
        var vouchers = await q.OrderByDescending(v => v.VoucherDate).ToListAsync();
        return Ok(new
        {
            totalRevenue = vouchers.Sum(v => v.TotalAmount),
            vouchers = vouchers.Select(v => new
            {
                v.Id, v.VoucherNo, v.VoucherDate, v.Reference, v.Remarks, v.TotalAmount,
                patient = v.Appointment?.Patient?.FullName,
                lines = v.Lines.OrderBy(l => l.LineNo).Select(l => new { l.LineNo, l.AccountFid, l.AccountName, l.Debit, l.Credit, l.Remarks })
            })
        });
    }

    [HttpGet("notifications")]
    public async Task<IActionResult> Notifications([FromQuery] int? doctorId)
    {
        if (RequireAuth() is { } err) return err;
        var q = _db.Notifications.AsQueryable();
        if (doctorId.HasValue) q = q.Where(n => n.DoctorId == doctorId.Value);
        return Ok(await q.OrderByDescending(n => n.CreatedAt).Take(50)
            .Select(n => new { n.Id, n.DoctorId, n.AppointmentId, n.Channel, n.Message, n.IsRead, n.CreatedAt }).ToListAsync());
    }
}
