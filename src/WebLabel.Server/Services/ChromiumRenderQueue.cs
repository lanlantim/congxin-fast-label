using Microsoft.Playwright;

namespace WebLabel.Services;

/// Owns one reusable Chromium process and bounds render concurrency. Each job
/// receives an isolated browser context/page, which prevents dynamic data from
/// leaking between simultaneous API requests.
public sealed class ChromiumRenderQueue : IAsyncDisposable
{
    private readonly SemaphoreSlim _slots = new(2, 2);
    private readonly SemaphoreSlim _browserLock = new(1, 1);
    private readonly ILogger<ChromiumRenderQueue> _logger;
    private IPlaywright? _playwright;
    private IBrowser? _browser;
    private int _jobs;

    public ChromiumRenderQueue(ILogger<ChromiumRenderQueue> logger) => _logger = logger;

    public async Task<byte[]> RenderAsync(Func<IPage, Task<byte[]>> render, CancellationToken token)
    {
        await _slots.WaitAsync(token);
        try
        {
            var browser = await GetBrowserAsync(token);
            await using var context = await browser.NewContextAsync();
            var page = await context.NewPageAsync();
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(TimeSpan.FromSeconds(45));
                var result = await render(page).WaitAsync(timeout.Token);
                if (Interlocked.Increment(ref _jobs) >= 100) await RestartAsync();
                return result;
            }
            finally { await page.CloseAsync(); }
        }
        catch (Exception ex) when (ex is PlaywrightException or TimeoutException or OperationCanceledException)
        {
            _logger.LogWarning(ex, "Chromium PDF rendering failed");
            await RestartAsync();
            throw;
        }
        finally { _slots.Release(); }
    }

    private async Task<IBrowser> GetBrowserAsync(CancellationToken token)
    {
        if (_browser is { IsConnected: true }) return _browser;
        await _browserLock.WaitAsync(token);
        try
        {
            if (_browser is { IsConnected: true }) return _browser;
            if (_playwright is null)
            {
                // Single-file publishes leave the Playwright driver beside the executable.
                if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("PLAYWRIGHT_DRIVER_SEARCH_PATH")))
                    Environment.SetEnvironmentVariable("PLAYWRIGHT_DRIVER_SEARCH_PATH", AppContext.BaseDirectory);
                _playwright = await Playwright.CreateAsync();
            }
            _browser = await _playwright.Chromium.LaunchAsync(new BrowserTypeLaunchOptions { Headless = true });
            _jobs = 0;
            return _browser;
        }
        finally { _browserLock.Release(); }
    }

    private async Task RestartAsync()
    {
        await _browserLock.WaitAsync();
        try
        {
            if (_browser is not null) await _browser.CloseAsync();
            _browser = null; _jobs = 0;
        }
        catch (Exception ex) { _logger.LogWarning(ex, "Unable to restart Chromium"); }
        finally { _browserLock.Release(); }
    }

    public async ValueTask DisposeAsync()
    {
        await RestartAsync();
        if (_playwright is not null) _playwright.Dispose();
        _slots.Dispose(); _browserLock.Dispose();
    }
}
