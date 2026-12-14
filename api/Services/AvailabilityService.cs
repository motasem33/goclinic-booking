using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Services;

/// <summary>Clinic-local time. GOclinic shows dates DD/MM/YYYY; all stored times are UTC.</summary>
public static class ClinicTime
{
    public static TimeZoneInfo Amman => TimeZoneInfo.FindSystemTimeZoneById("Asia/Amman");
    public static DateTime ToUtc(DateOnly date, TimeOnly time)
        => TimeZoneInfo.ConvertTimeToUtc(new DateTime(date.Year, date.Month, date.Day, time.Hour, time.Minute, 0), Amman);
    public static DateOnly ToAmmanDate(DateTime utc) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, Amman));
}

public record SlotResult(DateTime StartUtc, DateTime EndUtc, bool Available);
public record AvailabilityResult(
    int DoctorId, int ServiceId, string Date, bool RequestedAvailable,
    List<SlotResult> Slots, List<SlotResult> NearestAvailable, string? Reason);

public class AvailabilityService
{
    private readonly AppDbContext _db;
    public AvailabilityService(AppDbContext db) => _db = db;

    /// <summary>
    /// Slots for one day: from the doctor's working hours, stepping by the SERVICE duration
    /// (not a fixed 30/60 min — duration is per service, up to 300 min). Breaks, holidays,
    /// off-days, existing blocking appointments and daily/monthly caps are all honoured.
    /// </summary>
    public async Task<AvailabilityResult> GetDayAvailabilityAsync(int doctorId, int serviceId, DateOnly date)
    {
        var doctor = await _db.Doctors.Include(d => d.Schedules).FirstOrDefaultAsync(d => d.Id == doctorId)
            ?? throw new KeyNotFoundException("Doctor not found.");
        var service = await _db.Services.FirstOrDefaultAsync(s => s.Id == serviceId)
            ?? throw new KeyNotFoundException("Service not found.");

        var dow = (int)date.DayOfWeek; // .NET: Sunday = 0, matches our storage
        var sched = doctor.Schedules.FirstOrDefault(s => s.DayOfWeek == dow);
        var slots = new List<SlotResult>();
        string? reason = null;

        bool isHoliday = await _db.DoctorHolidays.AnyAsync(h => h.DoctorId == doctorId && h.HolidayDate == date);
        if (isHoliday) reason = "Doctor is off on this day (holiday).";
        else if (sched is null || !sched.IsWorkingDay || sched.StartTime is null || sched.EndTime is null)
            reason = "Doctor does not work on this day.";
        else
        {
            var breaks = await _db.DoctorBreaks.Where(b => b.DoctorId == doctorId && b.DayOfWeek == dow).ToListAsync();
            var dayStartUtc = ClinicTime.ToUtc(date, sched.StartTime.Value);
            var dayEndUtc = ClinicTime.ToUtc(date, sched.EndTime.Value);
            var blocking = await _db.Appointments
                .Where(a => a.DoctorId == doctorId && AppointmentStatuses.Blocking.Contains(a.Status)
                            && a.StartUtc < dayEndUtc && a.EndUtc > dayStartUtc)
                .Select(a => new { a.StartUtc, a.EndUtc }).ToListAsync();

            var blockingCount = await _db.Appointments.CountAsync(a => a.DoctorId == doctorId
                && AppointmentStatuses.Blocking.Contains(a.Status) && a.StartUtc >= dayStartUtc && a.StartUtc < dayEndUtc);
            var monthCount = await _db.Appointments.CountAsync(a => a.DoctorId == doctorId
                && AppointmentStatuses.Blocking.Contains(a.Status)
                && a.StartUtc >= ClinicTime.ToUtc(new DateOnly(date.Year, date.Month, 1), new TimeOnly(0, 0))
                && a.StartUtc < ClinicTime.ToUtc(new DateOnly(date.Year, date.Month, 1).AddMonths(1), new TimeOnly(0, 0)));
            if (sched.MaxPerDay.HasValue && blockingCount >= sched.MaxPerDay.Value) reason = "Fully booked for this day (daily limit reached).";
            else if (doctor.MaxAppointmentsPerMonth.HasValue && monthCount >= doctor.MaxAppointmentsPerMonth.Value) reason = "Fully booked for this month (monthly limit reached).";
            else
            {
                var cursor = sched.StartTime.Value;
                while (true)
                {
                    var slotEnd = cursor.AddMinutes(service.DurationMinutes);
                    if (slotEnd > sched.EndTime.Value) break;
                    var startUtc = ClinicTime.ToUtc(date, cursor);
                    var endUtc = ClinicTime.ToUtc(date, slotEnd);
                    bool overlapsBreak = breaks.Any(b => cursor < b.EndTime && slotEnd > b.StartTime);
                    bool overlapsAppt = blocking.Any(a => startUtc < a.EndUtc && endUtc > a.StartUtc);
                    bool inPast = endUtc <= DateTime.UtcNow;
                    slots.Add(new SlotResult(startUtc, endUtc, !overlapsBreak && !overlapsAppt && !inPast));
                    cursor = slotEnd;
                }
            }
        }

        var nearest = slots.Where(s => s.Available).Take(3).ToList();
        return new AvailabilityResult(doctorId, serviceId, date.ToString("dd/MM/yyyy"), slots.Any(s => s.Available), slots, nearest, reason);
    }

    /// <summary>Nearest 3 available slots at/after a requested start (same day, then following working days, up to 14 days).</summary>
    public async Task<List<SlotResult>> GetNearestAvailableAsync(int doctorId, int serviceId, DateTime requestedStartUtc)
    {
        var found = new List<SlotResult>();
        var date = ClinicTime.ToAmmanDate(requestedStartUtc);
        for (var i = 0; i < 14 && found.Count < 3; i++)
        {
            var day = await GetDayAvailabilityAsync(doctorId, serviceId, date.AddDays(i));
            foreach (var s in day.Slots.Where(s => s.Available && s.StartUtc >= requestedStartUtc))
            {
                found.Add(s);
                if (found.Count == 3) break;
            }
        }
        return found;
    }
}
