using System.Net;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Win32;
using WebLabel;
using WebLabel.Data;
using WebLabel.Services;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
    WebRootPath = "wwwroot"
});
builder.Host.UseWindowsService(options => options.ServiceName = "CongxinFastLabel");
builder.Logging.ClearProviders();
builder.Logging.AddConsole();
builder.WebHost.UseUrls(builder.Configuration["Urls"] ?? "http://0.0.0.0:57081");

builder.Services.Configure<FormOptions>(options => options.MultipartBodyLengthLimit = 100 * 1024 * 1024);
builder.Services.AddSingleton<AppDatabase>();
builder.Services.AddSingleton<PrintQueue>();
builder.Services.AddSingleton<DynamicLabelRenderer>();
builder.Services.AddSingleton<ChromiumRenderQueue>();
builder.Services.AddSingleton<RenderSessionStore>();
builder.Services.AddSingleton<WindowsPrintQueueService>();
builder.Services.AddHostedService<PrintWorker>();
// Keep sessions valid for at least 30 days.  SlidingExpiration only renews
// after half of the lifetime has elapsed, so explicitly renew on every
// authenticated request as well.
var sessionDays = Math.Clamp(builder.Configuration.GetValue("Authentication:SessionDays", 30), 30, 90);
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "CongxinFastLabel.Session";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    options.SlidingExpiration = true;
    options.ExpireTimeSpan = TimeSpan.FromDays(sessionDays);
    options.Events.OnValidatePrincipal = context =>
    {
        context.ShouldRenew = true;
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToLogin = context =>
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToAccessDenied = context =>
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    };
});
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("login", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress, _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
var database = app.Services.GetRequiredService<AppDatabase>();
await database.InitializeAsync();
await database.CleanupOrphanedPdfAssetsAsync(TimeSpan.FromHours(24));
CleanupPdfPreviews(Path.Combine(database.DataDirectory, "pdf-previews"), TimeSpan.FromHours(24));

app.Use(async (context, next) =>
{
    context.Response.Headers.XContentTypeOptions = "nosniff";
    context.Response.Headers.XFrameOptions = "DENY";
    context.Response.Headers["Referrer-Policy"] = "same-origin";
    await next();
});
app.Use(async (context, next) =>
{
    try { await next(); }
    catch (Exception exception)
    {
        var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("CongxinFastLabel.Request");
        logger.LogError(exception, "Unhandled request {Method} {Path}", context.Request.Method, context.Request.Path);
        try
        {
            var logDirectory = Path.Combine(AppContext.BaseDirectory, "logs");
            Directory.CreateDirectory(logDirectory);
            await File.AppendAllTextAsync(Path.Combine(logDirectory, "request-errors.log"),
                $"[{DateTime.Now:O}] {context.Request.Method} {context.Request.Path}\n{exception}\n\n");
        }
        catch { /* diagnostics must not replace the original response */ }
        if (context.Request.Path.Equals("/api/auth/login", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var logDirectory = Path.Combine(AppContext.BaseDirectory, "logs");
                Directory.CreateDirectory(logDirectory);
                await File.AppendAllTextAsync(Path.Combine(logDirectory, "auth-errors.log"),
                    $"[{DateTime.Now:O}] {context.Request.Method} {context.Request.Path}\n{exception}\n\n");
            }
            catch { /* diagnostics must not replace the original response */ }
        }
        if (!context.Response.HasStarted)
        {
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            await context.Response.WriteAsJsonAsync(new { error = "服务器内部错误，请查看服务日志" });
        }
    }
});
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

var api = app.MapGroup("/api");

api.MapGet("/auth/setup", async (HttpContext context, AppDatabase db) =>
    Results.Ok(new { required = await db.RequiresSetupAsync(), local = IsLocalSetup(context) }));
api.MapPost("/auth/setup", async (SetupRequest request, HttpContext context, AppDatabase db) =>
{
    if (!IsLocalSetup(context)) return Results.Json(new { error = "请在服务所在电脑通过 localhost 完成初始化" }, statusCode: 403);
    var user = await db.SetupAdministratorAsync(request.Password);
    await SignInAsync(context, user);
    return Results.Ok(ToSession(user));
});

api.MapPost("/auth/login", async (LoginRequest request, HttpContext context, AppDatabase db) =>
{
    if (string.IsNullOrWhiteSpace(request.Username) || string.IsNullOrEmpty(request.Password)) return Results.BadRequest(new { error = "请输入用户名和密码" });
    var local = await db.FindUserForLoginAsync(request.Username.Trim());
    if (local is not { } found || !db.VerifyPassword(found.User.Username, found.PasswordHash, request.Password))
        return Results.Json(new { error = "用户名或密码不正确" }, statusCode: 401);

    await db.TouchLoginAsync(found.User.Id);
    await SignInAsync(context, found.User);
    return Results.Ok(ToSession(found.User));
}).RequireRateLimiting("login");

api.MapPost("/auth/logout", async (HttpContext context) =>
{
    await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.Ok();
}).RequireAuthorization();

api.MapGet("/auth/me", (ClaimsPrincipal principal) => Results.Ok(CurrentUser(principal))).RequireAuthorization();

api.MapPost("/auth/change-password", async (ChangePasswordRequest request, ClaimsPrincipal principal, AppDatabase db, HttpContext context) =>
{
    var user = CurrentUser(principal);
    await db.ChangePasswordAsync(user.Id, request.CurrentPassword, request.NewPassword);
    var updated = user with { MustChangePassword = false };
    await SignInAsync(context, new UserRecord { Id = updated.Id, Username = updated.Username, DisplayName = updated.DisplayName, Role = updated.Role });
    return Results.Ok(updated);
}).RequireAuthorization();

api.MapGet("/templates", async (ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.GetTemplatesAsync(CurrentUser(principal)))).RequireAuthorization();
api.MapGet("/template-groups", async (AppDatabase db) => Results.Ok(await db.GetTemplateGroupsAsync())).RequireAuthorization();
api.MapPost("/template-groups", async (SaveTemplateGroupRequest request, ClaimsPrincipal principal, AppDatabase db) => { RequireAdminOrUser(principal); return Results.Ok(new { id = await db.CreateTemplateGroupAsync(request) }); }).RequireAuthorization();
api.MapDelete("/template-groups/{id:long}", async (long id, ClaimsPrincipal principal, AppDatabase db) => { RequireAdminOrUser(principal); await db.DeleteTemplateGroupAsync(id); return Results.NoContent(); }).RequireAuthorization();
api.MapGet("/templates/{id:long}", async (long id, ClaimsPrincipal principal, AppDatabase db) =>
    await db.GetTemplateAsync(id, CurrentUser(principal)) is { } template ? Results.Ok(template) : Results.NotFound()).RequireAuthorization();
api.MapPost("/templates", async (SaveTemplateRequest request, ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.CreateTemplateAsync(request, CurrentUser(principal)))).RequireAuthorization();
api.MapPut("/templates/{id:long}", async (long id, SaveTemplateRequest request, ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.UpdateTemplateAsync(id, request, CurrentUser(principal)))).RequireAuthorization();
api.MapPost("/templates/{id:long}/copy", async (long id, CopyTemplateRequest request, ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.CopyTemplateAsync(id, request, CurrentUser(principal)))).RequireAuthorization();
api.MapDelete("/templates/{id:long}", async (long id, ClaimsPrincipal principal, AppDatabase db) => { await db.DeleteTemplateAsync(id, CurrentUser(principal)); return Results.NoContent(); }).RequireAuthorization();
api.MapPatch("/templates/{id:long}/lock", async (long id, bool locked, ClaimsPrincipal principal, AppDatabase db) => { await db.SetTemplateLockedAsync(id, locked, CurrentUser(principal)); return Results.NoContent(); }).RequireAuthorization();
api.MapPatch("/templates/{id:long}/group", async (long id, MoveTemplateGroupRequest request, ClaimsPrincipal principal, AppDatabase db) => { await db.MoveTemplateToGroupAsync(id, request.GroupId, CurrentUser(principal)); return Results.NoContent(); }).RequireAuthorization();

api.MapGet("/printers", async (ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.GetPrinterProfilesAsync(CurrentUser(principal).Role == "admin"))).RequireAuthorization();
api.MapGet("/system/printers", () => Results.Ok(WindowsPrinterDiscovery.GetInstalledPrinters())).RequireAuthorization();
api.MapGet("/system/print-queue", async (WindowsPrintQueueService queue, CancellationToken token) => Results.Ok(await queue.GetJobsAsync(token))).RequireAuthorization();
api.MapDelete("/system/print-queue/{printerName}/{jobId:int}", async (string printerName, int jobId, WindowsPrintQueueService queue, CancellationToken token) => { await queue.CancelAsync(Uri.UnescapeDataString(printerName), jobId, token); return Results.NoContent(); }).RequireAuthorization();
api.MapGet("/fonts", () => Results.Ok(GetInstalledFontNames())).RequireAuthorization();
api.MapGet("/fonts/file", (string family, bool? bold, bool? italic) =>
{
    var path = FindInstalledFontFile(family, bold == true, italic == true);
    return path is not null ? Results.File(path, "application/octet-stream", enableRangeProcessing: true) : Results.NotFound(new { error = $"找不到字体文件：{family}" });
}).RequireAuthorization();
api.MapGet("/render-sessions/{token}", (string token, RenderSessionStore sessions) => sessions.TryGet(token, out var session)
    ? Results.Ok(new { template = session.Template })
    : Results.NotFound(new { error = "渲染会话已过期" }));
api.MapPost("/pdf-assets", async (HttpRequest request, ClaimsPrincipal principal, AppDatabase db, CancellationToken token) =>
{
    if (!request.HasFormContentType) return Results.BadRequest(new { error = "PDF 素材请求格式不正确" });
    var form = await request.ReadFormAsync(token);
    var file = form.Files.GetFile("pdf");
    if (file is null || file.Length == 0 || file.Length > 50 * 1024 * 1024) return Results.BadRequest(new { error = "PDF 页面为空或超过 50 MB" });
    await using (var input = file.OpenReadStream())
    {
        var signature = new byte[5];
        if (await input.ReadAsync(signature, token) != 5 || System.Text.Encoding.ASCII.GetString(signature) != "%PDF-")
            return Results.BadRequest(new { error = "上传内容不是有效的 PDF 文件" });
    }
    var id = Guid.NewGuid().ToString("N");
    var fileName = $"{id}.pdf";
    var path = Path.Combine(db.DataDirectory, "assets", fileName);
    try
    {
        await using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        await file.CopyToAsync(output, token);
        await db.CreatePdfAssetAsync(id, CurrentUser(principal).Id, fileName, file.Length);
        await db.CleanupOrphanedPdfAssetsAsync(TimeSpan.FromHours(24));
        return Results.Ok(new { id });
    }
    catch
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
        throw;
    }
}).RequireAuthorization();
api.MapGet("/pdf-assets/{id}", async (string id, ClaimsPrincipal principal, AppDatabase db) =>
{
    if (!Regex.IsMatch(id, "^[a-f0-9]{32}$")) return Results.NotFound();
    var path = await db.GetAccessiblePdfAssetPathAsync(id, CurrentUser(principal));
    return path is not null && File.Exists(path) ? Results.File(path, "application/pdf", enableRangeProcessing: true) : Results.NotFound();
}).RequireAuthorization();
api.MapPost("/pdf-previews", async (HttpRequest request, AppDatabase db, CancellationToken token) =>
{
    if (!request.HasFormContentType) return Results.BadRequest(new { error = "PDF 预览请求格式不正确" });
    var form = await request.ReadFormAsync(token);
    var file = form.Files.GetFile("pdf");
    if (file is null || file.Length == 0 || file.Length > 50 * 1024 * 1024) return Results.BadRequest(new { error = "PDF 文件为空或超过 50 MB" });
    await using (var input = file.OpenReadStream())
    {
        var signature = new byte[5];
        if (await input.ReadAsync(signature, token) != 5 || System.Text.Encoding.ASCII.GetString(signature) != "%PDF-")
            return Results.BadRequest(new { error = "上传内容不是有效的 PDF 文件" });
    }
    var id = Guid.NewGuid().ToString("N");
    var directory = Path.Combine(db.DataDirectory, "pdf-previews");
    Directory.CreateDirectory(directory);
    var path = Path.Combine(directory, $"{id}.pdf");
    await using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read)) await file.CopyToAsync(output, token);
    CleanupPdfPreviews(directory, TimeSpan.FromHours(24));
    var requestedName = form["name"].ToString();
    var safeName = Regex.Replace(string.IsNullOrWhiteSpace(requestedName) ? "label" : requestedName, "[\\\\/:*?\\\"<>|\\x00-\\x1f]", "_").Trim();
    if (safeName.Length > 120) safeName = safeName[..120];
    return Results.Ok(new { url = $"/api/pdf-previews/{id}/{Uri.EscapeDataString(safeName)}.pdf" });
}).RequireAuthorization();
api.MapMethods("/pdf-previews/{id}/{fileName}", ["GET", "HEAD"], (string id, string fileName, HttpContext context, AppDatabase db) =>
{
    if (!Regex.IsMatch(id, "^[a-f0-9]{32}$") || !fileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)) return Results.NotFound();
    var path = Path.Combine(db.DataDirectory, "pdf-previews", $"{id}.pdf");
    if (!File.Exists(path)) return Results.NotFound();
    var safeName = Regex.Replace(Path.GetFileName(fileName), "[\\r\\n\\\"]", "_");
    context.Response.Headers.ContentDisposition = $"inline; filename*=UTF-8''{Uri.EscapeDataString(safeName)}";
    return Results.File(path, "application/pdf", enableRangeProcessing: true);
}).RequireAuthorization();
api.MapPost("/printers", async (SavePrinterProfileRequest request, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal); RequireInstalledPrinterSelection(request); return Results.Ok(new { id = await db.SavePrinterProfileAsync(null, request) });
}).RequireAuthorization();
api.MapPut("/printers/{id:long}", async (long id, SavePrinterProfileRequest request, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal); RequireInstalledPrinterSelection(request); return Results.Ok(new { id = await db.SavePrinterProfileAsync(id, request) });
}).RequireAuthorization();
api.MapDelete("/printers/{id:long}", async (long id, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal); await db.DeletePrinterProfileAsync(id); return Results.NoContent();
}).RequireAuthorization();

