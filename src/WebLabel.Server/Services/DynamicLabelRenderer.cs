using System.Text.Json;
using System.Text.Json.Nodes;
using System.Globalization;
using PdfSharpCore.Drawing;
using PdfSharpCore.Pdf;
using PdfSharpCore.Fonts;
using WebLabel;

namespace WebLabel.Services;

public sealed class DynamicLabelRenderer
{
    private const double PtPerMm = 72d / 25.4d;
    private readonly ILogger<DynamicLabelRenderer> _logger;

    public DynamicLabelRenderer(ILogger<DynamicLabelRenderer> logger)
    {
        _logger = logger;
        try { GlobalFontSettings.FontResolver = new InstalledFontResolver(); }
        catch (InvalidOperationException) { /* another renderer initialized it first */ }
    }

    public byte[] Render(TemplateRecord template, JsonElement data)
    {
        var content = JsonNode.Parse(template.ContentJson) as JsonObject
            ?? throw new ArgumentException("模板内容格式无效");
        var values = data.ValueKind == JsonValueKind.Object
            ? data.EnumerateObject().ToDictionary(item => item.Name, item => ValueText(item.Value), StringComparer.OrdinalIgnoreCase)
            : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        ReplaceStrings(content, values);
        var objects = content["objects"]?.AsArray() ?? [];
        var document = new PdfDocument();
        var page = document.AddPage();
        page.Width = XUnit.FromMillimeter(template.WidthMm);
        page.Height = XUnit.FromMillimeter(template.HeightMm);
        using var graphics = XGraphics.FromPdfPage(page);
        foreach (var node in objects)
        {
            if (node is not JsonObject item) continue;
            DrawObject(graphics, item, template.HeightMm);
        }
        using var output = new MemoryStream();
        document.Save(output, false);
        return output.ToArray();
    }

    private void DrawObject(XGraphics graphics, JsonObject item, double pageHeightMm)
    {
        var type = item["type"]?.GetValue<string>() ?? "";
        var x = Number(item, "xMm"); var y = Number(item, "yMm");
        var width = Math.Max(.1, Number(item, "widthMm")); var height = Math.Max(.1, Number(item, "heightMm"));
        if (type is "text" or "multiline") AutoSizeText(graphics, item, ref width, ref height);
        if (type == "barcode" && (item["barcodeWidthMode"]?.GetValue<string>() ?? "fixed") == "expand")
        {
            var value = item["value"]?.GetValue<string>() ?? " "; var naturalWidth = Code128B(value).Length * .3; var delta = Math.Max(0, naturalWidth - width); var direction = item["barcodeExpandDirection"]?.GetValue<string>() ?? "right";
            width += delta; if (direction == "left") x -= delta; else if (direction == "both") x -= delta / 2;
        }
        var rotation = Number(item, "rotation");
        var opacity = Math.Clamp(Number(item, "opacity", 1), 0, 1);
        var state = graphics.Save();
        try
        {
            graphics.TranslateTransform((x + width / 2) * PtPerMm, (y + height / 2) * PtPerMm);
            graphics.RotateTransform(rotation);
            graphics.TranslateTransform(-width * PtPerMm / 2, -height * PtPerMm / 2);
            var fill = Color(item["fill"]?.GetValue<string>(), opacity);
            var stroke = new XPen(Color(item["stroke"]?.GetValue<string>() ?? "#171918", opacity), Math.Max(.1, Number(item, "strokeWidthMm", .3)) * PtPerMm);
            var rect = new XRect(0, 0, width * PtPerMm, height * PtPerMm);
            switch (type)
            {
                case "text":
                case "multiline":
                    DrawText(graphics, item, rect, type == "multiline");
                    break;
                case "rect":
                    if (fill is null) graphics.DrawRectangle(stroke, rect);
                    else graphics.DrawRectangle(stroke, fill, rect);
                    break;
                case "ellipse":
                    if (fill is null) graphics.DrawEllipse(stroke, rect);
                    else graphics.DrawEllipse(stroke, fill, rect);
                    break;
                case "line":
                    graphics.DrawLine(stroke, 0, height * PtPerMm / 2, width * PtPerMm, height * PtPerMm / 2);
                    break;
                case "barcode":
                    DrawBarcode(graphics, item, rect, opacity);
                    break;
                case "image":
                    DrawImage(graphics, item, rect);
                    break;
            }
        }
        finally { graphics.Restore(state); }
    }

