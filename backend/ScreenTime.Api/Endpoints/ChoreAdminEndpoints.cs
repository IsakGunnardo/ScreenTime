using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using ScreenTime.Api.Auth;
using ScreenTime.Api.Data;
using ScreenTime.Api.Domain;
using ScreenTime.Api.Services;

namespace ScreenTime.Api.Endpoints;

public record ChoreTemplateDto(Guid Id, string Title, string Emoji, string? Hint, int Minutes, int Xp, int Coins,
    bool RequiresPhoto, string? AiCheck, IReadOnlyList<Guid> ChildIds);

public record SaveChoreRequest(string Title, string Emoji, string? Hint, int Minutes, bool RequiresPhoto,
    string? AiCheck, List<Guid>? ChildIds);

public record ChoreSuggestion(string Category, string Title, string Emoji, int Minutes, bool RequiresPhoto,
    string? AiCheck, string? Hint);

/// <summary>Förälderns hantering av familjens uppdrag: egna uppdrag och färdiga förslag.</summary>
public static class ChoreAdminEndpoints
{
    private const int MaxChoresPerFamily = 60;

    /// <summary>XP och mynt följer skärmtiden, så att föräldern bara behöver välja minuter.</summary>
    public static (int Xp, int Coins) RewardsFor(int minutes) => (minutes * 5, minutes * 2);

    public static readonly ChoreSuggestion[] Suggestions =
    [
        // Kök
        new("Kök", "Duka bordet", "🍴", 5, false, null, "Tallrikar, glas och bestick till alla."),
        new("Kök", "Duka av bordet", "🧽", 5, true, "table_cleared", "Torka av bordet efteråt."),
        new("Kök", "Plocka ur diskmaskinen", "🍽️", 10, true, "dishwasher_empty", "Glöm inte bestickskorgen!"),
        new("Kök", "Plocka in i diskmaskinen", "🫧", 10, true, VerificationTemplates.General, "Skölj av tallrikarna först."),
        new("Kök", "Torka av köksbänken", "🧼", 5, true, VerificationTemplates.General, "Inga smulor kvar."),
        new("Kök", "Hjälpa till med middagen", "🥕", 15, false, null, "Skala, skära eller röra i grytan."),
        // Mitt rum
        new("Mitt rum", "Bädda sängen", "🛏️", 5, true, "bed_made", "Täcket slätt och kudden på plats."),
        new("Mitt rum", "Städa rummet", "🧸", 15, true, "room_tidy", "Inga saker på golvet."),
        new("Mitt rum", "Plocka undan leksaker", "🧩", 5, true, "toys_away", "Varje leksak på sin plats."),
        new("Mitt rum", "Städa skrivbordet", "📚", 10, true, "desk_tidy", "Pennor i burken, papper i högen."),
        new("Mitt rum", "Packa skolväskan", "🎒", 5, false, null, "Kolla schemat för i morgon."),
        // Tvätt
        new("Tvätt", "Sortera tvätten", "🧺", 10, true, VerificationTemplates.General, "Ljust, mörkt och färgat i olika högar."),
        new("Tvätt", "Vika tvätt", "👕", 15, true, "laundry_folded", "Prydliga högar."),
        new("Tvätt", "Lägga in kläder i garderoben", "👚", 10, true, VerificationTemplates.General, "Allt på sin plats."),
        // Hemmet
        new("Hemmet", "Dammsuga", "🧹", 15, true, "floor_clean", "Under soffbordet också."),
        new("Hemmet", "Torka av handfatet", "🚿", 5, true, "sink_clean", "Inga tandkrämsrester."),
        new("Hemmet", "Ställa skorna i ordning", "👟", 5, true, "shoes_tidy", "Parvis i hallen."),
        new("Hemmet", "Gå ut med soporna", "🗑️", 5, false, null, "Ny påse i hinken efteråt."),
        new("Hemmet", "Sortera återvinning", "♻️", 10, true, VerificationTemplates.General, "Papper, plast, metall och glas."),
        new("Hemmet", "Vattna blommorna", "🪴", 5, false, null, "Lagom med vatten."),
        // Ute
        new("Ute", "Kratta löv", "🍂", 20, true, VerificationTemplates.General, "Löven i säcken eller komposten."),
        new("Ute", "Skotta snö", "❄️", 20, true, VerificationTemplates.General, "Trappan och gången."),
        new("Ute", "Hämta posten", "📬", 5, false, null, null),
        // Husdjur
        new("Husdjur", "Mata husdjuret", "🐾", 5, false, null, "Mat och friskt vatten."),
        new("Husdjur", "Gå ut med hunden", "🐕", 20, false, null, null),
        // Skola
        new("Skola", "Göra läxorna", "✏️", 20, false, null, null),
        new("Skola", "Läsa en stund", "📖", 20, false, null, "Minst 20 minuter."),
    ];

