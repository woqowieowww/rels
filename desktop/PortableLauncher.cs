using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Рельс")]
[assembly: AssemblyDescription("Система покупки ЖД-билетов")]
[assembly: AssemblyProduct("Рельс")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class PortableLauncher
{
    [STAThread]
    private static int Main()
    {
        var runtime = Path.Combine(Path.GetTempPath(), "Rels-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(runtime);
            using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Rels.Payload"))
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
            {
                archive.ExtractToDirectory(runtime);
            }

            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(runtime, "python", "python.exe"),
                Arguments = "-B \"" + Path.Combine(runtime, "app", "desktop", "portable.py") + "\"",
                WorkingDirectory = runtime,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using (var app = Process.Start(start))
            {
                app.WaitForExit();
                if (app.ExitCode == 0)
                    return 0;
                throw new InvalidOperationException("Код завершения: " + app.ExitCode);
            }
        }
        catch (Exception error)
        {
            MessageBox.Show("Не удалось запустить или завершить «Рельс».\n\n" + error.Message +
                            "\n\nЖурналы: %LOCALAPPDATA%\\Rels\\app.log и postgres.log.",
                            "Рельс", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            try { Directory.Delete(runtime, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
