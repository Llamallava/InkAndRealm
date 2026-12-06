using InkAndRealm.Server.Data;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Auth;

// Single-use tokens for emailed links. Issuing one replaces any earlier token of the same purpose,
// so only the newest link works.
public static class AccountTokens
{
    public static async Task<string> IssueAsync(AppDbContext db, int userId, AccountTokenPurpose purpose, TimeSpan lifetime)
    {
        var now = DateTime.UtcNow;
        var stale = await db.AccountTokens
            .Where(t => t.UserId == userId && (t.Purpose == purpose || t.ExpiresUtc <= now))
            .ToListAsync();
        db.AccountTokens.RemoveRange(stale);

        var token = SessionTokens.NewToken();
        db.AccountTokens.Add(new AccountTokenRow
        {
            UserId = userId,
            Purpose = purpose,
            TokenHash = SessionTokens.Hash(token),
            CreatedUtc = now,
            ExpiresUtc = now + lifetime
        });
        await db.SaveChangesAsync();
        return token;
    }

    // True if a token of this purpose was issued within the cooldown (don't email again yet).
    public static Task<bool> RecentlyIssuedAsync(AppDbContext db, int userId, AccountTokenPurpose purpose, TimeSpan cooldown)
    {
        var since = DateTime.UtcNow - cooldown;
        return db.AccountTokens.AnyAsync(t => t.UserId == userId && t.Purpose == purpose && t.CreatedUtc > since);
    }

    // The user the token belongs to, with the token removed (it can't be used twice); null if the
    // token is unknown, expired or for another purpose. Saving is left to the caller.
    public static async Task<UserRow?> ConsumeAsync(AppDbContext db, string? token, AccountTokenPurpose purpose)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 256)
        {
            return null;
        }

        var hash = SessionTokens.Hash(token.Trim());
        var row = await db.AccountTokens.Include(t => t.User).FirstOrDefaultAsync(t => t.TokenHash == hash);
        if (row is null || row.Purpose != purpose)
        {
            return null;
        }

        db.AccountTokens.Remove(row);
        if (row.ExpiresUtc <= DateTime.UtcNow)
        {
            await db.SaveChangesAsync();
            return null;
        }

        return row.User;
    }

    public static async Task RemoveAllAsync(AppDbContext db, int userId, AccountTokenPurpose purpose)
    {
        var rows = await db.AccountTokens.Where(t => t.UserId == userId && t.Purpose == purpose).ToListAsync();
        db.AccountTokens.RemoveRange(rows);
    }
}
