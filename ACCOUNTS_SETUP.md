# Accounts: setup

Accounts sign in with an email and password or with Google. Email addresses are confirmed by an emailed
link, and forgotten passwords are reset the same way. Two pieces need outside accounts: **an SMTP
provider** to send those emails, and **a Google OAuth client ID** for "Sign in with Google". Without
them everything else still works:

| Not configured | What happens |
|---|---|
| `Email:Smtp:Host` | Emails are written to the **server console** instead of sent. Copy the link from there. |
| `Auth:GoogleClientId` | The Google button is hidden; `POST api/auth/google` returns 404. |

Secrets go in **user secrets** (development) or **environment variables** (production), never in
`appsettings.json`. The server project already has a `UserSecretsId`.

## Sign in with Google

1. Open [Google Cloud Console](https://console.cloud.google.com/), create (or pick) a project.
2. **Google Auth Platform → Branding**: app name "Ink & Realm", support email, and your logo if you like.
3. **Audience**: *External*. While the app is in *Testing*, only the test users you list can sign in;
   press *Publish app* when you go live. The app asks only for `openid email profile`, which needs no
   Google review.
4. **Clients → Create client → Web application**. Under **Authorized JavaScript origins** add:
   - `http://localhost`
   - `http://localhost:5216`
   - `https://localhost:7276`
   - your production client origin later (e.g. `https://inkandrealm.com`)

   No redirect URIs are needed: the button uses a popup and hands the page an ID token.
5. Copy the **Client ID** (`…apps.googleusercontent.com`). The client secret is not used.

6. Save the Client ID on your machine. In VS Code open **Terminal → New Terminal** (it opens in the
   repository folder), paste this with your own ID in place of the example, and press Enter:

   ```powershell
   dotnet user-secrets set "Auth:GoogleClientId" "1234-abc.apps.googleusercontent.com" --project InkAndRealm.Server
   ```

   It prints `Successfully saved Auth:GoogleClientId…`. To check later:
   `dotnet user-secrets list --project InkAndRealm.Server`.
7. **Restart the server** (stop and run it again). Settings are read only at startup.
8. Open the app, click **Sign in**: a "Continue with Google" button now sits above the email form.
   Click it and pick your Google account. While the app is in *Testing* (step 3), that account must be
   on the **Audience → Test users** list, or Google says access is blocked.

## Sending email (SMTP)

Any provider that offers SMTP works (Resend, Postmark, Brevo, SendGrid, Amazon SES, Mailgun…). They
all ask you to verify a sending domain by adding DNS records (SPF/DKIM) so mail doesn't land in
spam; until then most let you send test mail to your own address only.

```powershell
dotnet user-secrets set "Email:Smtp:Host" "smtp.example-provider.com" --project InkAndRealm.Server
dotnet user-secrets set "Email:Smtp:Port" "587" --project InkAndRealm.Server
dotnet user-secrets set "Email:Smtp:Username" "your-smtp-username" --project InkAndRealm.Server
dotnet user-secrets set "Email:Smtp:Password" "your-smtp-password-or-api-key" --project InkAndRealm.Server
dotnet user-secrets set "Email:FromAddress" "no-reply@your-verified-domain.com" --project InkAndRealm.Server
```

Port 587 (STARTTLS) and 465 (TLS) are both handled. Restart the server after changing secrets.

## Production settings

Environment variables use `__` for each level:

| Variable | Example |
|---|---|
| `Auth__ClientBaseUrl` | `https://inkandrealm.com` (emailed links point here) |
| `Auth__GoogleClientId` | `1234-abc.apps.googleusercontent.com` |
| `Email__FromAddress` / `Email__FromName` | `no-reply@inkandrealm.com` / `Ink & Realm` |
| `Email__Smtp__Host`, `__Port`, `__Username`, `__Password` | provider values |

`DEPLOYMENT.md` lists the other settings a deployed server and client need, including the allowed CORS
origins.

## How it works

- `InkAndRealm.Server/Controllers/AuthController.cs`: every endpoint under `api/auth`.
- Passwords: BCrypt with SHA-384 pre-hashing (`Auth/Passwords.cs`), at least 8 characters.
- Emailed links carry a random single-use token; only its SHA-256 is stored (`AccountTokens` table).
  Confirmation links last 24 hours, reset links 1 hour, and a new link replaces the old one.
- Password sign-in is refused until the email is confirmed. Opening a reset link also confirms it.
- Resetting a password signs out every session; changing it signs out every *other* session. Both
  send a "your password was changed" email.
- Google sign-in links to an existing account with the same address. If that account was never
  confirmed, its password is removed, since whoever set it never proved they own the address.
- Deleting an account (Account settings) needs the username typed out, plus the password if the account
  has one. It is immediate and permanent: sessions, maps, shares and gallery entries go with it. A
  confirmation email is sent.
- "Forgot password" and "resend confirmation" give the same reply whether or not the address has an
  account. Account endpoints are rate-limited per IP (`Auth/AuthRateLimits.cs`).
- Development only: `POST api/dev/test-user?username=…` returns a session for a confirmed user
  (used by `tools/bench/e2e.mjs`).
