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
// Published builds need "ApiBaseAddress" in wwwroot/appsettings.Production.json (see DEPLOYMENT.md).
var apiBase = builder.Configuration["ApiBaseAddress"];
if (string.IsNullOrWhiteSpace(apiBase))
{
    apiBase = "http://localhost:5072";
    if (!builder.HostEnvironment.IsDevelopment())
    {
        Console.Error.WriteLine($"ApiBaseAddress is not set; using {apiBase}.");
    }
}
builder.Services.AddScoped<AuthTokenStore>();
builder.Services.AddScoped(sp => new HttpClient(new AuthHeaderHandler(sp.GetRequiredService<AuthTokenStore>()) { InnerHandler = new HttpClientHandler() })
{
    BaseAddress = new Uri(apiBase.EndsWith('/') ? apiBase : apiBase + "/")
});
builder.Services.AddScoped<UserState>();
builder.Services.AddScoped<MapsApi>();
builder.Services.AddScoped<GalleryThumbnails>();
builder.Services.AddScoped<AssetCatalog>();
builder.Services.AddScoped<AssetShelf>();

await builder.Build().RunAsync();