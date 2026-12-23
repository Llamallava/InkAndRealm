using System.IO.Compression;
using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Email;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenApi();
builder.Services.AddControllers()
    .AddJsonOptions(options => MapJson.Configure(options.JsonSerializerOptions));
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException("Missing connection string: DefaultConnection.");
}

builder.Services.AddDbContext<AppDbContext>(options => options.UseSqlServer(connectionString));
builder.Services.AddScoped<MapQueryService>();
builder.Services.AddScoped<MapChangeService>();
builder.Services.AddScoped<MapCatalogService>();
builder.Services.AddScoped<SharingService>();
builder.Services.AddScoped<ThumbnailService>();
builder.Services.AddScoped<LikeService>();
builder.Services.AddScoped<PlayerService>();

builder.Services
    .AddAuthentication(BearerSessionHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, BearerSessionHandler>(BearerSessionHandler.SchemeName, _ => { });
builder.Services.AddAuthorization();
builder.Services.AddAuthRateLimits();

// Accounts: emailed links, Google sign-in. Secrets (SMTP password) belong in user secrets or
// environment variables, never appsettings.json; see ACCOUNTS_SETUP.md.
builder.Services.Configure<AuthOptions>(builder.Configuration.GetSection(AuthOptions.Section));
builder.Services.Configure<EmailOptions>(builder.Configuration.GetSection(EmailOptions.Section));
builder.Services.AddSingleton<IGoogleTokenValidator, GoogleTokenValidator>();
var emailOptions = builder.Configuration.GetSection(EmailOptions.Section).Get<EmailOptions>() ?? new EmailOptions();
if (emailOptions.SmtpConfigured)
{
    builder.Services.AddSingleton<IEmailSender, SmtpEmailSender>();
}
else
{
    builder.Services.AddSingleton<IEmailSender, LoggingEmailSender>();
}

builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(new[] { "application/json" });
});
builder.Services.Configure<BrotliCompressionProviderOptions>(options => options.Level = CompressionLevel.Fastest);
builder.Services.Configure<GzipCompressionProviderOptions>(options => options.Level = CompressionLevel.Fastest);

// Where the client is served from: "Cors:AllowedOrigins" (see DEPLOYMENT.md). Browsers send origins
// without a trailing slash, and the match is exact.
var allowedOrigins = (builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? Array.Empty<string>())
    .Select(origin => origin.Trim().TrimEnd('/'))
    .Where(origin => origin.Length > 0)
    .ToArray();
builder.Services.AddCors(options =>
{
    options.AddPolicy("ClientCors", policy =>
    {
        policy.WithOrigins(allowedOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod();
    });
});

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    context.Database.Migrate();
}

if (!emailOptions.SmtpConfigured)
{
    app.Logger.Log(
        app.Environment.IsDevelopment() ? LogLevel.Information : LogLevel.Error,
        "Email:Smtp:Host is not set: account emails (confirmation, password reset) are written to this log instead of sent.");
}

if (allowedOrigins.Length == 0)
{
    app.Logger.LogError("Cors:AllowedOrigins is empty: browsers will refuse to let the client call this server.");
}

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseResponseCompression();
app.UseCors("ClientCors");
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

app.Run();

// For WebApplicationFactory in InkAndRealm.Tests.
public partial class Program;
