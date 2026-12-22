using System.Diagnostics;
using System.Text.Json;

namespace WebLabel.Services;

public sealed record WindowsPrintJob(string PrinterName, int JobId, string DocumentName, string UserName, string Status, string Submitted, int? Pages, long? Size);

public sealed class WindowsPrintQueueService(ILogger<WindowsPrintQueueService> logger)
{
    public async Task<IReadOnlyList<WindowsPrintJob>> GetJobsAsync(CancellationToken token)
    {
        if (!OperatingSystem.IsWindows()) return [];
        const string script = "$ErrorActionPreference='SilentlyContinue'; Get-Printer | ForEach-Object { $p=$_.Name; Get-PrintJob -PrinterName $p | ForEach-Object { [pscustomobject]@{PrinterName=$p;JobId=$_.ID;DocumentName=$_.DocumentName;UserName=$_.UserName;Status=[string]$_.JobStatus;Submitted=[string]$_.Submitted;Pages=$_.PagesPrinted;Size=$_.Size} } } | ConvertTo-Json -Compress";
        var output = await RunPowerShellAsync(script, token);
        if (string.IsNullOrWhiteSpace(output)) return [];
        try
        {
            using var json = JsonDocument.Parse(output);
            IEnumerable<JsonElement> rows = json.RootElement.ValueKind == JsonValueKind.Array ? json.RootElement.EnumerateArray() : new[] { json.RootElement };
            return rows.Select(row => new WindowsPrintJob(
                ReadString(row, "PrinterName"), ReadInt(row, "JobId"), ReadString(row, "DocumentName"), ReadString(row, "UserName"), ReadString(row, "Status"), ReadString(row, "Submitted"), ReadNullableInt(row, "Pages"), ReadNullableLong(row, "Size"))).ToArray();
        }
        catch (JsonException ex) { logger.LogWarning(ex, "Windows print queue returned invalid JSON"); return []; }
    }

    public async Task CancelAsync(string printerName, int jobId, CancellationToken token)
    {
        if (!OperatingSystem.IsWindows()) throw new InvalidOperationException("仅 Windows 支持取消打印任务");
        if (string.IsNullOrWhiteSpace(printerName) || printerName.Length > 512 || printerName.Contains('\'')) throw new ArgumentException("无效的打印机名称");
        var escaped = printerName.Replace("`", "``");
        await RunPowerShellAsync($"Remove-PrintJob -PrinterName '{escaped}' -ID {jobId} -Confirm:$false", token);
    }

    private static async Task<string> RunPowerShellAsync(string script, CancellationToken token)
    {
        using var process = Process.Start(new ProcessStartInfo { FileName = "powershell.exe", Arguments = $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"{script.Replace("\"", "`\"")}\"", UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true }) ?? throw new InvalidOperationException("无法启动 Windows 打印队列查询");
        var output = await process.StandardOutput.ReadToEndAsync(token); var error = await process.StandardError.ReadToEndAsync(token); await process.WaitForExitAsync(token);
        if (process.ExitCode != 0) throw new InvalidOperationException(string.IsNullOrWhiteSpace(error) ? "Windows 打印队列操作失败" : error.Trim());
        return output;
    }

    private static string ReadString(JsonElement row, string name) => row.TryGetProperty(name, out var value) ? value.ToString() : "";
    private static int ReadInt(JsonElement row, string name) => row.TryGetProperty(name, out var value) && value.TryGetInt32(out var result) ? result : 0;
    private static int? ReadNullableInt(JsonElement row, string name) => row.TryGetProperty(name, out var value) && value.TryGetInt32(out var result) ? result : null;
    private static long? ReadNullableLong(JsonElement row, string name) => row.TryGetProperty(name, out var value) && value.TryGetInt64(out var result) ? result : null;
}
