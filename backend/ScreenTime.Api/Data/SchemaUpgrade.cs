using Microsoft.EntityFrameworkCore;

namespace ScreenTime.Api.Data;

/// <summary>
/// Lägger till nya kolumner i en befintlig databas utan att radera data.
/// EnsureCreated skapar bara nya databaser; den här körs efteråt och är säker att köra varje start.
/// Byts mot EF-migrations när modellen börjar ändras oftare.
/// </summary>
public static class SchemaUpgrade
{
    private static readonly (string Table, string Column, string Definition)[] Columns =
    [
        ("Chores", "IsActive", "INTEGER NOT NULL DEFAULT 1"),
        ("Chores", "ChildIds", "TEXT NOT NULL DEFAULT '[]'"),
    ];

    public static void Run(AppDb db)
    {
        var conn = db.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen) conn.Open();
        try
        {
            foreach (var (table, column, definition) in Columns)
            {
                using var check = conn.CreateCommand();
                check.CommandText = "SELECT COUNT(*) FROM pragma_table_info($table) WHERE name = $column";
                AddParam(check, "$table", table);
                AddParam(check, "$column", column);
                if (Convert.ToInt32(check.ExecuteScalar()) > 0) continue;

                using var alter = conn.CreateCommand();
                // Tabell/kolumn kommer från listan ovan, aldrig från användaren.
                alter.CommandText = $"ALTER TABLE \"{table}\" ADD COLUMN \"{column}\" {definition}";
                alter.ExecuteNonQuery();
            }
        }
        finally
        {
            if (!wasOpen) conn.Close();
        }
    }

    private static void AddParam(System.Data.Common.DbCommand cmd, string name, object value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value;
        cmd.Parameters.Add(p);
    }
}