    private static void DrawText(XGraphics graphics, JsonObject item, XRect rect, bool multiline)
    {
        var text = ResolveDateTokens(item["text"]?.GetValue<string>() ?? "");
        var family = item["fontFamily"]?.GetValue<string>() ?? "Arial";
        var size = Math.Max(1, Number(item, "fontSizePt", 12));
        var styleText = item["fontStyle"]?.GetValue<string>() ?? "";
        var style = XFontStyle.Regular;
        if (styleText.Contains("bold", StringComparison.OrdinalIgnoreCase)) style |= XFontStyle.Bold;
        if (styleText.Contains("italic", StringComparison.OrdinalIgnoreCase)) style |= XFontStyle.Italic;
        var padding = Math.Max(0, Number(item, "textPaddingMm")) * PtPerMm; var contentRect = new XRect(rect.X + padding, rect.Y + padding, Math.Max(1, rect.Width - padding * 2), Math.Max(1, rect.Height - padding * 2));
        var mode = item["textFit"]?.GetValue<string>() ?? "none";
        if (mode == "shrink")
        {
            var minimum = Math.Max(4, Number(item, "minFontSizePt", 6));
            while (size > minimum && graphics.MeasureString(text.ReplaceLineEndings(" "), new XFont(family, size, style)).Width > contentRect.Width) size -= .25;
            size = Math.Max(minimum, size);
        }
        size = Math.Min(size, Math.Max(4, contentRect.Height / 1.2));
        var font = new XFont(family, size, style);
        if (item["textBackground"]?.GetValue<string>() is { } background && !background.Equals("transparent", StringComparison.OrdinalIgnoreCase)) graphics.DrawRectangle(Color(background, 1) ?? XBrushes.White, rect);
        var align = (item["align"]?.GetValue<string>() ?? "left") switch
        {
            "center" => XStringAlignment.Center,
            "right" => XStringAlignment.Far,
            _ => XStringAlignment.Near
        };
        var format = new XStringFormat { Alignment = align, LineAlignment = XLineAlignment.Center };
        if (!multiline) text = text.ReplaceLineEndings(" ");
        if (mode == "ellipsis" || (mode == "none" && !multiline)) text = Ellipsize(text, graphics, font, contentRect.Width);
        graphics.DrawString(text, font, Color(item["fill"]?.GetValue<string>(), 1) ?? XBrushes.Black, contentRect, format);
    }

    private static void AutoSizeText(XGraphics graphics, JsonObject item, ref double widthMm, ref double heightMm)
    {
        var mode = item["textAutoSize"]?.GetValue<string>() ?? "fixed";
        if (mode == "fixed") return;
        var text = ResolveDateTokens(item["text"]?.GetValue<string>() ?? "");
        var family = item["fontFamily"]?.GetValue<string>() ?? "Arial";
        var size = Math.Max(1, Number(item, "fontSizePt", 12));
        var styleText = item["fontStyle"]?.GetValue<string>() ?? "";
        var style = XFontStyle.Regular;
        if (styleText.Contains("bold", StringComparison.OrdinalIgnoreCase)) style |= XFontStyle.Bold;
        if (styleText.Contains("italic", StringComparison.OrdinalIgnoreCase)) style |= XFontStyle.Italic;
        var font = new XFont(family, size, style);
        var padding = Math.Max(0, Number(item, "textPaddingMm"));
        var requiredWidth = text.Split('\n').Select(line => graphics.MeasureString(line, font).Width / PtPerMm).DefaultIfEmpty(0).Max() + padding * 2;
        var requiredHeight = text.Split('\n').Length * size * 1.2 / PtPerMm + padding * 2;
        if (mode is "width" or "both") widthMm = Math.Max(widthMm, requiredWidth);
        if (mode is "height" or "both") heightMm = Math.Max(heightMm, requiredHeight);
    }

