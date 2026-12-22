using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using WebLabel;
using WebLabel.Services;
using Xunit;

namespace WebLabel.Server.Tests;

public sealed class DynamicLabelRendererTests
{
    [Fact]
    public void ReplacesValuesAndProducesPdf()
    {
        var template = new TemplateRecord
        {
            Id = 1,
            Name = "动态测试",
            WidthMm = 60,
            HeightMm = 60,
            ContentJson = """
                {"schemaVersion":1,"objects":[
                  {"id":"t","type":"text","xMm":2,"yMm":2,"widthMm":50,"heightMm":8,"rotation":0,"text":"订单 {{orderNo}}","fontFamily":"Arial","fontSizePt":12},
                  {"id":"b","type":"barcode","xMm":2,"yMm":15,"widthMm":50,"heightMm":15,"rotation":0,"value":"{{tracking}}","barcodeShowText":true}
                ]}
                """
        };
        var renderer = new DynamicLabelRenderer(NullLogger<DynamicLabelRenderer>.Instance);
        var pdf = renderer.Render(template, JsonSerializer.SerializeToElement(new { orderNo = "SO-001", tracking = "YT123456" }));
        Assert.True(pdf.Length > 100);
        Assert.Equal("%PDF-", System.Text.Encoding.ASCII.GetString(pdf, 0, 5));
    }
}
