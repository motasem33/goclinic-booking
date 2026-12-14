using GoClinicBooking.Api.Data;
using GoClinicBooking.Api.Services;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    // If two actions ever describe the same route, take the first instead of failing
    // swagger.json generation with a 500 (this was hit on 2026-12-10: "Failed to load API definition").
    options.ResolveConflictingActions(apiDescriptions => apiDescriptions.First());
});

// SQL Server (see appsettings.json). Run db/01_schema.sql + db/02_seed.sql once,
// or let the API create the schema on first start (EnsureCreated is used below for the demo;
// for production use EF Core migrations instead — see README.md).
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection")));

builder.Services.AddScoped<AvailabilityService>();
builder.Services.AddScoped<BookingService>();
builder.Services.AddScoped<FinanceService>();
builder.Services.AddHostedService<HoldExpiryService>(); // releases 30-minute holds every minute

// The React booking page runs on :5173 in dev; in production the built frontend is served
// by this API from wwwroot (see README.md). Restrict origins before production use.
builder.Services.AddCors(options => options.AddPolicy("BookingClient", policy => policy
    .WithOrigins("http://localhost:5173", "https://booking.goclinic.me", "https://goclinic.me")
    .AllowAnyHeader()
    .AllowAnyMethod()));

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("BookingClient");
app.UseStaticFiles(); // serves /uploads/* (CliQ screenshots) and the built React app from wwwroot
app.MapControllers();

// Demo bootstrap: create the schema if missing and seed the demo clinic/doctor/services.
// NOTE: EnsureCreated is for the demo only — production should use migrations (db/01_schema.sql).
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await db.Database.EnsureCreatedAsync();
    await DbSeeder.SeedAsync(db);
}

app.MapGet("/health", () => new { status = "ok", timeUtc = DateTime.UtcNow, holdMinutes = BookingService.HoldMinutes }).ExcludeFromDescription();
app.MapFallbackToFile("index.html").ExcludeFromDescription(); // React SPA fallback (only when the built frontend is in wwwroot)

app.Run();
