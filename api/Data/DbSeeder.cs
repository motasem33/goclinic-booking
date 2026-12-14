using GoClinicBooking.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Data;

/// <summary>
/// Demo seed. Mirrors the real demo clinic observed live (account "motasem", largely empty:
/// Patients 2, Users 2, everything else 0, no invoices) — seed rows are DEMO ONLY.
/// The clinic's real CliQ alias must be entered per clinic in Settings; "MOTASEM.CLIQ" is a placeholder.
/// </summary>
public static class DbSeeder
{
    public static async Task SeedAsync(AppDbContext db)
    {
        if (await db.Clinics.AnyAsync()) return;

        var clinic = new Clinic
        {
            Name = "Motasem Clinic",
            Slug = "motasem-clinic",
            CliQAlias = "MOTASEM.CLIQ",      // DEMO placeholder — replace with the clinic's real CliQ alias
            CliQAccountCode = "110102",      // DEMO — must match the CliQ account created in Chart of Accounts (Chartofaccounts1.aspx)
            RevenueAccountFid = 4,           // GOclinic Revenue FID 4
            Currency = "JOD"
        };
        db.Clinics.Add(clinic);
        await db.SaveChangesAsync();

        var doctor = new Doctor
        {
            ClinicId = clinic.Id,
            FullName = "Dr. Motasem",
            Specialty = "General",
            Email = "clinic@example.jo",
            MaxAppointmentsPerMonth = 300
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();

        // Sun–Thu 09:00–17:00 working, Friday + Saturday off (GOclinic default: weekends Friday).
        // DayOfWeek: 0 = Sunday … 6 = Saturday.
        var schedules = new[]
        {
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 0, IsWorkingDay = true, StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), MaxPerDay = 16 },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 1, IsWorkingDay = true, StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), MaxPerDay = 16 },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 2, IsWorkingDay = true, StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), MaxPerDay = 16 },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 3, IsWorkingDay = true, StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), MaxPerDay = 16 },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 4, IsWorkingDay = true, StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), MaxPerDay = 16 },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 5, IsWorkingDay = false },
            new DoctorSchedule { DoctorId = doctor.Id, DayOfWeek = 6, IsWorkingDay = false },
        };
        db.DoctorSchedules.AddRange(schedules);

        db.DoctorBreaks.Add(new DoctorBreak { DoctorId = doctor.Id, DayOfWeek = 0, StartTime = new TimeOnly(13, 0), EndTime = new TimeOnly(13, 30) });

        db.Services.AddRange(
            new Service { ClinicId = clinic.Id, DoctorId = doctor.Id, Name = "Consulting Fees", ServiceType = "Clinic", Price = 25m, DurationMinutes = 30, ExternalItemId = 1000 },
            new Service { ClinicId = clinic.Id, DoctorId = doctor.Id, Name = "Dental Check-up & Cleaning", ServiceType = "Dental", Price = 50m, DurationMinutes = 120 });
        await db.SaveChangesAsync();
    }
}
