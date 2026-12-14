using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace GoClinicBooking.Api.Services;

/// <summary>
/// Finance auto-posting on confirmed CliQ payment.
///
/// PRIMARY route (b) — Financial Transaction / Receipt Voucher (Transactions1.aspx):
///   Debit  CliQ account (Clinics.CliQAccountCode — the account that MUST be created first in
///          Chart of Accounts, Chartofaccounts1.aspx)
///   Credit Revenue FID 4 (GOclinic Revenue; children Sales / Sales Return / Other Revenue)
/// Reference/Remarks carry patient name + service + date + CliQ reference, so the voucher appears in
/// Reports &gt; Receipt Voucher and in the Revenue statement (report.aspx?type=AccountStatement&amp;FID=4).
///
/// SECONDARY route (a) — Invoice Paid (Invoice.aspx?ID=-1): NOT done automatically here.
/// The Invoice Paid field appeared read-only in the New Invoice form and Invoice Type is
/// Credit/Cash/Insurance only, so recording the amount as Patient Paid needs a NEW payment-type /
/// receipt path on the main site (see HANDOVER.md). The voucher below carries every field that
/// step needs. Automatic invoice-to-Revenue posting was NOT verified live and is not claimed.
/// </summary>
public class FinanceService
{
    private readonly AppDbContext _db;
    public FinanceService(AppDbContext db) => _db = db;

    public async Task<FinanceVoucher> PostCliQRevenueAsync(Appointment appt, CliQPayment payment)
    {
        if (await _db.FinanceVouchers.AnyAsync(v => v.AppointmentId == appt.Id))
            throw new InvalidOperationException("Revenue was already posted for this appointment.");

        var clinic = appt.Clinic ?? await _db.Clinics.FirstAsync(c => c.Id == appt.ClinicId);
        var serviceName = appt.Service?.Name ?? "Service";
        var patientName = appt.Patient?.FullName ?? "Patient";
        var remarks = $"{patientName} — {serviceName} — {appt.StartUtc:dd/MM/yyyy HH:mm} UTC — CliQ ref {payment.Reference}";

        var voucherNo = $"RV-{DateTime.UtcNow:yyyyMMdd}-{await _db.FinanceVouchers.CountAsync() + 1:0000}";
        var voucher = new FinanceVoucher
        {
            AppointmentId = appt.Id, VoucherNo = voucherNo, VoucherDate = DateTime.UtcNow,
            Reference = payment.Reference, Remarks = remarks, TotalAmount = payment.Amount
        };
        voucher.Lines.Add(new FinanceVoucherLine
        {
            LineNo = 1,
            AccountFid = int.TryParse(clinic.CliQAccountCode, out var fid) ? fid : 110102,
            AccountName = $"CliQ — {clinic.CliQAlias}",
            Debit = payment.Amount, Credit = 0,
            Remarks = remarks
        });
        voucher.Lines.Add(new FinanceVoucherLine
        {
            LineNo = 2,
            AccountFid = clinic.RevenueAccountFid, // 4 = Revenue
            AccountName = "Revenue",
            Debit = 0, Credit = payment.Amount,
            Remarks = remarks
        });
        _db.FinanceVouchers.Add(voucher);
        await _db.SaveChangesAsync();
        return voucher;
    }
}

/// <summary>Background job: every minute, release 30-minute holds that were never confirmed.</summary>
public class HoldExpiryService : BackgroundService
{
    private readonly IServiceProvider _services;
    private readonly ILogger<HoldExpiryService> _logger;
    public HoldExpiryService(IServiceProvider services, ILogger<HoldExpiryService> logger)
    {
        _services = services; _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var scope = _services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var now = DateTime.UtcNow;
                var expired = await db.Appointments
                    .Include(a => a.Payment)
                    .Where(a => (a.Status == AppointmentStatuses.Held || a.Status == AppointmentStatuses.PendingPayment)
                                && a.HoldExpiresAtUtc != null && a.HoldExpiresAtUtc < now)
                    .ToListAsync(stoppingToken);
                foreach (var appt in expired)
                {
                    appt.Status = AppointmentStatuses.Expired; // slot released — the filtered unique index no longer blocks it
                    appt.HoldExpiresAtUtc = null;
                    appt.UpdatedAt = now;
                    if (appt.Payment is not null && appt.Payment.Status == PaymentStatuses.Pending)
                        appt.Payment.Status = PaymentStatuses.Expired;
                }
                if (expired.Count > 0)
                {
                    await db.SaveChangesAsync(stoppingToken);
                    _logger.LogInformation("Released {Count} expired holds.", expired.Count);
                }

                // NO-SHOW SWEEP (2026-12-11): a Confirmed appointment whose start +
                // the doctor's grace period has passed becomes No-Show. No refund:
                // the confirmed payment stays as revenue; its credit can be rebooked
                // once via POST /api/bookings/rebook. Held/PendingPayment/Expired
                // logic above is untouched.
                var noShowCandidates = await db.Appointments
                    .Include(a => a.Doctor)
                    .Where(a => a.Status == AppointmentStatuses.Confirmed && a.StartUtc < now)
                    .ToListAsync(stoppingToken);
                var noShowCount = 0;
                foreach (var appt in noShowCandidates)
                {
                    var grace = appt.Doctor?.GracePeriodMinutes ?? 30;
                    if (now > appt.StartUtc.AddMinutes(grace))
                    {
                        appt.Status = AppointmentStatuses.NoShow;
                        appt.UpdatedAt = now;
                        noShowCount++;
                    }
                }
                if (noShowCount > 0)
                {
                    await db.SaveChangesAsync(stoppingToken);
                    _logger.LogInformation("Marked {Count} appointments as No-Show.", noShowCount);
                }
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Hold expiry sweep failed.");
            }
            await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
        }
    }
}
