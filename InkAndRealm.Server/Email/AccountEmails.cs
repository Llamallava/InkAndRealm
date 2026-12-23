using System.Net;

namespace InkAndRealm.Server.Email;

// The emails the account system sends. Plain, table-free HTML so every mail client renders it.
public static class AccountEmails
{
    public static EmailMessage ConfirmEmail(string to, string username, string link) => Build(
        to,
        "Confirm your Ink & Realm account",
        $"Welcome, {username}!",
        "Confirm your email address to finish creating your account.",
        "Confirm email",
        link,
        "This link works once and expires in 24 hours. If you didn't create an account, you can ignore this email.");

    public static EmailMessage ResetPassword(string to, string username, string link) => Build(
        to,
        "Reset your Ink & Realm password",
        $"Hello, {username}",
        "Someone (hopefully you) asked to reset the password for this account.",
        "Choose a new password",
        link,
        "This link works once and expires in 1 hour. If you didn't ask for it, ignore this email and your password stays the same.");

    public static EmailMessage PasswordChanged(string to, string username) => Build(
        to,
        "Your Ink & Realm password was changed",
        $"Hello, {username}",
        "The password for your account was just changed, and every other device was signed out.",
        null,
        null,
        "If this wasn't you, use \"Forgot password?\" on the sign-in screen right away to take the account back.");

    public static EmailMessage AccountDeleted(string to, string username) => Build(
        to,
        "Your Ink & Realm account was deleted",
        $"Goodbye, {username}",
        "Your account and all of its maps were just deleted, as asked from your account settings.",
        null,
        null,
        "This can't be undone. You're welcome to create a new account with this address at any time.");

    private static EmailMessage Build(string to, string subject, string heading, string body, string? buttonText, string? link, string footnote)
    {
        static string h(string value) => WebUtility.HtmlEncode(value);
        var button = link is null
            ? string.Empty
            : $"""
               <p style="margin:28px 0"><a href="{h(link)}" style="background:#d8ad5c;color:#1a1408;padding:12px 22px;border-radius:9px;text-decoration:none;font-weight:600">{h(buttonText!)}</a></p>
               <p style="color:#6b6458;font-size:13px">Or paste this link into your browser:<br><span style="word-break:break-all">{h(link)}</span></p>
               """;
        var html = $"""
            <!DOCTYPE html>
            <html><body style="margin:0;padding:32px 16px;background:#f2ecdf;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#2b2418">
            <div style="max-width:520px;margin:0 auto;background:#fffdf8;border:1px solid #e4d2a9;border-radius:12px;padding:28px 30px">
            <div style="font-family:Georgia,serif;font-size:22px;letter-spacing:.3px;color:#8c6a2c;margin-bottom:18px">Ink &amp; Realm</div>
            <h1 style="font-size:20px;margin:0 0 12px">{h(heading)}</h1>
            <p style="font-size:15px;line-height:1.5;margin:0">{h(body)}</p>
            {button}
            <p style="color:#6b6458;font-size:13px;line-height:1.5;margin-top:24px">{h(footnote)}</p>
            </div></body></html>
            """;
        var text = link is null
            ? $"{heading}\n\n{body}\n\n{footnote}\n"
            : $"{heading}\n\n{body}\n\n{buttonText}: {link}\n\n{footnote}\n";
        return new EmailMessage(to, subject, html, text);
    }
}
