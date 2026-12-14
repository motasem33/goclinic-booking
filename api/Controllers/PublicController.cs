using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Models;
using GoClinicBooking.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Controllers;

public record DoctorDto(int Id, int ClinicId, string FullName, string? Specialty, string? Email);
public record ServiceDto(int Id, int ClinicId, int? DoctorId, string Name, string? ServiceType, decimal Price, int DurationMinutes, int? ExternalItemId);
public record ClinicDto(int Id, string Name, string Slug, string? CliQAlias, string Currency);
public record ClinicSettingsDto(string? CliQAlias, string? CliQAccountCode, int RevenueAccountFid, string Currency);
public record ScheduleDayDto(int DayOfWeek, bool IsWorkingDay, string? StartTime, string? EndTime, int? MaxPerDay);
public record CreateServiceDto(string Name, string? ServiceType, decimal Price, int DurationMinutes, int? DoctorId, int? ExternalItemId);

[ApiController]
[Route("api")]
public class PublicController : ControllerBase
{
    private readonly AppDbContext _db;
    public PublicController(AppDbContext db) => _db = db;

    [HttpGet("clinics")]
    public async Task<IActionResult> Clinics()
        => Ok(await _db.Clinics.Select(c => new ClinicDto(c.Id, c.Name, c.Slug, c.CliQAlias, c.Currency)).ToListAsync());

    [HttpGet("clinics/{slug}")]
    public async Task<IActionResult> ClinicBySlug(string slug)
    {
        var c = await _db.Clinics.FirstOrDefaultAsync(x => x.Slug == slug);
        return c is null ? NotFound(new { error = "Clinic not found." }) : Ok(new ClinicDto(c.Id, c.Name, c.Slug, c.CliQAlias, c.Currency));
    }

    [HttpGet("doctors")]
    public async Task<IActionResult> Doctors([FromQuery] int? clinicId, [FromQuery] string? clinicSlug)
    {
        var q = _db.Doctors.Where(d => d.IsActive).AsQueryable();
        if (clinicId.HasValue) q = q.Where(d => d.ClinicId == clinicId.Value);
        if (!string.IsNullOrWhiteSpace(clinicSlug))
            q = q.Where(d => d.Clinic != null && d.Clinic.Slug == clinicSlug);
        return Ok(await q.Select(d => new DoctorDto(d.Id, d.ClinicId, d.FullName, d.Specialty, d.Email)).ToListAsync());
    }

    [HttpGet("doctors/{id:int}")]
    public async Task<IActionResult> DoctorById(int id)
    {
        var d = await _db.Doctors.FirstOrDefaultAsync(x => x.Id == id && x.IsActive);
        return d is null ? NotFound(new { error = "Doctor not found." }) : Ok(new DoctorDto(d.Id, d.ClinicId, d.FullName, d.Specialty, d.Email));
    }

    [HttpGet("doctors/{id}/services")]
    public async Task<IActionResult> DoctorServices(int id)
        => Ok(await _db.Services.Where(s => s.IsActive && (s.DoctorId == id || s.DoctorId == null))
            .Select(s => new ServiceDto(s.Id, s.ClinicId, s.DoctorId, s.Name, s.ServiceType, s.Price, s.DurationMinutes, s.ExternalItemId)).ToListAsync());

    [HttpGet("doctors/{id}/schedule")]
    public async Task<IActionResult> DoctorSchedule(int id)
    {
        var days = await _db.DoctorSchedules.Where(s => s.DoctorId == id).OrderBy(s => s.DayOfWeek).ToListAsync();
        var holidays = await _db.DoctorHolidays.Where(h => h.DoctorId == id && h.HolidayDate >= DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-1))).OrderBy(h => h.HolidayDate).ToListAsync();
        var breaks = await _db.DoctorBreaks.Where(b => b.DoctorId == id).OrderBy(b => b.DayOfWeek).ThenBy(b => b.StartTime).ToListAsync();
        return Ok(new
        {
            days = days.Select(s => new ScheduleDayDto(s.DayOfWeek, s.IsWorkingDay, s.StartTime?.ToString("HH:mm"), s.EndTime?.ToString("HH:mm"), s.MaxPerDay)),
            holidays = holidays.Select(h => new { h.Id, date = h.HolidayDate.ToString("dd/MM/yyyy"), h.Reason }),
            breaks = breaks.Select(b => new { b.Id, b.DayOfWeek, start = b.StartTime.ToString("HH:mm"), end = b.EndTime.ToString("HH:mm") })
        });
    }
}

[ApiController]
[Route("api/availability")]
public class AvailabilityController : ControllerBase
{
    private readonly AvailabilityService _availability;
    public AvailabilityController(AvailabilityService availability) => _availability = availability;