api.MapPost("/print", async (HttpRequest request, ClaimsPrincipal principal, AppDatabase db, PrintQueue queue, IConfiguration config, CancellationToken token) =>
{
    if (!request.HasFormContentType) return Results.BadRequest(new { error = "打印请求必须包含 PDF 文件" });
    var form = await request.ReadFormAsync(token);
    var file = form.Files.GetFile("pdf");
    if (file is null || file.Length == 0 || file.Length > 50 * 1024 * 1024) return Results.BadRequest(new { error = "PDF 文件为空或超过 50 MB" });
    await using (var input = file.OpenReadStream())
    {
        var signature = new byte[5];
        if (await input.ReadAsync(signature, token) != 5 || System.Text.Encoding.ASCII.GetString(signature) != "%PDF-")
            return Results.BadRequest(new { error = "上传内容不是有效的 PDF 文件" });
    }
    if (!long.TryParse(form["printerProfileId"], out var profileId)) return Results.BadRequest(new { error = "请选择打印配置" });
    long? templateId = long.TryParse(form["templateId"], out var parsedTemplateId) ? parsedTemplateId : null;
    var profile = await db.GetPrinterProfileAsync(profileId);
    if (profile is null || !profile.Enabled) return Results.BadRequest(new { error = "打印配置不存在或已停用" });
    var scaleMode = form["scaleMode"].ToString();
    var orientation = form["orientation"].ToString();
    var extraSettings = form["extraSettings"].ToString();
    if (!form.ContainsKey("scaleMode")) scaleMode = profile.ScaleMode;
    if (!form.ContainsKey("orientation")) orientation = profile.Orientation;
    if (!form.ContainsKey("extraSettings")) extraSettings = profile.ExtraSettings;
    if (scaleMode is not ("noscale" or "fit" or "shrink")) return Results.BadRequest(new { error = "无效的临时缩放方式" });
    if (orientation is not ("auto" or "portrait" or "landscape")) return Results.BadRequest(new { error = "无效的临时打印方向" });
    var extras = extraSettings.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
    var allowedExtras = new HashSet<string>(["simplex", "duplex", "duplexlong", "duplexshort", "ignore-pdf-print-settings"], StringComparer.OrdinalIgnoreCase);
    var sideExtras = new HashSet<string>(["simplex", "duplex", "duplexlong", "duplexshort"], StringComparer.OrdinalIgnoreCase);
    if (extras.Any(value => !allowedExtras.Contains(value)) || extras.Count(value => sideExtras.Contains(value)) > 1) return Results.BadRequest(new { error = "临时附加参数无效" });
    profile = profile with
    {
        ScaleMode = scaleMode,
        Orientation = orientation,
        Centered = bool.TryParse(form["centered"], out var centered) ? centered : profile.Centered,
        Monochrome = bool.TryParse(form["monochrome"], out var monochrome) ? monochrome : profile.Monochrome,
        ExtraSettings = string.Join(',', extras)
    };
    var maxCopies = config.GetValue("Print:MaxCopies", 100);
    var copies = int.TryParse(form["copies"], out var requestedCopies) ? requestedCopies : profile.DefaultCopies;
    if (copies < 1 || copies > maxCopies) return Results.BadRequest(new { error = $"打印份数必须在 1–{maxCopies} 之间" });
    var directory = Path.Combine(db.DataDirectory, "print-jobs", DateTime.Now.ToString("yyyy-MM-dd"));
    Directory.CreateDirectory(directory);
    var path = Path.Combine(directory, $"{Guid.NewGuid():N}.pdf");
    await using (var output = File.Create(path)) await file.CopyToAsync(output, token);
    var user = CurrentUser(principal);
    var jobId = await db.CreatePrintJobAsync(templateId, profileId, user.Id, copies, path);
    if (!queue.Enqueue(new QueuedPrintJob(jobId, profile, copies, path)))
    {
        await db.UpdatePrintJobAsync(jobId, "failed", null, "打印队列已满");
        return Results.Json(new { error = "打印队列已满，请稍后重试" }, statusCode: 503);
    }
    return Results.Accepted($"/api/print-jobs/{jobId}", new { id = jobId, status = "queued" });
}).RequireAuthorization();

