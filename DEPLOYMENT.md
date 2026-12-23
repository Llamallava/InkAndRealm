# Deployment settings

What the server and client need to know when they run anywhere other than your machine. The hosting
provider is not chosen yet (`PLAN.md`, section 8), so this covers only the settings, not the steps for
a particular host.

## Server

Set these as environment variables (`__` separates levels). Email and Google sign-in settings are in
`ACCOUNTS_SETUP.md`.

| Variable | Example | If it's missing |
|---|---|---|
| `ConnectionStrings__DefaultConnection` | the SQL Server connection string | falls back to the local database in `appsettings.json` |
| `Cors__AllowedOrigins__0` (then `__1`, …) | `https://inkandrealm.com` | the server logs an error at startup, and browsers block every call from the client |
| `Auth__ClientBaseUrl` | `https://inkandrealm.com` | emailed links point at localhost |

- Origins are the scheme, host and port only, with no path. List `www.` separately if you use it. The
  localhost origins are in `appsettings.Development.json`, so they don't apply in production.
- Leave `ASPNETCORE_ENVIRONMENT` unset (it defaults to `Production`). `Development` turns on Swagger
  and the `api/dev` endpoints, which hand out signed-in sessions to anyone.
- The server applies database migrations when it starts.
- **Behind a reverse proxy or load balancer**, the rate limits (`Auth/AuthRateLimits.cs`) would count
  every visitor as one address, the proxy's. Setting `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true` makes
  the server use the visitor's address from the proxy instead. Only do that when the server can't be
  reached except through the proxy, because otherwise anyone can fake the header.

## Client

The client is static files. Before publishing, create
`InkAndRealm.Client/wwwroot/appsettings.Production.json` (git ignores it):

```json
{ "ApiBaseAddress": "https://api.inkandrealm.com" }
```

Then publish as described in `README.md`. Without the file, the published client calls
`http://localhost:5072` and says so in the browser console. Create it before publishing, not after:
publishing also writes compressed copies, and those would keep the old value.

The host has to answer unknown paths such as `/explore` or `/view/{id}` with `index.html`, because the
client does its own routing.
