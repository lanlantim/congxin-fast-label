using WebLabel;
using WebLabel.Services;
using Xunit;

namespace WebLabel.Server.Tests;

public sealed class PrintSettingsTests
{
    [Fact]
    public void BuildsExpectedSumatraSettings()
    {
        var profile = new PrinterProfile
        {
            PrinterName = "TSC TE244",
            PaperName = "100mm x 150mm",
            ScaleMode = "noscale",
            Orientation = "portrait",
            Centered = true,
            Monochrome = true,
            ExtraSettings = "simplex,ignore-pdf-print-settings"
        };

        var result = PrintWorker.BuildSettings(profile, 2);

        Assert.Equal("noscale,paper=100mm x 150mm,portrait,monochrome,2x,simplex,ignore-pdf-print-settings", result);
    }

    [Fact]
    public void OmitsAutomaticOrientationAndOptionalFlags()
    {
        var profile = new PrinterProfile { PaperName = "A4", ScaleMode = "fit", Orientation = "auto" };

        Assert.Equal("fit,paper=A4,1x", PrintWorker.BuildSettings(profile, 1));
    }
}