api.MapGet("/print-jobs", async (ClaimsPrincipal principal, AppDatabase db) => Results.Ok(await db.GetPrintJobsAsync(CurrentUser(principal)))).RequireAuthorization();
api.MapGet("/users", async (ClaimsPrincipal principal, AppDatabase db) => { RequireAdmin(principal); return Results.Ok(await db.GetUsersAsync()); }).RequireAuthorization();
api.MapPost("/users", async (CreateLocalUserRequest request, ClaimsPrincipal principal, AppDatabase db) => { RequireAdmin(principal); return Results.Ok(await db.CreateLocalUserAsync(request)); }).RequireAuthorization();
api.MapPatch("/users/{id:long}", async (long id, UpdateUserRequest request, ClaimsPrincipal principal, AppDatabase db) =>
{
    var current = CurrentUser(principal); RequireAdmin(principal); await db.UpdateUserAsync(id, request, current.Id); return Results.NoContent();
}).RequireAuthorization();

// ERP/integration API. It authenticates with an API key and deliberately does
// not use the browser cookie session.
api.MapPost("/integrations/print", async (IntegrationPrintRequest request, HttpRequest http, AppDatabase db, DynamicLabelRenderer renderer, PrintQueue queue, IConfiguration config, CancellationToken token) =>
{
    var apiKey = http.Headers["X-WebLabel-Api-Key"].ToString();
    var client = await db.AuthenticateIntegrationKeyAsync(apiKey);
    if (client is null) return Results.Json(new { error = "集成 API Key 无效或已停用" }, statusCode: 401);
    if (string.IsNullOrWhiteSpace(request.PrintChannelCode) && (request.TemplateId is null || string.IsNullOrWhiteSpace(request.WarehouseCode)))
        return Results.BadRequest(new { error = "printChannelCode 为必填项（旧版也可同时传 templateId 和 warehouseCode）" });
    if (request.Data.ValueKind != JsonValueKind.Object) return Results.BadRequest(new { error = "data 必须是 JSON 对象" });
    var route = !string.IsNullOrWhiteSpace(request.PrintChannelCode)
        ? await db.GetWarehousePrintRouteByChannelCodeAsync(request.PrintChannelCode)
        : await db.GetWarehousePrintRouteAsync(request.WarehouseCode!, request.TemplateId!.Value);
    if (route is null) return Results.Conflict(new { error = "打印通道不存在、已停用或未配置" });
    var template = await db.GetTemplateForIntegrationAsync(route.TemplateId);
    if (template is null) return Results.NotFound(new { error = "打印通道对应的模板不存在" });
    var profile = await db.GetPrinterProfileAsync(route.PrinterProfileId);
    if (profile is null || !profile.Enabled) return Results.Conflict(new { error = "仓库打印通道对应的打印配置不可用" });
    var maxCopies = config.GetValue("Print:MaxCopies", 100);
    var copies = request.Copies ?? profile.DefaultCopies;
    if (copies < 1 || copies > maxCopies) return Results.BadRequest(new { error = $"打印份数必须在 1–{maxCopies} 之间" });
    var pdf = renderer.Render(template, request.Data);
    if (!OperatingSystem.IsWindows()) return Results.Problem("外部打印承载 PDF 只能在 Windows 打印主机上生成");
    var installedPrinter = WindowsPrinterDiscovery.GetInstalledPrinters().FirstOrDefault(item => string.Equals(item.Name, profile.PrinterName, StringComparison.CurrentCultureIgnoreCase));
    var paper = installedPrinter?.Papers.FirstOrDefault(item => string.Equals(item.Name, profile.PaperName, StringComparison.CurrentCultureIgnoreCase));
    if (paper is null) return Results.Conflict(new { error = "打印配置对应的打印机或纸张当前不可用" });
    pdf = PaperPdfComposer.Compose(pdf, template.WidthMm, template.HeightMm, paper, profile);
    var directory = Path.Combine(db.DataDirectory, "print-jobs", DateTime.Now.ToString("yyyy-MM-dd"));
    Directory.CreateDirectory(directory);
    var path = Path.Combine(directory, $"{Guid.NewGuid():N}.pdf");
    await File.WriteAllBytesAsync(path, pdf, token);
    var jobId = await db.CreatePrintJobAsync(template.Id, profile.Id, client.CreatedByUserId, copies, path);
    if (!queue.Enqueue(new QueuedPrintJob(jobId, profile, copies, path)))
    {
        await db.UpdatePrintJobAsync(jobId, "failed", null, "打印队列已满");
        return Results.Json(new { error = "打印队列已满，请稍后重试" }, statusCode: 503);
    }
    return Results.Accepted($"/api/print-jobs/{jobId}", new { id = jobId, status = "queued", templateId = template.Id, printChannelCode = route.ChannelCode });
});

