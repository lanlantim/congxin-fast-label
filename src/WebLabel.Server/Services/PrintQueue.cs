using System.Diagnostics;
using System.Threading.Channels;
using WebLabel.Data;

namespace WebLabel.Services;

public sealed record QueuedPrintJob(long JobId, PrinterProfile Profile, int Copies, string PdfPath);

public sealed class PrintQueue
{
    private readonly Channel<QueuedPrintJob> _channel = Channel.CreateBounded<QueuedPrintJob>(new BoundedChannelOptions(200)
    {
        FullMode = BoundedChannelFullMode.Wait,
        SingleReader = true,
        SingleWriter = false
    });

    public bool Enqueue(QueuedPrintJob job) => _channel.Writer.TryWrite(job);
    public IAsyncEnumerable<QueuedPrintJob> ReadAllAsync(CancellationToken token) => _channel.Reader.ReadAllAsync(token);
}

public sealed class PrintWorker(PrintQueue queue, AppDatabase database, IConfiguration configuration, IWebHostEnvironment environment, ILogger<PrintWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var job in queue.ReadAllAsync(stoppingToken))
        {
            await ProcessAsync(job, stoppingToken);
        }
    }

    private async Task ProcessAsync(QueuedPrintJob job, CancellationToken token)
    {
        await database.UpdatePrintJobAsync(job.JobId, "printing");
        try
        {
            var root = environment.ContentRootPath;
            var bundled = Path.Combine(root, "third-party", "SumatraPDF.exe");
            var toolsOverride = Path.Combine(root, "tools", "SumatraPDF.exe");
            var configured = configuration["SumatraPdfPath"];
            var executable = string.IsNullOrWhiteSpace(configured) ? toolsOverride : Path.GetFullPath(configured, root);
            // Older configurations explicitly name the former default in tools/.
            if (string.Equals(executable, toolsOverride, StringComparison.OrdinalIgnoreCase) && !File.Exists(executable)) executable = bundled;
            if (!File.Exists(executable)) throw new FileNotFoundException("未找到 SumatraPDF.exe，请检查发行包是否完整或 SumatraPdfPath 是否正确", executable);

            var printData = Path.Combine(database.DataDirectory, "sumatrapdf");
            Directory.CreateDirectory(printData);

            var settings = BuildSettings(job.Profile, job.Copies);
            var start = new ProcessStartInfo
            {
                FileName = executable,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                WorkingDirectory = Path.GetDirectoryName(executable)!
            };
            start.ArgumentList.Add("-appdata");
            start.ArgumentList.Add(printData);
            start.ArgumentList.Add("-print-to");
            start.ArgumentList.Add(job.Profile.PrinterName);
            start.ArgumentList.Add("-print-settings");
            start.ArgumentList.Add(settings);
            start.ArgumentList.Add("-silent");
            start.ArgumentList.Add(job.PdfPath);

            logger.LogInformation("Submitting print job {JobId} to {Printer} with settings {Settings}", job.JobId, job.Profile.PrinterName, settings);
            using var process = Process.Start(start) ?? throw new InvalidOperationException("无法启动 SumatraPDF");
            await process.WaitForExitAsync(token);
            var stderr = await process.StandardError.ReadToEndAsync(token);
            if (process.ExitCode == 0)
                await database.UpdatePrintJobAsync(job.JobId, "submitted", 0);
            else
                await database.UpdatePrintJobAsync(job.JobId, "failed", process.ExitCode, string.IsNullOrWhiteSpace(stderr) ? $"SumatraPDF 退出码 {process.ExitCode}" : stderr[..Math.Min(stderr.Length, 1000)]);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Print job {JobId} failed", job.JobId);
            await database.UpdatePrintJobAsync(job.JobId, "failed", null, ex.Message);
        }
    }

    public static string BuildSettings(PrinterProfile profile, int copies)
    {
        var settings = new List<string> { profile.ScaleMode };
        if (!string.IsNullOrWhiteSpace(profile.PaperName)) settings.Add($"paper={profile.PaperName.Trim()}");
        if (profile.Orientation is "portrait" or "landscape") settings.Add(profile.Orientation);
        // The uploaded PDF is already imposed on a paper-sized page.
        if (profile.Monochrome) settings.Add("monochrome");
        settings.Add($"{copies}x");
        if (!string.IsNullOrWhiteSpace(profile.ExtraSettings))
            settings.AddRange(profile.ExtraSettings.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries));
        return string.Join(',', settings);
    }
}