    private static void DrawBarcode(XGraphics graphics, JsonObject item, XRect rect, double opacity)
    {
        var value = item["value"]?.GetValue<string>() ?? " ";
        var pattern = Code128B(value);
        var module = rect.Width / pattern.Length;
        var black = new XSolidBrush(XColor.FromArgb((int)Math.Round(opacity * 255), 0, 0, 0));
        var cursor = 0d;
        var textSize = Math.Max(1, Number(item, "barcodeFontSizePt", 10));
        var textGap = (item["barcodeShowText"]?.GetValue<bool>() ?? true) ? Math.Max(0, Number(item, "barcodeTextGapMm", 1)) * PtPerMm : 0;
        var textHeight = (item["barcodeShowText"]?.GetValue<bool>() ?? true) ? textSize * 1.45 : 0;
        var barHeight = Math.Max(PtPerMm, rect.Height - textHeight - textGap);
        for (var i = 0; i < pattern.Length; i++)
        {
            var width = module * (pattern[i] - '0');
            if ((i & 1) == 0) graphics.DrawRectangle(black, cursor, 0, width, barHeight);
            cursor += width;
        }
        if (item["barcodeShowText"]?.GetValue<bool>() ?? true)
        {
            var font = new XFont(item["barcodeFontFamily"]?.GetValue<string>() ?? "Arial", textSize);
            graphics.DrawString(value, font, black, new XRect(0, barHeight + textGap, rect.Width, textHeight), new XStringFormat { Alignment = XStringAlignment.Center, LineAlignment = XLineAlignment.Center });
        }
    }

    private static void DrawImage(XGraphics graphics, JsonObject item, XRect rect)
    {
        if (item["pdfAssetId"] is not null)
            throw new ArgumentException("动态打印暂不支持包含 PDF 导入组件的模板，请使用文本、条码和普通图片组件");
        var dataUrl = item["dataUrl"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(dataUrl) || !dataUrl.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)) return;
        var comma = dataUrl.IndexOf(',');
        if (comma < 0) return;
        var bytes = Convert.FromBase64String(dataUrl[(comma + 1)..]);
        using var stream = new MemoryStream(bytes);
        using var image = XImage.FromStream(() => stream);
        graphics.DrawImage(image, rect);
    }

    private static void ReplaceStrings(JsonNode node, IReadOnlyDictionary<string, string> values)
    {
        if (node is JsonObject obj)
        {
            foreach (var property in obj.ToArray())
            {
                if (property.Value is JsonValue value && value.TryGetValue<string>(out var text))
                    obj[property.Key] = Replace(text, values);
                else if (property.Value is not null) ReplaceStrings(property.Value, values);
            }
        }
        else if (node is JsonArray array)
        {
            foreach (var child in array.Where(item => item is not null).Cast<JsonNode>()) ReplaceStrings(child, values);
        }
    }

    private static string Replace(string text, IReadOnlyDictionary<string, string> values)
    {
        return System.Text.RegularExpressions.Regex.Replace(text, @"\{\{\s*([^{}]+?)\s*\}\}", match =>
        {
            var field = match.Groups[1].Value.Trim();
            return IsDateFormat(field) ? DateTime.Now.ToString(field, CultureInfo.InvariantCulture) : values.TryGetValue(field, out var value) ? value : "";
        });
    }

    private static string ResolveDateTokens(string text) => Replace(text, new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase));
    private static bool IsDateFormat(string value) => System.Text.RegularExpressions.Regex.IsMatch(value, @"[yMdHhms]") && System.Text.RegularExpressions.Regex.IsMatch(value, @"^[yMdHhms年月日时分秒:\-/\s]+$");
    private static string Ellipsize(string text, XGraphics graphics, XFont font, double width) { if (graphics.MeasureString(text, font).Width <= width) return text; var chars = text.ToCharArray().ToList(); while (chars.Count > 0 && graphics.MeasureString(new string(chars.ToArray()) + "…", font).Width > width) chars.RemoveAt(chars.Count - 1); return new string(chars.ToArray()) + "…"; }

    private static string ValueText(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString() ?? "",
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        JsonValueKind.Null => "",
        _ => value.ToString()
    };

    private static double Number(JsonObject item, string name, double fallback = 0) =>
        item[name]?.GetValue<double?>() ?? fallback;

    private static XBrush? Color(string? value, double opacity)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Equals("transparent", StringComparison.OrdinalIgnoreCase)) return null;
        var text = value.Trim().TrimStart('#');
        if (text.Length != 6 || !int.TryParse(text, System.Globalization.NumberStyles.HexNumber, null, out var rgb)) return null;
        return new XSolidBrush(XColor.FromArgb((int)Math.Round(opacity * 255), (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb));
    }

    private static string Code128B(string value)
    {
        var patterns = new[]
        {
            "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"
        };
        var codes = value.Select(ch => Math.Clamp(ch - 32, 0, 94)).ToList();
        var checksum = 104 + codes.Select((code, index) => code * (index + 1)).Sum();
        return patterns[104] + string.Concat(codes.Select(code => patterns[code])) + patterns[checksum % 103] + patterns[106];
    }
}