    /// <summary>GET /api/availability?doctorId=1&amp;serviceId=2&amp;date=2026-12-09 — slots for the day + 3 nearest available.</summary>
    [HttpGet]
    public async Task<IActionResult> GetAvailability([FromQuery] int doctorId, [FromQuery] int serviceId, [FromQuery] string date)
    {
        if (!DateOnly.TryParse(date, out var d)) return BadRequest(new { error = "date must be YYYY-MM-DD." });
        try
        {
            var result = await _availability.GetDayAvailabilityAsync(doctorId, serviceId, d);
            return Ok(new
            {
                result.DoctorId, result.ServiceId, result.Date, result.RequestedAvailable, result.Reason,
                slots = result.Slots.Select(ToJson),
                nearestAvailable = result.NearestAvailable.Select(ToJson)
            });
        }
        catch (KeyNotFoundException ex) { return NotFound(new { error = ex.Message }); }
    }

    /// <summary>
    /// Slot JSON shape the React booking page consumes: UTC instants plus the clinic-local
    /// "HH:mm" time and "yyyy-MM-dd" date (Asia/Amman) the picker renders and posts back.
    /// </summary>
    internal static object ToJson(SlotResult s)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(s.StartUtc, ClinicTime.Amman);
        return new
        {
            startUtc = s.StartUtc,
            endUtc = s.EndUtc,
            s.Available,
            time = local.ToString("HH:mm"),
            start = local.ToString("HH:mm"),
            date = local.ToString("yyyy-MM-dd")
        };
    }
}

public record CreateBookingDto(int DoctorId, int ServiceId, DateTime StartUtc, string PatientName, string Phone, string Email, string? Remarks, string NationalId = "");
public record RebookDto(string Reference, string NationalId, int DoctorId, int ServiceId, DateTime StartUtc);

/// <summary>
/// FIX 2026-12-10: Swashbuckle cannot generate swagger.json when [FromForm] is used on
/// individual parameters including IFormFile ("Error reading parameter(s) for action
/// BookingsController.SubmitPayment ... [FromForm] attribute used with IFormFile").
/// The form fields must be a single [FromForm] model. Field names match what the React
/// payment page posts: reference, amount, screenshot, nationalId.
/// </summary>
public class SubmitPaymentForm
{
    public string Reference { get; set; } = "";
    public decimal Amount { get; set; }
    public IFormFile? Screenshot { get; set; }
    /// <summary>Patient's national ID — must match the booking's patient (verified in BookingService).</summary>
    public string NationalId { get; set; } = "";
}

[ApiController]
[Route("api/bookings")]
public class BookingsController : ControllerBase
{
    private readonly BookingService _bookings;
    private readonly AppDbContext _db;
    private readonly IWebHostEnvironment _env;
    public BookingsController(BookingService bookings, AppDbContext db, IWebHostEnvironment env)
    {
        _bookings = bookings; _db = db; _env = env;
    }

