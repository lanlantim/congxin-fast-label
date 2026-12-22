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
            var configured = configuration["SumatraPdfPath"] ?? "tools/SumatraPDF.exe";
            var executable = Path.IsPathRooted(configured) ? configured : Path.GetFullPath(Path.Combine(environment.ContentRootPath, configured));
            if (!File.Exists(executable)) throw new FileNotFoundException("未找到 SumatraPDF.exe，请将其放入 tools 目录", executable);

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
        // The uploaded PDF is already imposed on a paper-sized page. Sumatra's
        // `center` is horizontal-only and is unsupported by the deployed 3.5.x.
        if (profile.Monochrome) settings.Add("monochrome");
        settings.Add($"{copies}x");
        if (!string.IsNullOrWhiteSpace(profile.ExtraSettings))
            settings.AddRange(profile.ExtraSettings.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries));
        return string.Join(',', settings);
    }
}
