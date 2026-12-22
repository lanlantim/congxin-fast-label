using PdfSharpCore.Drawing;
using PdfSharpCore.Pdf;
using PdfSharpCore.Pdf.IO;

namespace WebLabel.Services;

/// Places a label-sized PDF on the configured printer paper. The label PDF is
/// kept unchanged; this only creates the paper-sized carrier page.
public static class PaperPdfComposer
{
    private const double PtPerMm = 72d / 25.4d;

    public static byte[] Compose(byte[] labelPdf, double labelWidthMm, double labelHeightMm, InstalledPaper paper, PrinterProfile profile)
    {
        var normal = Math.Min(paper.WidthMm / labelWidthMm, paper.HeightMm / labelHeightMm);
        var rotatedScore = Math.Min(paper.WidthMm / labelHeightMm, paper.HeightMm / labelWidthMm);
        var rotated = rotatedScore > normal + .0001;
        var placedWidth = rotated ? labelHeightMm : labelWidthMm;
        var placedHeight = rotated ? labelWidthMm : labelHeightMm;
        var fit = Math.Min(paper.WidthMm / placedWidth, paper.HeightMm / placedHeight);
        var scale = profile.ScaleMode == "fit" ? fit : profile.ScaleMode == "shrink" ? Math.Min(1, fit) : 1;
        var contentWidth = placedWidth * scale; var contentHeight = placedHeight * scale;
        var x = profile.Centered ? (paper.WidthMm - contentWidth) / 2 : 0;
        var y = profile.Centered ? (paper.HeightMm - contentHeight) / 2 : 0;
        var sourcePath = Path.GetTempFileName();
        try
        {
            File.WriteAllBytes(sourcePath, labelPdf);
            using var source = PdfReader.Open(sourcePath, PdfDocumentOpenMode.Import);
            using var output = new PdfDocument();
            var page = output.AddPage(); page.Width = XUnit.FromMillimeter(paper.WidthMm); page.Height = XUnit.FromMillimeter(paper.HeightMm);
            using var graphics = XGraphics.FromPdfPage(page);
            var form = XPdfForm.FromFile(sourcePath);
            graphics.Save();
            if (rotated)
            {
                graphics.TranslateTransform((x + contentWidth) * PtPerMm, y * PtPerMm);
                graphics.RotateTransform(90);
                graphics.DrawImage(form, 0, 0, contentHeight * PtPerMm, contentWidth * PtPerMm);
            }
            else graphics.DrawImage(form, x * PtPerMm, y * PtPerMm, contentWidth * PtPerMm, contentHeight * PtPerMm);
            graphics.Restore();
            using var result = new MemoryStream(); output.Save(result, false); return result.ToArray();
        }
        finally { try { File.Delete(sourcePath); } catch { } }
    }
}
