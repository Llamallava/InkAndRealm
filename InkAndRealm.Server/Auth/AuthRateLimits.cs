using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

namespace InkAndRealm.Server.Auth;

// Per-IP limits on the account endpoints: slows password guessing, and stops the server being
// used to flood someone's inbox.
public static class AuthRateLimits
{
    public const string Default = "auth";
    public const string SendsEmail = "auth-email";

    public static IServiceCollection AddAuthRateLimits(this IServiceCollection services) =>
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = (context, cancellationToken) =>
            {
                context.HttpContext.Response.ContentType = "text/plain; charset=utf-8";
                return new ValueTask(context.HttpContext.Response.WriteAsync(
                    "Too many attempts. Please wait a few minutes and try again.", cancellationToken));
            };

            options.AddPolicy(Default, context => PerIp(context, permits: 20, window: TimeSpan.FromMinutes(1)));
            options.AddPolicy(SendsEmail, context => PerIp(context, permits: 10, window: TimeSpan.FromMinutes(10)));
        });

    private static RateLimitPartition<string> PerIp(HttpContext context, int permits, TimeSpan window) =>
        RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = window, QueueLimit = 0 });
}