api.MapGet("/integrations/clients", async (ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal);
    return Results.Ok(await db.GetIntegrationClientsAsync());
}).RequireAuthorization();
api.MapPost("/integrations/clients", async (CreateIntegrationClientRequest request, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal);
    var result = await db.CreateIntegrationClientAsync(request.Name, CurrentUser(principal).Id);
    return Results.Ok(new { client = result.Client, apiKey = result.ApiKey });
}).RequireAuthorization();
api.MapPatch("/integrations/clients/{id:long}", async (long id, bool enabled, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal); await db.SetIntegrationClientEnabledAsync(id, enabled); return Results.NoContent();
}).RequireAuthorization();
api.MapPost("/integrations/clients/{id:long}/reset-key", async (long id, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal);
    var result = await db.ResetIntegrationClientKeyAsync(id);
    return Results.Ok(new { client = result.Client, apiKey = result.ApiKey });
}).RequireAuthorization();
api.MapGet("/integrations/routes", async (ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal);
    return Results.Ok(await db.GetWarehousePrintRoutesAsync());
}).RequireAuthorization();
api.MapPost("/integrations/routes", async (SaveWarehousePrintRouteRequest request, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal);
    try { return Results.Ok(new { id = await db.SaveWarehousePrintRouteAsync(request) }); }
    catch (InvalidOperationException ex) { return Results.Conflict(new { error = ex.Message }); }
    catch (KeyNotFoundException ex) { return Results.NotFound(new { error = ex.Message }); }
}).RequireAuthorization();
api.MapDelete("/integrations/routes/{id:long}", async (long id, ClaimsPrincipal principal, AppDatabase db) =>
{
    RequireAdmin(principal); await db.DeleteWarehousePrintRouteAsync(id); return Results.NoContent();
}).RequireAuthorization();