    public static void MapChoreAdmin(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/family").RequireAuthorization("Parent");

        g.MapGet("/chore-suggestions", () => Suggestions);

        g.MapGet("/ai-checks", () => VerificationTemplates.Checks
            .Select(kv => new { key = kv.Key, label = kv.Value.Label }));

        g.MapGet("/chores", async (ClaimsPrincipal user, AppDb db) =>
        {
            var fid = user.FamilyId();
            var chores = await db.Chores.Where(c => c.FamilyId == fid && c.IsActive).ToListAsync();
            return chores.OrderBy(c => c.Minutes).ThenBy(c => c.Title).Select(ToDto);
        });

        g.MapPost("/chores", async (SaveChoreRequest req, ClaimsPrincipal user, AppDb db) =>
        {
            var fid = user.FamilyId();
            var error = await ValidateAsync(req, fid, db);
            if (error is not null) return Http.BadRequest(error);
            if (await db.Chores.CountAsync(c => c.FamilyId == fid && c.IsActive) >= MaxChoresPerFamily)
                return Http.BadRequest($"Max {MaxChoresPerFamily} uppdrag per familj");

            var chore = new Chore { FamilyId = fid, Title = "", Emoji = "" };
            Apply(chore, req);
            db.Chores.Add(chore);
            await db.SaveChangesAsync();
            return Results.Ok(ToDto(chore));
        });

        g.MapPut("/chores/{id:guid}", async (Guid id, SaveChoreRequest req, ClaimsPrincipal user, AppDb db) =>
        {
            var fid = user.FamilyId();
            var chore = await db.Chores.FirstOrDefaultAsync(c => c.Id == id && c.FamilyId == fid && c.IsActive);
            if (chore is null) return Results.NotFound();
            var error = await ValidateAsync(req, fid, db);
            if (error is not null) return Http.BadRequest(error);

            Apply(chore, req);
            await db.SaveChangesAsync();
            return Results.Ok(ToDto(chore));
        });

        // Arkiverar: historik och saldo pekar fortfarande på uppdraget. Ej påbörjade uppdrag försvinner hos barnen.
        g.MapDelete("/chores/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDb db) =>
        {
            var fid = user.FamilyId();
            var chore = await db.Chores.FirstOrDefaultAsync(c => c.Id == id && c.FamilyId == fid && c.IsActive);
            if (chore is null) return Results.NotFound();
            chore.IsActive = false;
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static void Apply(Chore chore, SaveChoreRequest req)
    {
        chore.Title = req.Title.Trim();
        chore.Emoji = req.Emoji.Trim();
        chore.Hint = string.IsNullOrWhiteSpace(req.Hint) ? null : req.Hint.Trim();
        chore.Minutes = req.Minutes;
        (chore.Xp, chore.Coins) = RewardsFor(req.Minutes);
        chore.RequiresPhoto = req.RequiresPhoto;
        // AI-kollen tittar på fotot, så den kräver foto.
        chore.AiCheckKey = req.RequiresPhoto && !string.IsNullOrWhiteSpace(req.AiCheck) ? req.AiCheck : null;
        chore.ChildIds = req.ChildIds?.Distinct().ToList() ?? [];
    }

    private static async Task<string?> ValidateAsync(SaveChoreRequest req, Guid familyId, AppDb db)
    {
        var title = req.Title?.Trim() ?? "";
        if (title.Length is < 1 or > 60) return "Skriv vad uppdraget heter (max 60 tecken)";
        if (string.IsNullOrWhiteSpace(req.Emoji) || req.Emoji.Trim().Length > 16) return "Välj en symbol";
        if (req.Hint is { Length: > 140 }) return "Tipset får vara max 140 tecken";
        if (req.Minutes is < 1 or > 120) return "Skärmtiden ska vara mellan 1 och 120 minuter";
        if (!string.IsNullOrWhiteSpace(req.AiCheck) && !VerificationTemplates.Checks.ContainsKey(req.AiCheck))
            return "Okänd AI-koll";
        if (req.ChildIds is { Count: > 0 })
        {
            var family = await db.Children.Where(c => c.FamilyId == familyId).Select(c => c.Id).ToListAsync();
            if (req.ChildIds.Any(id => !family.Contains(id))) return "Ett av barnen finns inte i familjen";
        }
        return null;
    }

    private static ChoreTemplateDto ToDto(Chore c) =>
        new(c.Id, c.Title, c.Emoji, c.Hint, c.Minutes, c.Xp, c.Coins, c.RequiresPhoto, c.AiCheckKey, c.ChildIds);
}
