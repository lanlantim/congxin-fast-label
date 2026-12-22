using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using PdfSharpCore.Fonts;

namespace WebLabel.Services;

/// PdfSharpCore otherwise may substitute a different face for a family name.
/// Resolve the exact installed Windows font file so integration PDFs match the editor.
public sealed class InstalledFontResolver : IFontResolver
{
    private readonly ConcurrentDictionary<string, string> _faces = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, byte[]> _bytes = new(StringComparer.OrdinalIgnoreCase);
    private readonly string _fallback;

    public InstalledFontResolver()
    {
        _fallback = FindFonts().FirstOrDefault(File.Exists) ?? string.Empty;
        foreach (var entry in ReadInstalledFonts())
        {
            foreach (var bold in new[] { false, true })
            foreach (var italic in new[] { false, true })
            {
                var key = Key(entry.Family, bold, italic);
                if (!_faces.ContainsKey(key)) _faces[key] = entry.Path;
                else if (Score(entry, bold, italic) > ScoreForPath(_faces[key], bold, italic)) _faces[key] = entry.Path;
            }
        }
    }

    public string DefaultFontName => "Arial";

    public FontResolverInfo ResolveTypeface(string familyName, bool isBold, bool isItalic)
    {
        var key = Key(familyName, isBold, isItalic);
        if (!_faces.ContainsKey(key))
        {
            var match = _faces.Keys.FirstOrDefault(item => item.StartsWith($"{Normalize(familyName)}|", StringComparison.OrdinalIgnoreCase));
            if (match is not null) key = match;
            else key = Key("__fallback", false, false);
        }
        if (!_faces.ContainsKey(key) && !string.IsNullOrWhiteSpace(_fallback)) _faces[key] = _fallback;
        return new FontResolverInfo(key);
    }

    public byte[] GetFont(string faceName)
    {
        if (_bytes.TryGetValue(faceName, out var cached)) return cached;
        if (!_faces.TryGetValue(faceName, out var path) || !File.Exists(path)) path = _fallback;
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) throw new InvalidOperationException($"找不到字体文件：{faceName}");
        var bytes = File.ReadAllBytes(path);
        _bytes[faceName] = bytes;
        return bytes;
    }

    private static string Key(string family, bool bold, bool italic) => $"{Normalize(family)}|{bold}|{italic}";
    private static string Normalize(string value) => Regex.Replace(value ?? string.Empty, @"\s+", "").ToLowerInvariant();

    private static IEnumerable<(string Family, string Path, bool Bold, bool Italic)> ReadInstalledFonts()
    {
        if (!OperatingSystem.IsWindows())
        {
            foreach (var path in FindFonts()) yield return ("Arial", path, false, false);
            yield break;
        }
        foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
        {
            using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
            if (key is null) continue;
            foreach (var name in key.GetValueNames())
            {
                if (key.GetValue(name) is not string fileName) continue;
                var path = Path.IsPathRooted(fileName) ? fileName : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), fileName);
                if (!File.Exists(path)) continue;
                var cleaned = Regex.Replace(name, @"\s*\((TrueType|OpenType|All res)\)\s*$", "", RegexOptions.IgnoreCase);
                var bold = Regex.IsMatch(cleaned, "Bold|Semibold|Demi", RegexOptions.IgnoreCase);
                var italic = Regex.IsMatch(cleaned, "Italic|Oblique", RegexOptions.IgnoreCase);
                var family = Regex.Replace(cleaned, @"\s+(Regular|Roman|Bold|Italic|Bold Italic|Light|Semilight|Semibold|Medium|Black|Oblique)$", "", RegexOptions.IgnoreCase).Trim();
                if (!string.IsNullOrWhiteSpace(family)) yield return (family, path, bold, italic);
            }
        }
    }

    private static int Score((string Family, string Path, bool Bold, bool Italic) entry, bool bold, bool italic) => (entry.Bold == bold ? 10 : 0) + (entry.Italic == italic ? 5 : 0);
    private static int ScoreForPath(string path, bool bold, bool italic) => (Regex.IsMatch(path, "Bold|Semibold|Demi", RegexOptions.IgnoreCase) == bold ? 10 : 0) + (Regex.IsMatch(path, "Italic|Oblique", RegexOptions.IgnoreCase) == italic ? 5 : 0);
    private static IEnumerable<string> FindFonts() => OperatingSystem.IsWindows()
        ? new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), "arial.ttf"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), "msyh.ttc") }
        : new[] { "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf" };
}