api.MapGet("/health", () => Results.Ok(new { status = "ok", version = typeof(Program).Assembly.GetName().Version?.ToString(), time = DateTime.UtcNow }));

app.MapFallback("/api/{**path}", () => Results.NotFound());
app.MapFallbackToFile("index.html");

app.Use(async (context, next) =>
{
    try { await next(); }
    catch (ConflictException ex) { await WriteError(context, 409, ex.Message); }
    catch (UnauthorizedAccessException ex) { await WriteError(context, 403, ex.Message); }
    catch (KeyNotFoundException) { await WriteError(context, 404, "资源不存在"); }
    catch (ArgumentException ex) { await WriteError(context, 400, ex.Message); }
    catch (Microsoft.Data.Sqlite.SqliteException ex) when (ex.SqliteErrorCode == 19) { await WriteError(context, 409, "名称重复或数据违反约束"); }
});

app.Run();

static bool IsLocalSetup(HttpContext context)
{
    var remote = context.Connection.RemoteIpAddress;
    if (remote is null || !IPAddress.IsLoopback(remote.IsIPv4MappedToIPv6 ? remote.MapToIPv4() : remote)) return false;
    var host = context.Request.Host.Host.Trim('[', ']');
    return string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
        || (IPAddress.TryParse(host, out var address) && IPAddress.IsLoopback(address));
}

