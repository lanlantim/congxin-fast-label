using Dapper;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace WebLabel.Data;

public sealed class AppDatabase(IConfiguration configuration, IWebHostEnvironment environment, ILogger<AppDatabase> logger)
{
    private readonly string _dataDirectory = ResolvePath(environment.ContentRootPath, configuration["DataDirectory"] ?? "data");
    private readonly PasswordHasher<string> _passwordHasher = new();

    public string DataDirectory => _dataDirectory;
    public string ConnectionString => new SqliteConnectionStringBuilder { DataSource = Path.Combine(_dataDirectory, "congxin-fast-label.db"), ForeignKeys = true }.ToString();

    public SqliteConnection OpenConnection()
    {
        var connection = new SqliteConnection(ConnectionString);
        connection.Open();
        return connection;
    }

    public async Task InitializeAsync()
    {
        Directory.CreateDirectory(_dataDirectory);
        Directory.CreateDirectory(Path.Combine(_dataDirectory, "assets"));
        Directory.CreateDirectory(Path.Combine(_dataDirectory, "imports"));
        Directory.CreateDirectory(Path.Combine(_dataDirectory, "print-jobs"));
        Directory.CreateDirectory(Path.Combine(_dataDirectory, "pdf-previews"));

        await using var db = OpenConnection();
        await db.ExecuteAsync("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
        await db.ExecuteAsync("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('admin','user')),
                status TEXT NOT NULL CHECK(status IN ('active','disabled')),
                must_change_password INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                last_login_at TEXT NULL
            );
            CREATE TABLE IF NOT EXISTS templates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                width_mm REAL NOT NULL,
                height_mm REAL NOT NULL,
                visibility TEXT NOT NULL CHECK(visibility IN ('shared','private')),
                owner_user_id INTEGER NOT NULL REFERENCES users(id),
                source_template_id INTEGER NULL REFERENCES templates(id),
                version INTEGER NOT NULL DEFAULT 1,
                content_json TEXT NOT NULL,
                preview_data_url TEXT NULL,
                default_printer_profile_id INTEGER NULL REFERENCES printer_profiles(id),
                is_deleted INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS template_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL COLLATE NOCASE UNIQUE,
                parent_id INTEGER NULL REFERENCES template_groups(id),
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_templates_visibility_owner ON templates(is_deleted, visibility, owner_user_id);
            CREATE TABLE IF NOT EXISTS template_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                template_id INTEGER NOT NULL REFERENCES templates(id),
                version INTEGER NOT NULL,
                content_json TEXT NOT NULL,
                saved_by_user_id INTEGER NOT NULL REFERENCES users(id),
                saved_at TEXT NOT NULL,
                UNIQUE(template_id, version)
            );
            CREATE TABLE IF NOT EXISTS printer_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                printer_name TEXT NOT NULL,
                paper_name TEXT NOT NULL,
                scale_mode TEXT NOT NULL,
                orientation TEXT NOT NULL,
                centered INTEGER NOT NULL,
                monochrome INTEGER NOT NULL,
                default_copies INTEGER NOT NULL,
                extra_settings TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                is_deleted INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS print_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                template_id INTEGER NULL REFERENCES templates(id),
                printer_profile_id INTEGER NOT NULL REFERENCES printer_profiles(id),
                user_id INTEGER NOT NULL REFERENCES users(id),
                copies INTEGER NOT NULL,
                pdf_path TEXT NOT NULL,
                status TEXT NOT NULL,
                exit_code INTEGER NULL,
                error TEXT NULL,
                created_at TEXT NOT NULL,
                completed_at TEXT NULL
            );
            CREATE TABLE IF NOT EXISTS pdf_assets (
                id TEXT PRIMARY KEY,
                owner_user_id INTEGER NOT NULL REFERENCES users(id),
                file_name TEXT NOT NULL,
                byte_length INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pdf_assets_owner_created ON pdf_assets(owner_user_id, created_at);
            CREATE TABLE IF NOT EXISTS integration_clients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL COLLATE NOCASE UNIQUE,
                api_key_hash TEXT NOT NULL UNIQUE,
                created_by_user_id INTEGER NOT NULL REFERENCES users(id),
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS warehouse_print_routes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel_code TEXT NULL COLLATE NOCASE,
                warehouse_code TEXT NOT NULL COLLATE NOCASE,
                template_id INTEGER NOT NULL REFERENCES templates(id),
                printer_profile_id INTEGER NOT NULL REFERENCES printer_profiles(id),
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                UNIQUE(warehouse_code, template_id)
            );
            """);

        var templateColumns = await db.QueryAsync<string>("SELECT name FROM pragma_table_info('templates')");
        if (!templateColumns.Contains("default_printer_profile_id", StringComparer.OrdinalIgnoreCase))
            await db.ExecuteAsync("ALTER TABLE templates ADD COLUMN default_printer_profile_id INTEGER NULL REFERENCES printer_profiles(id)");
        if (!templateColumns.Contains("locked", StringComparer.OrdinalIgnoreCase)) await db.ExecuteAsync("ALTER TABLE templates ADD COLUMN locked INTEGER NOT NULL DEFAULT 0");
        if (!templateColumns.Contains("group_id", StringComparer.OrdinalIgnoreCase)) await db.ExecuteAsync("ALTER TABLE templates ADD COLUMN group_id INTEGER NULL REFERENCES template_groups(id)");
        var printerColumns = await db.QueryAsync<string>("SELECT name FROM pragma_table_info('printer_profiles')");
        if (!printerColumns.Contains("is_deleted", StringComparer.OrdinalIgnoreCase))
            await db.ExecuteAsync("ALTER TABLE printer_profiles ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0");
        var routeColumns = await db.QueryAsync<string>("SELECT name FROM pragma_table_info('warehouse_print_routes')");
        if (!routeColumns.Contains("channel_code", StringComparer.OrdinalIgnoreCase))
            await db.ExecuteAsync("ALTER TABLE warehouse_print_routes ADD COLUMN channel_code TEXT NULL COLLATE NOCASE");
        var routeSql = await db.ExecuteScalarAsync<string?>("SELECT sql FROM sqlite_master WHERE type='table' AND name='warehouse_print_routes'");
        if (routeSql?.Contains("UNIQUE(warehouse_code, template_id)", StringComparison.OrdinalIgnoreCase) == true || routeSql?.Contains("UNIQUE (warehouse_code, template_id)", StringComparison.OrdinalIgnoreCase) == true)
        {
            await db.ExecuteAsync("""
                CREATE TABLE warehouse_print_routes_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    channel_code TEXT NULL COLLATE NOCASE,
                    warehouse_code TEXT NOT NULL COLLATE NOCASE,
                    template_id INTEGER NOT NULL REFERENCES templates(id),
                    printer_profile_id INTEGER NOT NULL REFERENCES printer_profiles(id),
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );
                INSERT INTO warehouse_print_routes_new(id,channel_code,warehouse_code,template_id,printer_profile_id,enabled,created_at)
                    SELECT id,channel_code,warehouse_code,template_id,printer_profile_id,enabled,created_at FROM warehouse_print_routes;
                DROP TABLE warehouse_print_routes;
                ALTER TABLE warehouse_print_routes_new RENAME TO warehouse_print_routes;
                """);
        }
        await db.ExecuteAsync("CREATE UNIQUE INDEX IF NOT EXISTS ux_warehouse_print_routes_channel_code ON warehouse_print_routes(channel_code) WHERE channel_code IS NOT NULL");
        await db.ExecuteAsync("UPDATE warehouse_print_routes SET channel_code=warehouse_code || '_' || template_id WHERE channel_code IS NULL");
    }

    public async Task<bool> RequiresSetupAsync()
    {
        await using var db = OpenConnection();
        return !await db.ExecuteScalarAsync<bool>("SELECT EXISTS (SELECT 1 FROM users)");
    }

    public async Task<UserRecord> SetupAdministratorAsync(string password)
    {
        ValidatePassword(password);
        const string username = "admin";
        const string displayName = "内置管理员";
        var hash = _passwordHasher.HashPassword(username, password);
        var now = UtcNow();
        await using var db = OpenConnection();
        var id = await db.ExecuteScalarAsync<long?>("""
            INSERT INTO users(username, display_name, password_hash, role, status, created_at, last_login_at)
            SELECT @username, @displayName, @hash, 'admin', 'active', @now, @now
            WHERE NOT EXISTS (SELECT 1 FROM users)
            RETURNING id;
            """, new { username, displayName, hash, now });
        if (id is null) throw new ConflictException("管理员已初始化，请直接登录");
        return new UserRecord { Id = id.Value, Username = username, DisplayName = displayName, Role = "admin", Status = "active", CreatedAt = now, LastLoginAt = now };
    }

    private static void ValidatePassword(string password)
    {
        if (string.IsNullOrWhiteSpace(password) || password.Length < 6) throw new ArgumentException("密码至少需要 6 个字符");
    }

    public async Task<(UserRecord User, string PasswordHash)?> FindUserForLoginAsync(string username)
    {
        await using var db = OpenConnection();
        var row = await db.QuerySingleOrDefaultAsync<LoginUserRow>("""
            SELECT id Id, username Username, display_name DisplayName, role Role, status Status,
                   must_change_password MustChangePassword, created_at CreatedAt,
                   last_login_at LastLoginAt, password_hash PasswordHash
            FROM users WHERE username=@username AND status='active'
            """, new { username });
        return row is null ? null : (new UserRecord { Id = row.Id, Username = row.Username, DisplayName = row.DisplayName, Role = row.Role, Status = row.Status, MustChangePassword = row.MustChangePassword, CreatedAt = row.CreatedAt, LastLoginAt = row.LastLoginAt }, row.PasswordHash);
    }

    public bool VerifyPassword(string username, string hash, string password) =>
        _passwordHasher.VerifyHashedPassword(username, hash, password) != PasswordVerificationResult.Failed;

    public async Task TouchLoginAsync(long userId)
    {
        await using var db = OpenConnection();
        await db.ExecuteAsync("UPDATE users SET last_login_at=@now WHERE id=@userId", new { userId, now = UtcNow() });
    }

    public async Task ChangePasswordAsync(long userId, string currentPassword, string newPassword)
    {
        await using var db = OpenConnection();
        var row = await db.QuerySingleOrDefaultAsync<PasswordRow>("SELECT username Username, password_hash PasswordHash FROM users WHERE id=@userId AND status='active'", new { userId });
        if (row is null || !VerifyPassword(row.Username, row.PasswordHash, currentPassword))
            throw new UnauthorizedAccessException("当前密码不正确");
        ValidatePassword(newPassword);
        var hash = _passwordHasher.HashPassword(row.Username, newPassword);
        await db.ExecuteAsync("UPDATE users SET password_hash=@hash, must_change_password=0 WHERE id=@userId", new { hash, userId });
    }

    public async Task<IEnumerable<TemplateSummary>> GetTemplatesAsync(SessionUser user)
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<TemplateSummary>("""
            SELECT t.id Id, t.name Name, t.width_mm WidthMm, t.height_mm HeightMm, t.visibility Visibility,
                   t.owner_user_id OwnerUserId, u.display_name OwnerName, t.version Version, t.updated_at UpdatedAt,
                   t.preview_data_url PreviewDataUrl, t.default_printer_profile_id DefaultPrinterProfileId, t.locked Locked,
                   t.group_id GroupId, g.name GroupName
            FROM templates t JOIN users u ON u.id=t.owner_user_id
            LEFT JOIN template_groups g ON g.id=t.group_id
            WHERE t.is_deleted=0 AND (@isAdmin=1 OR t.visibility='shared' OR t.owner_user_id=@userId)
            ORDER BY t.updated_at DESC
            """, new { isAdmin = user.Role == "admin", userId = user.Id });
    }

    public async Task<TemplateRecord?> GetTemplateAsync(long id, SessionUser user)
    {
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<TemplateRecord>("""
            SELECT t.id Id, t.name Name, t.width_mm WidthMm, t.height_mm HeightMm, t.visibility Visibility,
                   t.owner_user_id OwnerUserId, u.display_name OwnerName, t.version Version, t.content_json ContentJson,
                   t.preview_data_url PreviewDataUrl, t.default_printer_profile_id DefaultPrinterProfileId, t.created_at CreatedAt, t.updated_at UpdatedAt,
                   t.locked Locked, t.group_id GroupId, g.name GroupName
            FROM templates t JOIN users u ON u.id=t.owner_user_id
            LEFT JOIN template_groups g ON g.id=t.group_id
            WHERE t.id=@id AND t.is_deleted=0 AND (@isAdmin=1 OR t.visibility='shared' OR t.owner_user_id=@userId)
            """, new { id, isAdmin = user.Role == "admin", userId = user.Id });
    }

    public async Task<TemplateRecord> CreateTemplateAsync(SaveTemplateRequest request, SessionUser user, bool requirePrinter = true)
    {
        ValidateTemplate(request);
        await using var db = OpenConnection();
        await ValidateTemplatePrinterAsync(db, request.DefaultPrinterProfileId, required: requirePrinter);
        var now = UtcNow();
        var json = request.Content.GetRawText();
        var id = await db.ExecuteScalarAsync<long>("""
            INSERT INTO templates(name,width_mm,height_mm,visibility,owner_user_id,version,content_json,preview_data_url,default_printer_profile_id,created_at,updated_at)
            VALUES(@Name,@WidthMm,@HeightMm,@Visibility,@owner,1,@json,@PreviewDataUrl,@DefaultPrinterProfileId,@now,@now);
            SELECT last_insert_rowid();
            """, new { request.Name, request.WidthMm, request.HeightMm, request.Visibility, owner = user.Id, json, request.PreviewDataUrl, request.DefaultPrinterProfileId, now });
        await db.ExecuteAsync("INSERT INTO template_versions(template_id,version,content_json,saved_by_user_id,saved_at) VALUES(@id,1,@json,@userId,@now)", new { id, json, userId = user.Id, now });
        return (await GetTemplateAsync(id, user))!;
    }

    public async Task<TemplateRecord> UpdateTemplateAsync(long id, SaveTemplateRequest request, SessionUser user)
    {
        ValidateTemplate(request);
        await using var db = OpenConnection();
        await ValidateTemplatePrinterAsync(db, request.DefaultPrinterProfileId, required: true);
        var current = await db.QuerySingleOrDefaultAsync<TemplateAccessRow>("SELECT owner_user_id OwnerUserId, visibility Visibility, version Version, locked Locked FROM templates WHERE id=@id AND is_deleted=0", new { id });
        if (current is null) throw new KeyNotFoundException();
        if (user.Role != "admin" && current.OwnerUserId != user.Id) throw new UnauthorizedAccessException("只有模板创建者或管理员可以编辑模板");
        if (user.Role != "admin" && current.Locked) throw new UnauthorizedAccessException("模板已锁定，只有创建者或管理员可以编辑");
        if (current.Version != request.Version) throw new ConflictException("模板已被其他用户更新，请重新载入或另存为");
        var newVersion = current.Version + 1;
        var now = UtcNow();
        var json = request.Content.GetRawText();
        var changed = await db.ExecuteAsync("""
            UPDATE templates SET name=@Name,width_mm=@WidthMm,height_mm=@HeightMm,visibility=@Visibility,
                version=@newVersion,content_json=@json,preview_data_url=@PreviewDataUrl,default_printer_profile_id=@DefaultPrinterProfileId,updated_at=@now
            WHERE id=@id AND version=@Version
            """, new { request.Name, request.WidthMm, request.HeightMm, request.Visibility, newVersion, json, request.PreviewDataUrl, request.DefaultPrinterProfileId, now, id, request.Version });
        if (changed == 0) throw new ConflictException("模板已被其他用户更新，请重新载入或另存为");
        await db.ExecuteAsync("INSERT INTO template_versions(template_id,version,content_json,saved_by_user_id,saved_at) VALUES(@id,@newVersion,@json,@userId,@now)", new { id, newVersion, json, userId = user.Id, now });
        return (await GetTemplateAsync(id, user))!;
    }

    public async Task<TemplateRecord> CopyTemplateAsync(long id, CopyTemplateRequest request, SessionUser user)
    {
        var source = await GetTemplateAsync(id, user) ?? throw new KeyNotFoundException();
        using var doc = JsonDocument.Parse(source.ContentJson);
        var save = new SaveTemplateRequest(request.Name?.Trim() is { Length: > 0 } n ? n : source.Name + " - 副本", source.WidthMm, source.HeightMm,
            request.Visibility is "private" ? "private" : "shared", 0, doc.RootElement.Clone(), source.PreviewDataUrl, source.DefaultPrinterProfileId);
        var copy = await CreateTemplateAsync(save, user, requirePrinter: false);

        // A copied template should remain in the same group as its source.  The
        // normal create request intentionally has no group field, so apply the
        // inherited group (and provenance) immediately after creating the copy.
        await using var db = OpenConnection();
        await db.ExecuteAsync("UPDATE templates SET group_id=@GroupId,source_template_id=@SourceId WHERE id=@CopyId", new
        {
            GroupId = source.GroupId,
            SourceId = source.Id,
            CopyId = copy.Id
        });
        return (await GetTemplateAsync(copy.Id, user))!;
    }

    public async Task DeleteTemplateAsync(long id, SessionUser user)
    {
        await using var db = OpenConnection();
        var changed = await db.ExecuteAsync("UPDATE templates SET is_deleted=1,updated_at=@now WHERE id=@id AND (@isAdmin=1 OR owner_user_id=@userId)", new { id, now = UtcNow(), isAdmin = user.Role == "admin", userId = user.Id });
        if (changed == 0) throw new UnauthorizedAccessException("只有模板所有者或管理员可以删除模板");
    }

    public async Task SetTemplateLockedAsync(long id, bool locked, SessionUser user)
    {
        await using var db = OpenConnection();
        var changed = await db.ExecuteAsync("UPDATE templates SET locked=@locked,updated_at=@now WHERE id=@id AND is_deleted=0 AND (@isAdmin=1 OR owner_user_id=@userId)", new { id, locked, now = UtcNow(), isAdmin = user.Role == "admin", userId = user.Id });
        if (changed == 0) throw new UnauthorizedAccessException("只有模板创建者或管理员可以锁定模板");
    }

    public async Task<IEnumerable<TemplateGroup>> GetTemplateGroupsAsync()
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<TemplateGroup>("SELECT id Id,name Name,parent_id ParentId,sort_order SortOrder FROM template_groups ORDER BY sort_order,name");
    }

    public async Task<long> CreateTemplateGroupAsync(SaveTemplateGroupRequest request)
    {
        var name = request.Name.Trim(); if (name.Length is < 1 or > 80) throw new ArgumentException("分组名称必须为 1 到 80 个字符");
        await using var db = OpenConnection();
        if (request.ParentId is not null)
        {
            var parent = await db.QuerySingleOrDefaultAsync<long?>("SELECT parent_id FROM template_groups WHERE id=@id", new { id = request.ParentId });
            if (parent is null && !await db.QuerySingleOrDefaultAsync<bool>("SELECT EXISTS(SELECT 1 FROM template_groups WHERE id=@id)", new { id = request.ParentId })) throw new ArgumentException("上级分组不存在");
            if (parent is not null) throw new ArgumentException("分组最多支持两级");
        }
        return await db.ExecuteScalarAsync<long>("INSERT INTO template_groups(name,parent_id,sort_order,created_at) VALUES(@name,@parentId,(SELECT COALESCE(MAX(sort_order),0)+1 FROM template_groups WHERE parent_id IS @parentId),@now); SELECT last_insert_rowid();", new { name, parentId = request.ParentId, now = UtcNow() });
    }

    public async Task DeleteTemplateGroupAsync(long id)
    {
        await using var db = OpenConnection(); await using var tx = await db.BeginTransactionAsync();
        await db.ExecuteAsync("UPDATE templates SET group_id=NULL WHERE group_id=@id", new { id }, tx);
        await db.ExecuteAsync("UPDATE templates SET group_id=NULL WHERE group_id IN (SELECT id FROM template_groups WHERE parent_id=@id)", new { id }, tx);
        await db.ExecuteAsync("DELETE FROM template_groups WHERE parent_id=@id", new { id }, tx);
        await db.ExecuteAsync("DELETE FROM template_groups WHERE id=@id", new { id }, tx); await tx.CommitAsync();
    }

    public async Task MoveTemplateToGroupAsync(long id, long? groupId, SessionUser user)
    {
        await using var db = OpenConnection();
        if (groupId is not null && await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM template_groups WHERE id=@groupId", new { groupId }) is null) throw new ArgumentException("分组不存在");
        var changed = await db.ExecuteAsync("UPDATE templates SET group_id=@groupId,updated_at=@now WHERE id=@id AND is_deleted=0 AND (@isAdmin=1 OR owner_user_id=@userId)", new { id, groupId, now = UtcNow(), isAdmin = user.Role == "admin", userId = user.Id });
        if (changed == 0) throw new UnauthorizedAccessException("只有模板创建者或管理员可以移动模板");
    }

    public async Task<IEnumerable<PrinterProfile>> GetPrinterProfilesAsync(bool includeDisabled)
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<PrinterProfile>("""
            SELECT id Id,name Name,printer_name PrinterName,paper_name PaperName,scale_mode ScaleMode,
                   orientation Orientation,centered Centered,monochrome Monochrome,default_copies DefaultCopies,
                   extra_settings ExtraSettings,enabled Enabled,updated_at UpdatedAt
            FROM printer_profiles WHERE is_deleted=0 AND (@includeDisabled=1 OR enabled=1) ORDER BY name
            """, new { includeDisabled });
    }

    public async Task<long> SavePrinterProfileAsync(long? id, SavePrinterProfileRequest request)
    {
        ValidatePrinter(request);
        await using var db = OpenConnection();
        var now = UtcNow();
        if (id is null)
            return await db.ExecuteScalarAsync<long>("""
                INSERT INTO printer_profiles(name,printer_name,paper_name,scale_mode,orientation,centered,monochrome,default_copies,extra_settings,enabled,updated_at)
                VALUES(@Name,@PrinterName,@PaperName,@ScaleMode,@Orientation,@Centered,@Monochrome,@DefaultCopies,@ExtraSettings,@Enabled,@now);
                SELECT last_insert_rowid();
                """, new { request.Name, request.PrinterName, request.PaperName, request.ScaleMode, request.Orientation, request.Centered, request.Monochrome, request.DefaultCopies, request.ExtraSettings, request.Enabled, now });
        await db.ExecuteAsync("""
            UPDATE printer_profiles SET name=@Name,printer_name=@PrinterName,paper_name=@PaperName,scale_mode=@ScaleMode,
                orientation=@Orientation,centered=@Centered,monochrome=@Monochrome,default_copies=@DefaultCopies,
                extra_settings=@ExtraSettings,enabled=@Enabled,updated_at=@now WHERE id=@id AND is_deleted=0
            """, new { request.Name, request.PrinterName, request.PaperName, request.ScaleMode, request.Orientation, request.Centered, request.Monochrome, request.DefaultCopies, request.ExtraSettings, request.Enabled, now, id });
        return id.Value;
    }

    public async Task DeletePrinterProfileAsync(long id)
    {
        await using var db = OpenConnection();
        await using var transaction = await db.BeginTransactionAsync();
        await db.ExecuteAsync("UPDATE templates SET default_printer_profile_id=NULL WHERE default_printer_profile_id=@id", new { id }, transaction);
        var changed = await db.ExecuteAsync("""
            UPDATE printer_profiles
            SET name=name || '（已删除 #' || id || '）', enabled=0, is_deleted=1, updated_at=@now
            WHERE id=@id AND is_deleted=0
            """, new { id, now = UtcNow() }, transaction);
        if (changed == 0) throw new KeyNotFoundException("打印配置不存在或已删除");
        await transaction.CommitAsync();
    }

    public async Task<PrinterProfile?> GetPrinterProfileAsync(long id)
    {
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<PrinterProfile>("""
            SELECT id Id,name Name,printer_name PrinterName,paper_name PaperName,scale_mode ScaleMode,
                   orientation Orientation,centered Centered,monochrome Monochrome,default_copies DefaultCopies,
                   extra_settings ExtraSettings,enabled Enabled,updated_at UpdatedAt FROM printer_profiles WHERE id=@id AND is_deleted=0
            """, new { id });
    }

    public async Task<TemplateRecord?> GetTemplateForIntegrationAsync(long id)
    {
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<TemplateRecord>("""
            SELECT t.id Id, t.name Name, t.width_mm WidthMm, t.height_mm HeightMm, t.visibility Visibility,
                   t.owner_user_id OwnerUserId, u.display_name OwnerName, t.version Version, t.content_json ContentJson,
                   t.preview_data_url PreviewDataUrl, t.default_printer_profile_id DefaultPrinterProfileId, t.created_at CreatedAt, t.updated_at UpdatedAt,
                   t.locked Locked, t.group_id GroupId, g.name GroupName
            FROM templates t JOIN users u ON u.id=t.owner_user_id
            LEFT JOIN template_groups g ON g.id=t.group_id
            WHERE t.id=@id AND t.is_deleted=0
            """, new { id });
    }

    public async Task<IntegrationClient?> AuthenticateIntegrationKeyAsync(string apiKey)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) return null;
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(apiKey.Trim())));
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<IntegrationClient>("""
            SELECT id Id,name Name,enabled Enabled,created_at CreatedAt,created_by_user_id CreatedByUserId
            FROM integration_clients WHERE api_key_hash=@hash AND enabled=1
            """, new { hash });
    }

    public async Task<(IntegrationClient Client, string ApiKey)> CreateIntegrationClientAsync(string name, long userId)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 120) throw new ArgumentException("调用方名称不能为空且不能超过 120 个字符");
        var apiKey = "wl_" + Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(apiKey)));
        var now = UtcNow();
        await using var db = OpenConnection();
        var id = await db.ExecuteScalarAsync<long>("""
            INSERT INTO integration_clients(name,api_key_hash,created_by_user_id,enabled,created_at)
            VALUES(@name,@hash,@userId,1,@now); SELECT last_insert_rowid();
            """, new { name = name.Trim(), hash, userId, now });
        return (new IntegrationClient { Id = id, Name = name.Trim(), Enabled = true, CreatedByUserId = userId, CreatedAt = now }, apiKey);
    }

    public async Task<IEnumerable<IntegrationClient>> GetIntegrationClientsAsync()
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<IntegrationClient>("SELECT id Id,name Name,enabled Enabled,created_at CreatedAt,created_by_user_id CreatedByUserId FROM integration_clients ORDER BY id");
    }

    public async Task SetIntegrationClientEnabledAsync(long id, bool enabled)
    {
        await using var db = OpenConnection();
        if (await db.ExecuteAsync("UPDATE integration_clients SET enabled=@enabled WHERE id=@id", new { id, enabled }) == 0) throw new KeyNotFoundException("调用方不存在");
    }

    public async Task<(IntegrationClient Client, string ApiKey)> ResetIntegrationClientKeyAsync(long id)
    {
        var apiKey = "wl_" + Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(apiKey)));
        await using var db = OpenConnection();
        var changed = await db.ExecuteAsync("UPDATE integration_clients SET api_key_hash=@hash WHERE id=@id", new { id, hash });
        if (changed == 0) throw new KeyNotFoundException("调用方不存在");
        var client = await db.QuerySingleAsync<IntegrationClient>("SELECT id Id,name Name,enabled Enabled,created_at CreatedAt,created_by_user_id CreatedByUserId FROM integration_clients WHERE id=@id", new { id });
        return (client, apiKey);
    }

    public async Task<WarehousePrintRoute?> GetWarehousePrintRouteAsync(string warehouseCode, long templateId)
    {
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<WarehousePrintRoute>("""
            SELECT r.id Id,r.channel_code ChannelCode,r.warehouse_code WarehouseCode,r.template_id TemplateId,r.printer_profile_id PrinterProfileId,
                   r.enabled Enabled,r.created_at CreatedAt
            FROM warehouse_print_routes r WHERE r.warehouse_code=@warehouseCode AND r.template_id=@templateId AND r.enabled=1
            """, new { warehouseCode = warehouseCode.Trim(), templateId });
    }

    public async Task<WarehousePrintRoute?> GetWarehousePrintRouteByChannelCodeAsync(string channelCode)
    {
        await using var db = OpenConnection();
        return await db.QuerySingleOrDefaultAsync<WarehousePrintRoute>("""
            SELECT r.id Id,r.channel_code ChannelCode,r.warehouse_code WarehouseCode,r.template_id TemplateId,r.printer_profile_id PrinterProfileId,
                   r.enabled Enabled,r.created_at CreatedAt
            FROM warehouse_print_routes r WHERE r.channel_code=@channelCode AND r.enabled=1
            """, new { channelCode = channelCode.Trim() });
    }

    public async Task<IEnumerable<WarehousePrintRoute>> GetWarehousePrintRoutesAsync()
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<WarehousePrintRoute>("SELECT id Id,channel_code ChannelCode,warehouse_code WarehouseCode,template_id TemplateId,printer_profile_id PrinterProfileId,enabled Enabled,created_at CreatedAt FROM warehouse_print_routes ORDER BY channel_code,warehouse_code,template_id");
    }

    public async Task<long> SaveWarehousePrintRouteAsync(SaveWarehousePrintRouteRequest request)
    {
        var channelCode = request.ChannelCode.Trim();
        if (channelCode.Length is < 1 or > 100) throw new ArgumentException("打印通道编码不能为空且不能超过 100 个字符");
        var warehouseCode = request.WarehouseCode?.Trim() ?? "";
        if (warehouseCode.Length > 80) throw new ArgumentException("仓库代码不能超过 80 个字符");
        await using var db = OpenConnection();
        if (await db.ExecuteScalarAsync<long>("SELECT COUNT(*) FROM templates WHERE id=@id AND is_deleted=0", new { id = request.TemplateId }) == 0) throw new ArgumentException("模板不存在");
        if (await db.ExecuteScalarAsync<long>("SELECT COUNT(*) FROM printer_profiles WHERE id=@id AND is_deleted=0 AND enabled=1", new { id = request.PrinterProfileId }) == 0) throw new ArgumentException("打印配置不存在或已停用");
        var now = UtcNow();
        var templateId = request.TemplateId;
        var printerProfileId = request.PrinterProfileId;
        if (request.Id is not null && await db.ExecuteScalarAsync<long>("SELECT COUNT(*) FROM warehouse_print_routes WHERE id=@id", new { id = request.Id.Value }) == 0)
            throw new KeyNotFoundException("打印通道不存在");
        var duplicateId = await db.ExecuteScalarAsync<long?>("SELECT id FROM warehouse_print_routes WHERE channel_code=@channelCode AND (@id IS NULL OR id<>@id)", new { channelCode, id = request.Id });
        if (duplicateId is not null) throw new InvalidOperationException("打印通道编码已存在，请使用其他编码");
        if (request.Id is not null)
        {
            await db.ExecuteAsync("UPDATE warehouse_print_routes SET channel_code=@channelCode,warehouse_code=@warehouseCode,template_id=@templateId,printer_profile_id=@printerProfileId,enabled=1 WHERE id=@id", new { channelCode, warehouseCode, templateId, printerProfileId, id = request.Id.Value });
            return request.Id.Value;
        }
        var existingId = await db.ExecuteScalarAsync<long?>("SELECT id FROM warehouse_print_routes WHERE channel_code=@channelCode", new { channelCode });
        if (existingId is not null)
        {
            await db.ExecuteAsync("""
                UPDATE warehouse_print_routes
                SET warehouse_code=@warehouseCode,template_id=@templateId,printer_profile_id=@printerProfileId,enabled=1
                WHERE id=@id
                """, new { channelCode, warehouseCode, templateId, printerProfileId, id = existingId.Value });
            return existingId.Value;
        }
        return await db.ExecuteScalarAsync<long>("""
            INSERT INTO warehouse_print_routes(channel_code,warehouse_code,template_id,printer_profile_id,enabled,created_at)
            VALUES(@channelCode,@warehouseCode,@templateId,@printerProfileId,1,@now);
            SELECT last_insert_rowid();
            """, new { channelCode, warehouseCode, templateId, printerProfileId, now });
    }

    public async Task DeleteWarehousePrintRouteAsync(long id)
    {
        await using var db = OpenConnection();
        await db.ExecuteAsync("DELETE FROM warehouse_print_routes WHERE id=@id", new { id });
    }

    public async Task<long> CreatePrintJobAsync(long? templateId, long profileId, long userId, int copies, string path)
    {
        await using var db = OpenConnection();
        return await db.ExecuteScalarAsync<long>("""
            INSERT INTO print_jobs(template_id,printer_profile_id,user_id,copies,pdf_path,status,created_at)
            VALUES(@templateId,@profileId,@userId,@copies,@path,'queued',@now); SELECT last_insert_rowid();
            """, new { templateId, profileId, userId, copies, path, now = UtcNow() });
    }

    public async Task UpdatePrintJobAsync(long id, string status, int? exitCode = null, string? error = null)
    {
        await using var db = OpenConnection();
        await db.ExecuteAsync("UPDATE print_jobs SET status=@status,exit_code=@exitCode,error=@error,completed_at=CASE WHEN @status IN ('submitted','failed') THEN @now ELSE completed_at END WHERE id=@id",
            new { id, status, exitCode, error, now = UtcNow() });
    }

    public async Task<IEnumerable<PrintJobView>> GetPrintJobsAsync(SessionUser user)
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<PrintJobView>("""
            SELECT j.id Id,t.name TemplateName,p.name PrinterName,u.display_name UserName,j.copies Copies,
                   j.status Status,j.exit_code ExitCode,j.error Error,j.created_at CreatedAt,j.completed_at CompletedAt
            FROM print_jobs j LEFT JOIN templates t ON t.id=j.template_id
            JOIN printer_profiles p ON p.id=j.printer_profile_id JOIN users u ON u.id=j.user_id
            WHERE @isAdmin=1 OR j.user_id=@userId ORDER BY j.id DESC LIMIT 100
            """, new { isAdmin = user.Role == "admin", userId = user.Id });
    }

    public async Task<IEnumerable<UserRecord>> GetUsersAsync()
    {
        await using var db = OpenConnection();
        return await db.QueryAsync<UserRecord>("""
            SELECT id Id,username Username,display_name DisplayName,role Role,status Status,
                   must_change_password MustChangePassword,created_at CreatedAt,last_login_at LastLoginAt FROM users ORDER BY created_at
            """);
    }

    public async Task<UserRecord> CreateLocalUserAsync(CreateLocalUserRequest request)
    {
        var username = request.Username.Trim(); var displayName = request.DisplayName.Trim();
        if (username.Length < 1 || username.Length > 80) throw new ArgumentException("用户名长度必须为 1 到 80 个字符");
        if (displayName.Length < 1 || displayName.Length > 120) throw new ArgumentException("显示名称不能为空");
        ValidatePassword(request.Password);
        if (request.Role is not ("admin" or "user")) throw new ArgumentException("无效的用户角色");
        var hash = _passwordHasher.HashPassword(username, request.Password); var now = UtcNow();
        await using var db = OpenConnection();
        var id = await db.ExecuteScalarAsync<long>("""
            INSERT INTO users(username,display_name,password_hash,role,status,must_change_password,created_at)
            VALUES(@username,@displayName,@hash,@role,'active',1,@now); SELECT last_insert_rowid();
            """, new { username, displayName, hash, role = request.Role, now });
        return new UserRecord { Id = id, Username = username, DisplayName = displayName, Role = request.Role, Status = "active", MustChangePassword = true, CreatedAt = now };
    }

    public async Task UpdateUserAsync(long id, UpdateUserRequest request, long currentUserId)
    {
        if (id == currentUserId && (request.Role != "admin" || request.Status != "active")) throw new ArgumentException("不能停用当前管理员或移除自己的管理员角色");
        if (request.Role is not ("admin" or "user") || request.Status is not ("active" or "disabled")) throw new ArgumentException("无效的用户角色或状态");
        await using var db = OpenConnection();
        await db.ExecuteAsync("UPDATE users SET role=@Role,status=@Status WHERE id=@id AND id<>(SELECT MIN(id) FROM users)", new { request.Role, request.Status, id });
    }

    public async Task CreatePdfAssetAsync(string id, long ownerUserId, string fileName, long byteLength)
    {
        await using var db = OpenConnection();
        await db.ExecuteAsync("INSERT INTO pdf_assets(id,owner_user_id,file_name,byte_length,created_at) VALUES(@id,@ownerUserId,@fileName,@byteLength,@now)",
            new { id, ownerUserId, fileName, byteLength, now = UtcNow() });
    }

    public async Task<string?> GetAccessiblePdfAssetPathAsync(string id, SessionUser user)
    {
        await using var db = OpenConnection();
        var fileName = await db.QuerySingleOrDefaultAsync<string>("""
            SELECT a.file_name FROM pdf_assets a
            WHERE a.id=@id AND (
                @isAdmin=1 OR a.owner_user_id=@userId OR EXISTS (
                    SELECT 1 FROM templates t
                    WHERE t.is_deleted=0
                      AND (t.visibility='shared' OR t.owner_user_id=@userId)
                      AND instr(t.content_json, @assetMarker)>0
                )
            )
            """, new { id, isAdmin = user.Role == "admin", userId = user.Id, assetMarker = $"\"pdfAssetId\":\"{id}\"" });
        return fileName is null ? null : Path.Combine(_dataDirectory, "assets", fileName);
    }

    public async Task CleanupOrphanedPdfAssetsAsync(TimeSpan minimumAge)
    {
        await using var db = OpenConnection();
        var cutoff = DateTime.UtcNow.Subtract(minimumAge).ToString("O");
        var rows = (await db.QueryAsync<PdfAssetRow>("""
            SELECT id Id,file_name FileName FROM pdf_assets a
            WHERE a.created_at<@cutoff AND NOT EXISTS (
                SELECT 1 FROM templates t WHERE t.is_deleted=0 AND instr(t.content_json, '\"pdfAssetId\":\"' || a.id || '\"')>0
            )
            """, new { cutoff })).ToArray();
        foreach (var row in rows)
        {
            var path = Path.Combine(_dataDirectory, "assets", row.FileName);
            try { if (File.Exists(path)) File.Delete(path); }
            catch (Exception ex) { logger.LogWarning(ex, "Could not delete orphaned PDF asset {AssetId}", row.Id); continue; }
            await db.ExecuteAsync("DELETE FROM pdf_assets WHERE id=@id", new { id = row.Id });
        }
    }

    private static void ValidateTemplate(SaveTemplateRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Name) || request.Name.Length > 120) throw new ArgumentException("模板名称不能为空且不能超过 120 个字符");
        if (request.WidthMm is < 5 or > 1000 || request.HeightMm is < 5 or > 1000) throw new ArgumentException("标签尺寸必须在 5–1000 mm 之间");
        if (request.Visibility is not ("shared" or "private")) throw new ArgumentException("无效的模板可见性");
        if (request.Content.GetRawText().Length > 5_000_000) throw new ArgumentException("模板内容过大");
    }

    private static async Task ValidateTemplatePrinterAsync(SqliteConnection db, long? printerProfileId, bool required)
    {
        if (printerProfileId is null)
        {
            if (required) throw new ArgumentException("新建模板时必须选择打印配置");
            return;
        }
        var exists = await db.ExecuteScalarAsync<long>("SELECT COUNT(*) FROM printer_profiles WHERE id=@printerProfileId AND enabled=1 AND is_deleted=0", new { printerProfileId });
        if (exists == 0) throw new ArgumentException("默认打印配置不存在或已停用");
    }

    private static void ValidatePrinter(SavePrinterProfileRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Name) || string.IsNullOrWhiteSpace(request.PrinterName) || string.IsNullOrWhiteSpace(request.PaperName)) throw new ArgumentException("配置名称、打印机和纸张不能为空");
        if (request.ScaleMode is not ("noscale" or "fit" or "shrink")) throw new ArgumentException("无效的缩放方式");
        if (request.Orientation is not ("auto" or "portrait" or "landscape")) throw new ArgumentException("无效的方向");
        if (request.DefaultCopies is < 1 or > 100) throw new ArgumentException("默认份数必须在 1–100 之间");
        var extras = request.ExtraSettings.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var allowed = new HashSet<string>(["simplex", "duplex", "duplexlong", "duplexshort", "ignore-pdf-print-settings"], StringComparer.OrdinalIgnoreCase);
        if (extras.Any(value => !allowed.Contains(value))) throw new ArgumentException("附加参数不在允许列表中");
        var sides = new HashSet<string>(["simplex", "duplex", "duplexlong", "duplexshort"], StringComparer.OrdinalIgnoreCase);
        if (extras.Count(value => sides.Contains(value)) > 1) throw new ArgumentException("单面与双面模式只能选择一种");
    }

    private static string ResolvePath(string root, string path) => Path.IsPathRooted(path) ? path : Path.GetFullPath(Path.Combine(root, path));
    private static string UtcNow() => DateTime.UtcNow.ToString("O");

    private sealed class LoginUserRow
    {
        public long Id { get; init; }
        public string Username { get; init; } = "";
        public string DisplayName { get; init; } = "";
        public string Role { get; init; } = "";
        public string Status { get; init; } = "";
        public bool MustChangePassword { get; init; }
        public string CreatedAt { get; init; } = "";
        public string? LastLoginAt { get; init; }
        public string PasswordHash { get; init; } = "";
    }

    private sealed class PasswordRow
    {
        public string Username { get; init; } = "";
        public string PasswordHash { get; init; } = "";
    }

    private sealed class TemplateAccessRow
    {
        public long OwnerUserId { get; init; }
        public string Visibility { get; init; } = "";
        public int Version { get; init; }
        public bool Locked { get; init; }
    }

    private sealed class PdfAssetRow
    {
        public string Id { get; init; } = "";
        public string FileName { get; init; } = "";
    }
}
