using System.ComponentModel;
using System.Runtime.InteropServices;

namespace WebLabel.Services;

public sealed record InstalledPaper(string Name, double WidthMm, double HeightMm);
public sealed record InstalledPrinter(string Name, string[] PaperNames, InstalledPaper[] Papers);

public static class WindowsPrinterDiscovery
{
    private const uint PrinterEnumLocal = 0x00000002;
    private const uint PrinterEnumConnections = 0x00000004;
    private const short DcPaperNames = 16;
    private const short DcPaperSize = 3;
    private const int PaperNameCharacters = 64;

    public static InstalledPrinter[] GetInstalledPrinters()
    {
        if (!OperatingSystem.IsWindows()) return [];
        var names = EnumeratePrinterNames();
        return names.Select(name =>
            {
                var papers = GetPapers(name);
                return new InstalledPrinter(name, papers.Select(paper => paper.Name).ToArray(), papers);
            })
            .OrderBy(printer => printer.Name, StringComparer.CurrentCultureIgnoreCase)
            .ToArray();
    }

    private static string[] EnumeratePrinterNames()
    {
        var flags = PrinterEnumLocal | PrinterEnumConnections;
        EnumPrinters(flags, null, 4, IntPtr.Zero, 0, out var needed, out _);
        if (needed == 0) return [];
        var buffer = Marshal.AllocHGlobal(checked((int)needed));
        try
        {
            if (!EnumPrinters(flags, null, 4, buffer, needed, out _, out var returned))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "无法枚举 Windows 打印机");
            var size = Marshal.SizeOf<PrinterInfo4>();
            var result = new SortedSet<string>(StringComparer.CurrentCultureIgnoreCase);
            for (var index = 0; index < returned; index++)
            {
                var info = Marshal.PtrToStructure<PrinterInfo4>(IntPtr.Add(buffer, checked((int)index * size)));
                var name = Marshal.PtrToStringUni(info.PrinterName)?.Trim();
                if (!string.IsNullOrEmpty(name)) result.Add(name);
            }
            return result.ToArray();
        }
        finally { Marshal.FreeHGlobal(buffer); }
    }

    private static InstalledPaper[] GetPapers(string printerName)
    {
        var count = DeviceCapabilities(printerName, null, DcPaperNames, IntPtr.Zero, IntPtr.Zero);
        if (count <= 0) return [];
        var nameBytes = checked(count * PaperNameCharacters * sizeof(char));
        var nameBuffer = Marshal.AllocHGlobal(nameBytes);
        var sizeBuffer = Marshal.AllocHGlobal(checked(count * Marshal.SizeOf<PaperPoint>()));
        try
        {
            Marshal.Copy(new byte[nameBytes], 0, nameBuffer, nameBytes);
            var actual = DeviceCapabilities(printerName, null, DcPaperNames, nameBuffer, IntPtr.Zero);
            if (actual <= 0) return [];
            var sizeCount = DeviceCapabilities(printerName, null, DcPaperSize, sizeBuffer, IntPtr.Zero);
            var papers = new List<InstalledPaper>();
            for (var index = 0; index < actual; index++)
            {
                var paper = Marshal.PtrToStringUni(IntPtr.Add(nameBuffer, index * PaperNameCharacters * sizeof(char)))?.Trim();
                if (string.IsNullOrWhiteSpace(paper)) continue;
                var size = index < sizeCount ? Marshal.PtrToStructure<PaperPoint>(IntPtr.Add(sizeBuffer, index * Marshal.SizeOf<PaperPoint>())) : default;
                papers.Add(new InstalledPaper(paper, size.X / 10d, size.Y / 10d));
            }
            return papers.OrderBy(paper => paper.Name, StringComparer.CurrentCultureIgnoreCase).ToArray();
        }
        finally { Marshal.FreeHGlobal(nameBuffer); Marshal.FreeHGlobal(sizeBuffer); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PaperPoint { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PrinterInfo4
    {
        public IntPtr PrinterName;
        public IntPtr ServerName;
        public uint Attributes;
    }

    [DllImport("winspool.drv", EntryPoint = "EnumPrintersW", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumPrinters(uint flags, string? name, uint level, IntPtr buffer, uint bufferSize, out uint needed, out uint returned);

    [DllImport("winspool.drv", EntryPoint = "DeviceCapabilitiesW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int DeviceCapabilities(string device, string? port, short capability, IntPtr output, IntPtr devMode);
}