static async Task SignInAsync(HttpContext context, UserRecord user)
{
    var claims = new[]
    {
        new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()), new Claim(ClaimTypes.Name, user.Username),
        new Claim("display_name", user.DisplayName), new Claim(ClaimTypes.Role, user.Role),
        new Claim("must_change_password", user.MustChangePassword ? "true" : "false")
    };
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
}

static SessionUser CurrentUser(ClaimsPrincipal principal) => new(
    long.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!), principal.Identity!.Name!,
    principal.FindFirstValue("display_name") ?? principal.Identity.Name!, principal.FindFirstValue(ClaimTypes.Role) ?? "user",
    principal.FindFirstValue("must_change_password") == "true");

static SessionUser ToSession(UserRecord user) => new(user.Id, user.Username, user.DisplayName, user.Role, user.MustChangePassword);
static void RequireAdmin(ClaimsPrincipal principal) { if (!principal.IsInRole("admin")) throw new UnauthorizedAccessException("需要管理员权限"); }
static void RequireAdminOrUser(ClaimsPrincipal principal) { if (!principal.Identity?.IsAuthenticated ?? true) throw new UnauthorizedAccessException("需要登录"); }
static void RequireInstalledPrinterSelection(SavePrinterProfileRequest request)
{
    if (!OperatingSystem.IsWindows()) return;
    var printer = WindowsPrinterDiscovery.GetInstalledPrinters().FirstOrDefault(item => string.Equals(item.Name, request.PrinterName, StringComparison.CurrentCultureIgnoreCase));
    if (printer is null) throw new ArgumentException("所选打印机当前不可用，请重新扫描并选择");
    if (!printer.PaperNames.Contains(request.PaperName, StringComparer.CurrentCultureIgnoreCase)) throw new ArgumentException("所选纸张不属于该打印机，请重新选择");
}
static async Task WriteError(HttpContext context, int status, string message)
{
    context.Response.StatusCode = status; context.Response.ContentType = "application/json";
    await context.Response.WriteAsync(JsonSerializer.Serialize(new { error = message }));
}

