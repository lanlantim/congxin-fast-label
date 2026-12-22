using System.Text.Json;

namespace WebLabel;

public sealed record UserRecord
{
    public long Id { get; init; }
    public string Username { get; init; } = "";
    public string DisplayName { get; init; } = "";
    public string Role { get; init; } = "";
    public string Status { get; init; } = "";
    public bool MustChangePassword { get; init; }
    public string CreatedAt { get; init; } = "";
    public string? LastLoginAt { get; init; }
}

public sealed record TemplateSummary
{
    public long Id { get; init; }
    public string Name { get; init; } = "";
    public double WidthMm { get; init; }
    public double HeightMm { get; init; }
    public string Visibility { get; init; } = "";
    public long OwnerUserId { get; init; }
    public string OwnerName { get; init; } = "";
    public int Version { get; init; }
    public long? DefaultPrinterProfileId { get; init; }
    public string UpdatedAt { get; init; } = "";
    public string? PreviewDataUrl { get; init; }
    public bool Locked { get; init; }
    public long? GroupId { get; init; }
    public string? GroupName { get; init; }
}

public sealed record TemplateRecord
{
    public long Id { get; init; }
    public string Name { get; init; } = "";
    public double WidthMm { get; init; }
    public double HeightMm { get; init; }
    public string Visibility { get; init; } = "";
    public long OwnerUserId { get; init; }
    public string OwnerName { get; init; } = "";
    public int Version { get; init; }
    public long? DefaultPrinterProfileId { get; init; }
    public string ContentJson { get; init; } = "";
    public string? PreviewDataUrl { get; init; }
    public string CreatedAt { get; init; } = "";
    public string UpdatedAt { get; init; } = "";
    public bool Locked { get; init; }
    public long? GroupId { get; init; }
    public string? GroupName { get; init; }
}

public sealed record PrinterProfile
{
    public long Id { get; init; }
    public string Name { get; init; } = "";
    public string PrinterName { get; init; } = "";
    public string PaperName { get; init; } = "";
    public string ScaleMode { get; init; } = "";
    public string Orientation { get; init; } = "";
    public bool Centered { get; init; }
    public bool Monochrome { get; init; }
    public int DefaultCopies { get; init; }
    public string ExtraSettings { get; init; } = "";
    public bool Enabled { get; init; }
    public string UpdatedAt { get; init; } = "";
}

public sealed record PrintJob
{
    public long Id { get; init; }
    public long? TemplateId { get; init; }
    public long PrinterProfileId { get; init; }
    public long UserId { get; init; }
    public int Copies { get; init; }
    public string PdfPath { get; init; } = "";
    public string Status { get; init; } = "";
    public int? ExitCode { get; init; }
    public string? Error { get; init; }
    public string CreatedAt { get; init; } = "";
    public string? CompletedAt { get; init; }
}

public sealed record PrintJobView
{
    public long Id { get; init; }
    public string? TemplateName { get; init; }
    public string PrinterName { get; init; } = "";
    public string UserName { get; init; } = "";
    public int Copies { get; init; }
    public string Status { get; init; } = "";
    public int? ExitCode { get; init; }
    public string? Error { get; init; }
    public string CreatedAt { get; init; } = "";
    public string? CompletedAt { get; init; }
}

public sealed record LoginRequest(string Username, string Password);
public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
public sealed record SaveTemplateRequest(string Name, double WidthMm, double HeightMm, string Visibility, int Version, JsonElement Content, string? PreviewDataUrl, long? DefaultPrinterProfileId);
public sealed record CopyTemplateRequest(string? Name, string? Visibility);
// Dapper materializes this type from SQLite rows.  A parameterless, settable
// model is used here because SQLite can return NULL for parent_id and Dapper's
// constructor binding cannot reliably match nullable positional parameters.
public sealed class TemplateGroup
{
    public long Id { get; set; }
    public string Name { get; set; } = "";
    public long? ParentId { get; set; }
    public int SortOrder { get; set; }
}
public sealed record SaveTemplateGroupRequest(string Name, long? ParentId);
public sealed record MoveTemplateGroupRequest(long? GroupId);
public sealed record SavePrinterProfileRequest(string Name, string PrinterName, string PaperName, string ScaleMode, string Orientation, bool Centered, bool Monochrome, int DefaultCopies, string ExtraSettings, bool Enabled);
public sealed class IntegrationClient
{
    public long Id { get; set; }
    public string Name { get; set; } = "";
    public bool Enabled { get; set; }
    public long CreatedByUserId { get; set; }
    public string CreatedAt { get; set; } = "";
}
public sealed class WarehousePrintRoute
{
    public long Id { get; set; }
    public string ChannelCode { get; set; } = "";
    public string WarehouseCode { get; set; } = "";
    public long TemplateId { get; set; }
    public long PrinterProfileId { get; set; }
    public bool Enabled { get; set; }
    public string CreatedAt { get; set; } = "";
}
public sealed record SaveWarehousePrintRouteRequest(long? Id, string ChannelCode, string? WarehouseCode, long TemplateId, long PrinterProfileId);
public sealed record CreateIntegrationClientRequest(string Name);
public sealed record IntegrationPrintRequest(string? PrintChannelCode, long? TemplateId, string? WarehouseCode, int? Copies, JsonElement Data, string? IdempotencyKey = null);
public sealed record UpdateUserRequest(string Role, string Status);
public sealed record CreateLocalUserRequest(string Username, string DisplayName, string Password, string Role);
public sealed record SessionUser(long Id, string Username, string DisplayName, string Role, bool MustChangePassword);
public sealed record SetupRequest(string Password);

public sealed class ConflictException(string message) : Exception(message);
