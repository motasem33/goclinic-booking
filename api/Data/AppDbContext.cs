using GoClinicBooking.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<Clinic> Clinics => Set<Clinic>();
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public DbSet<DoctorSchedule> DoctorSchedules => Set<DoctorSchedule>();
    public DbSet<DoctorHoliday> DoctorHolidays => Set<DoctorHoliday>();
    public DbSet<DoctorBreak> DoctorBreaks => Set<DoctorBreak>();
    public DbSet<Service> Services => Set<Service>();
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<Appointment> Appointments => Set<Appointment>();
    public DbSet<CliQPayment> CliQPayments => Set<CliQPayment>();
    public DbSet<FinanceVoucher> FinanceVouchers => Set<FinanceVoucher>();
    public DbSet<FinanceVoucherLine> FinanceVoucherLines => Set<FinanceVoucherLine>();
    public DbSet<Notification> Notifications => Set<Notification>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<Clinic>().HasIndex(c => c.Slug).IsUnique();
        modelBuilder.Entity<DoctorSchedule>().HasIndex(s => new { s.DoctorId, s.DayOfWeek }).IsUnique();
        modelBuilder.Entity<DoctorHoliday>().HasIndex(h => new { h.DoctorId, h.HolidayDate }).IsUnique();
        modelBuilder.Entity<Patient>().HasIndex(p => new { p.Phone, p.Email }).IsUnique();
        modelBuilder.Entity<Patient>().HasIndex(p => p.NationalId); // lookup key for payment verification + no-show rebook
        modelBuilder.Entity<CliQPayment>().HasIndex(p => p.Reference).IsUnique();
        modelBuilder.Entity<CliQPayment>().HasIndex(p => p.AppointmentId).IsUnique();
        // One rebook per payment: a payment's credit can be reused for at most one new appointment.
        // FILTERED index is essential: RebookedAppointmentId is NULL until a rebook happens,
        // and SQL Server allows only ONE NULL in an unfiltered unique index — so without the
        // filter, the second CliQ payment ever submitted would fail with a unique violation.
        modelBuilder.Entity<CliQPayment>()
            .HasIndex(p => p.RebookedAppointmentId)
            .HasFilter("[RebookedAppointmentId] IS NOT NULL")
            .IsUnique()
            .HasDatabaseName("UQ_CliQPayments_RebookedAppointment");
        modelBuilder.Entity<FinanceVoucher>().HasIndex(v => v.VoucherNo).IsUnique();

        modelBuilder.Entity<Service>().Property(s => s.Price).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<CliQPayment>().Property(p => p.Amount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceVoucher>().Property(v => v.TotalAmount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceVoucherLine>().Property(l => l.Debit).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceVoucherLine>().Property(l => l.Credit).HasColumnType("decimal(18,2)");

        modelBuilder.Entity<Appointment>().HasCheckConstraint("CK_Appointment_EndAfterStart", "[EndUtc] > [StartUtc]");

        // NO-DOUBLE-BOOKING — the key guarantee. A filtered unique index: one doctor can have
        // only one blocking (Held / PendingPayment / Confirmed) appointment starting at a given time.
        // This is the DB-level backstop behind the transactional check in BookingService; even two
        // simultaneous requests cannot both commit the same slot — the loser gets a unique-violation (409).
        modelBuilder.Entity<Appointment>()
            .HasIndex(a => new { a.DoctorId, a.StartUtc })
            .HasFilter("[Status] IN ('Held','PendingPayment','Confirmed')")
            .IsUnique()
            .HasDatabaseName("UX_Appointments_Doctor_Start_Active");

        // NO-SHOW REBOOK (2026-12-11): two extra Appointment ↔ CliQPayment links.
        // They must be configured explicitly, otherwise EF pairs Appointment.OriginalPayment
        // with CliQPayment.Appointment by convention and the model becomes ambiguous.
        // Both are NO ACTION like every other FK here (see the loop below).
        modelBuilder.Entity<Appointment>()
            .HasOne(a => a.OriginalPayment).WithMany().HasForeignKey(a => a.OriginalPaymentId).OnDelete(DeleteBehavior.NoAction);
        modelBuilder.Entity<CliQPayment>()
            .HasOne(p => p.RebookedAppointment).WithMany().HasForeignKey(p => p.RebookedAppointmentId).OnDelete(DeleteBehavior.NoAction);

        // FIX 2026-12-10: SQL Server rejects multiple cascade paths (e.g. Clinic -> Doctor -> Service
        // and Clinic -> Service directly). EF defaults required FKs to Cascade, so EnsureCreated failed
        // with "Introducing FOREIGN KEY constraint 'FK_Services_Doctors_DoctorId' ... may cause cycles
        // or multiple cascade paths". No code in this project relies on cascade delete (deletes are
        // explicit in the admin controllers), so every FK is NO ACTION in the database. The SQL script
        // db/01_schema.sql already does this (no ON DELETE CASCADE except voucher lines).
        foreach (var fk in modelBuilder.Model.GetEntityTypes().SelectMany(e => e.GetForeignKeys()))
        {
            fk.DeleteBehavior = DeleteBehavior.NoAction;
        }

        modelBuilder.Entity<Doctor>().HasMany(d => d.Services).WithOne(s => s.Doctor).HasForeignKey(s => s.DoctorId).OnDelete(DeleteBehavior.NoAction);
        modelBuilder.Entity<Clinic>().HasMany(c => c.Services).WithOne(s => s.Clinic).HasForeignKey(s => s.ClinicId).OnDelete(DeleteBehavior.NoAction);
    }
}