static string[] GetInstalledFontNames()
{
    var fonts = new SortedSet<string>(StringComparer.CurrentCultureIgnoreCase)
    {
        "Microsoft YaHei", "Microsoft YaHei UI", "SimSun", "SimHei", "KaiTi", "FangSong", "Segoe UI", "Arial", "Consolas"
    };
    if (!OperatingSystem.IsWindows()) return fonts.ToArray();

    foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
    {
        using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
        if (key is null) continue;
        foreach (var registeredName in key.GetValueNames())
        {
            var cleaned = Regex.Replace(registeredName, @"\s*\((TrueType|OpenType|All res)\)\s*$", "", RegexOptions.IgnoreCase);
            foreach (var part in cleaned.Split('&', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
            {
                var family = Regex.Replace(part, @"\s+(Regular|Roman|Bold|Italic|Bold Italic|Light|Semilight|Semibold|Medium|Black|Oblique)$", "", RegexOptions.IgnoreCase).Trim();
                if (family.Length is > 0 and <= 100) fonts.Add(family);
            }
        }
    }
    return fonts.ToArray();
}

static string? FindInstalledFontFile(string family, bool bold, bool italic)
{
    if (string.IsNullOrWhiteSpace(family) || family.Length > 100) return null;
    if (!OperatingSystem.IsWindows())
    {
        var linuxCandidates = new[]
        {
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"
        };
        return linuxCandidates.FirstOrDefault(File.Exists);
    }
    var candidates = new List<(int Score, string Path)>();
    foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
    {
        using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
        if (key is null) continue;
        foreach (var registeredName in key.GetValueNames())
        {
            var cleaned = Regex.Replace(registeredName, @"\s*\((TrueType|OpenType|All res)\)\s*$", "", RegexOptions.IgnoreCase);
            if (!cleaned.Contains(family, StringComparison.CurrentCultureIgnoreCase)) continue;
            var isBold = cleaned.Contains("Bold", StringComparison.OrdinalIgnoreCase) || cleaned.Contains("Semibold", StringComparison.OrdinalIgnoreCase);
            var isItalic = cleaned.Contains("Italic", StringComparison.OrdinalIgnoreCase) || cleaned.Contains("Oblique", StringComparison.OrdinalIgnoreCase);
            var score = (cleaned.StartsWith(family, StringComparison.CurrentCultureIgnoreCase) ? 20 : 0) + (isBold == bold ? 10 : 0) + (isItalic == italic ? 5 : 0) - Math.Abs(cleaned.Length - family.Length);
            if (key.GetValue(registeredName) is not string fileName || string.IsNullOrWhiteSpace(fileName)) continue;
            var path = Path.IsPathRooted(fileName) ? fileName : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), fileName);
            if (File.Exists(path)) candidates.Add((score, path));
        }
    }
    return candidates.OrderByDescending(candidate => candidate.Score).Select(candidate => candidate.Path).FirstOrDefault();
}

static void CleanupPdfPreviews(string directory, TimeSpan minimumAge)
{
    if (!Directory.Exists(directory)) return;
    var cutoff = DateTime.UtcNow.Subtract(minimumAge);
    foreach (var path in Directory.EnumerateFiles(directory, "*.pdf", SearchOption.TopDirectoryOnly))
    {
        try { if (File.GetLastWriteTimeUtc(path) < cutoff) File.Delete(path); }
        catch { }
    }
}

public partial class Program { }
