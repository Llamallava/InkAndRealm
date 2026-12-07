using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using InkAndRealm.Client;
using InkAndRealm.Client.Assets;
using InkAndRealm.Client.Services;
using InkAndRealm.Client.State;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#app");
builder.RootComponents.Add<HeadOutlet>("head::after");

// The API server. Every request carries the session token (AuthHeaderHandler); a 401 signs out.
var apiBase = builder.Configuration["ApiBaseAddress"] ?? "http://localhost:5072";
builder.Services.AddScoped<AuthTokenStore>();
builder.Services.AddScoped(sp => new HttpClient(new AuthHeaderHandler(sp.GetRequiredService<AuthTokenStore>()) { InnerHandler = new HttpClientHandler() })
{
    BaseAddress = new Uri(apiBase.EndsWith('/') ? apiBase : apiBase + "/")
});
builder.Services.AddScoped<UserState>();
builder.Services.AddScoped<MapsApi>();
builder.Services.AddScoped<AssetCatalog>();
builder.Services.AddScoped<AssetShelf>();

await builder.Build().RunAsync();