    /// <summary>POST /api/bookings — creates the appointment + 30-minute hold. 409 + nearest slots if the time is taken.</summary>
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBookingDto dto)
    {
        var (appt, error, nearest) = await _bookings.CreateHoldAsync(
            new CreateBookingRequest(dto.DoctorId, dto.ServiceId, dto.StartUtc, dto.PatientName, dto.Phone, dto.Email, dto.Remarks, dto.NationalId ?? ""));
        if (appt is null)
            return Conflict(new
            {
                error,
                nearestAvailable = nearest?.Select(AvailabilityController.ToJson)
            });
        var service = await _db.Services.FindAsync(appt.ServiceId);
        var clinic = await _db.Clinics.FindAsync(appt.ClinicId);
        return Created($"/api/bookings/{appt.Id}", new
        {
            bookingId = appt.Id, appt.Status, appt.StartUtc, appt.EndUtc,
            holdExpiresAt = appt.HoldExpiresAtUtc, holdExpiresAtUtc = appt.HoldExpiresAtUtc,
            holdMinutes = BookingService.HoldMinutes,
            amount = service?.Price, servicePrice = service?.Price,
            serviceName = service?.Name, durationMinutes = service?.DurationMinutes,
            currency = clinic?.Currency ?? "JOD", cliqAlias = clinic?.CliQAlias
        });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetBooking(int id)
    {
        var appt = await _db.Appointments.Include(a => a.Service).Include(a => a.Patient).Include(a => a.Payment)
            .Include(a => a.Doctor).Include(a => a.Clinic).FirstOrDefaultAsync(a => a.Id == id);
        if (appt is null) return NotFound(new { error = "Booking not found." });
        return Ok(new
        {
            bookingId = appt.Id, appt.Status, appt.StartUtc, appt.EndUtc,
            holdExpiresAt = appt.HoldExpiresAtUtc, holdExpiresAtUtc = appt.HoldExpiresAtUtc,
            doctor = appt.Doctor?.FullName, doctorName = appt.Doctor?.FullName,
            service = appt.Service?.Name, serviceName = appt.Service?.Name,
            amount = appt.Service?.Price, servicePrice = appt.Service?.Price,
            durationMinutes = appt.Service?.DurationMinutes, currency = appt.Clinic?.Currency ?? "JOD",
            cliqAlias = appt.Clinic?.CliQAlias,
            patient = appt.Patient?.FullName, patientName = appt.Patient?.FullName,
            phone = appt.Patient?.Phone, email = appt.Patient?.Email,
            nationalId = appt.Patient?.NationalId,
            paymentReference = appt.Payment?.Reference,
            payment = appt.Payment is null ? null : new
            {
                appt.Payment.Id, appt.Payment.Reference, appt.Payment.Amount, appt.Payment.Status,
                appt.Payment.ScreenshotPath, appt.Payment.AutoCheckAmountOk, appt.Payment.AutoCheckAliasOk,
                appt.Payment.AutoCheckRecentOk, appt.Payment.AutoCheckReferenceUniqueOk, appt.Payment.AutoCheckNotes,
                appt.Payment.RejectReason
            }
        });
    }

    /// <summary>
    /// POST /api/bookings/{id}/payment (multipart: reference, amount, screenshot file).
    /// Runs the automatic checks; a pass only moves the booking to PendingPayment — the doctor
    /// must still confirm. Honest limit: a screenshot cannot be proven 100% real automatically.
    /// </summary>
    [HttpPost("{id:int}/payment")]
    [RequestSizeLimit(6_000_000)]
    public async Task<IActionResult> SubmitPayment(int id, [FromForm] SubmitPaymentForm form)
    {
        var reference = form.Reference;
        var amount = form.Amount;
        var screenshot = form.Screenshot;
        if (string.IsNullOrWhiteSpace(reference)) return BadRequest(new { error = "Transaction reference is required." });
        if (string.IsNullOrWhiteSpace(form.NationalId)) return BadRequest(new { error = "National ID is required." });
        if (screenshot is null || screenshot.Length == 0) return BadRequest(new { error = "Payment screenshot is required." });
        if (!screenshot.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { error = "Screenshot must be an image file." });
        if (screenshot.Length > 5 * 1024 * 1024) return BadRequest(new { error = "Screenshot must be 5 MB or smaller." });

        var uploads = Path.Combine(_env.WebRootPath ?? Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"), "uploads");
        Directory.CreateDirectory(uploads);
        var fileName = $"{Guid.NewGuid():N}{Path.GetExtension(screenshot.FileName)}";
        var fullPath = Path.Combine(uploads, fileName);
        await using (var stream = System.IO.File.Create(fullPath))
            await screenshot.CopyToAsync(stream);

        var (payment, error) = await _bookings.SubmitPaymentAsync(id, reference, amount, $"/uploads/{fileName}", screenshot.FileName, form.NationalId ?? "");
        if (payment is null)
        {
            System.IO.File.Delete(fullPath);
            return Conflict(new { error });
        }
        return Ok(new
        {
            payment.Id, payment.Status, payment.Reference, payment.Amount,
            checks = new
            {
                amountMatchesServicePrice = payment.AutoCheckAmountOk,
                cliqAliasConfigured = payment.AutoCheckAliasOk,
                submittedWithinHold = payment.AutoCheckRecentOk,
                referenceNotReused = payment.AutoCheckReferenceUniqueOk
            },
            payment.AutoCheckNotes,
            note = "Automatic checks passed/failed as shown. The booking stays pending until the clinic checks the payment in its bank/CliQ app and confirms it — a screenshot alone cannot be proven 100% real automatically."
        });
    }

    /// <summary>
    /// POST /api/bookings/rebook — no-show rebook with a confirmed payment's credit.
    /// Body: { reference, nationalId, doctorId, serviceId, startUtc }.
    /// 200: new appointment already Confirmed (no new payment, no new voucher).
    /// 404: no payment for this reference. 409 + nearest slots: slot busy.
    /// 409: payment already rebooked / original appointment not No-Show / ID mismatch.
    /// 400: missing/invalid reference or national ID.
    /// </summary>
    [HttpPost("rebook")]
    public async Task<IActionResult> Rebook([FromBody] RebookDto dto)
    {
        var (appt, error, nearest, notFound) = await _bookings.RebookAsync(
            dto.Reference ?? "", dto.NationalId ?? "", dto.DoctorId, dto.ServiceId, dto.StartUtc);
        if (appt is null)
        {
            if (notFound) return NotFound(new { error });
            if (error is "Transaction reference is required." or "National ID is required (digits only, 9–20 characters).")
                return BadRequest(new { error });
            return Conflict(new
            {
                error,
                nearestAvailable = nearest?.Select(AvailabilityController.ToJson)
            });
        }
        var service = await _db.Services.FindAsync(appt.ServiceId);
        var clinic = await _db.Clinics.FindAsync(appt.ClinicId);
        return Ok(new
        {
            bookingId = appt.Id, status = appt.Status, appt.StartUtc, appt.EndUtc,
            patientName = appt.Patient?.FullName,
            serviceName = service?.Name, durationMinutes = service?.DurationMinutes,
            currency = clinic?.Currency ?? "JOD",
            originalPaymentId = appt.OriginalPaymentId,
            message = "Rebooked using your previous confirmed CliQ payment — no new payment needed."
        });
    }
}
