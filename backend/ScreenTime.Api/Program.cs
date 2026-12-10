using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpOverrides;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using ScreenTime.Api.Auth;
using ScreenTime.Api.Data;
using ScreenTime.Api.Domain;
using ScreenTime.Api.Endpoints;
using ScreenTime.Api.Services;

var builder = WebApplication.CreateBuilder(args);

// ---------- Data ----------
builder.Services.AddDbContext<AppDb>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Default") ?? "Data Source=data/screentime.db"));

// ---------- AI-verifiering ----------
var aiOptions = builder.Configuration.GetSection("Anthropic").Get<AnthropicOptions>() ?? new AnthropicOptions();
aiOptions.ApiKey ??= Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY");
builder.Services.AddSingleton(aiOptions);
builder.Services.AddHttpClient<PhotoVerificationService>(c => c.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<PhotoStore>();
builder.Services.AddHostedService<PhotoCleanupService>();

// ---------- Inloggning ----------
var keys = KeyRing.Load(builder.Configuration, builder.Environment.ContentRootPath);
builder.Services.AddSingleton(keys);
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<PhotoUrlSigner>();
builder.Services.AddSingleton<IPasswordHasher<Parent>, PasswordHasher<Parent>>();
builder.Services.AddSingleton<IPasswordHasher<Child>, PasswordHasher<Child>>();

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false; // behåll "sub", "role", "fid" som de är
        o.TokenValidationParameters = keys.ValidationParameters();
    });
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("Parent", p => p.RequireRole(Roles.Parent))
    .AddPolicy("Child", p => p.RequireRole(Roles.Child));

// Skydd mot gissning av lösenord/PIN: max 10 inloggningsförsök per minut och IP.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

// ---------- HTTP ----------
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();

Directory.CreateDirectory(Path.Combine(app.Environment.ContentRootPath, "data"));
using (var scope = app.Services.CreateScope())
{
    // Dev: byt till migrations innan produktion. Ändras modellen: radera data/screentime.db.
    var db = scope.ServiceProvider.GetRequiredService<AppDb>();
    db.Database.EnsureCreated();
    SchemaUpgrade.Run(db);
}

// Bakom Caddy/nginx på servern: lita på X-Forwarded-For så att rate limiting ser klientens riktiga IP.
// Sätts bara på servern (TRUST_PROXY=true), där containern bara nås via proxyn på 127.0.0.1.
if (builder.Configuration.GetValue<bool>("TRUST_PROXY"))
{
    var fwd = new ForwardedHeadersOptions
    {
        ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    };
    fwd.KnownIPNetworks.Clear(); // proxyn ansluter via Dockers interna nät, vars adress inte är känd i förväg
    fwd.KnownProxies.Clear();
    app.UseForwardedHeaders(fwd);
}

// Webbversionen av appen (Expo-exporten) ligger i wwwroot och serveras från samma adress som API:t.
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        // Filer under _expo/ har hash i namnet och kan cachas länge; index.html ska alltid hämtas på nytt.
        var path = ctx.Context.Request.Path.Value ?? "";
        ctx.Context.Response.Headers.CacheControl = path.StartsWith("/_expo/")
            ? "public, max-age=31536000, immutable"
            : "no-cache";
    },
});

app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/healthz", () => Results.Ok("ok"));

var api = app.MapGroup("/api");
api.MapGet("/config", (PhotoVerificationService verifier) => new { aiEnabled = verifier.IsConfigured });
api.MapAuth();
api.MapFamily();
api.MapChores();
api.MapChoreAdmin();
api.MapFallback(() => Results.NotFound()); // okända /api-vägar ska inte få appens index.html

// Alla andra vägar (t.ex. /parent/family vid omladdning) går till webbappen, som sköter routingen själv.
if (File.Exists(Path.Combine(app.Environment.WebRootPath ?? "", "index.html")))
{
    app.MapFallbackToFile("index.html");
}

app.Run();
