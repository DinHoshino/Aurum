// Test-only, never shipped with the app. A non-persistent, private WASAPI
// session emits a sub-audible calibration signal at -114 dBFS or less. The
// volume interface comes *only* from this fixture's own IAudioClient.
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
[StructLayout(LayoutKind.Sequential, Pack=2)]
internal struct Format {
    public ushort encoding, channels;
    public uint rate, bytesPerSecond;
    public ushort alignment, bits, extra;
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] internal class Enumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IEnum {
    void Skip();
    void GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IDevice {
    void Activate(ref Guid iid, uint context, IntPtr args, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}
[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IClient {
    void Initialize(int mode, uint flags, long duration, long period, ref Format format, ref Guid session);
    void GetBufferSize(out int frames);
    void Latency();
    void GetCurrentPadding(out int frames);
    void IsSupported();
    void MixFormat();
    void Period();
    void Start();
    void Stop();
    void Reset();
    void SetEvent();
    void GetService(ref Guid id, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}
[ComImport, Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IRender {
    void GetBuffer(int n, out IntPtr block);
    void ReleaseBuffer(int n, uint flags);
}
[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IOwnVolume {
    void SetMasterVolume(float level, ref Guid context);
    void GetMasterVolume(out float level);
    void SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, ref Guid context);
}
internal static class Fixture {
    private static volatile string command = "probe";
    [MTAThread] public static void Main() {
        var reader = new Thread(delegate(){
            string text;
            while ((text = Console.ReadLine()) != null) command = text;
            command = "exit";
        });
        reader.IsBackground = true;
        reader.Start();
        IDevice dev;
        ((IEnum)new Enumerator()).GetDefaultAudioEndpoint(0,1,out dev);
        object obj;
        Guid id = typeof(IClient).GUID;
        dev.Activate(ref id,23,IntPtr.Zero,out obj);
        IClient client = (IClient)obj;
        Format format = new Format { encoding=3, channels=2, rate=48000, bytesPerSecond=384000, alignment=8, bits=32 };
        Guid session = Guid.NewGuid();
        client.Initialize(0,0x80080000,1000000,0,ref format,ref session);
        id = typeof(IRender).GUID;
        client.GetService(ref id,out obj);
        IRender render = (IRender)obj;
        id = typeof(IOwnVolume).GUID;
        client.GetService(ref id,out obj);
        IOwnVolume volume = (IOwnVolume)obj;
        int n, step = 0;
        client.GetBufferSize(out n);
        float[] data = new float[n*2];
        string previous = "";
        var watch = Stopwatch.StartNew();
        client.Start();
        while (watch.ElapsedMilliseconds < 120000 && command != "exit") {
            string cmd = command;
            if (previous != cmd) {
                volume.SetMute(cmd=="mute",ref session);
                volume.SetMasterVolume(cmd=="quarter" ? .25f : 1f,ref session);
                previous = cmd;
                Console.WriteLine(cmd);
            }
            int padding;
            client.GetCurrentPadding(out padding);
            int size = n-padding;
            if (size>0) {
                IntPtr dest;
                render.GetBuffer(size,out dest);
                for (int j=0;j<size*2;j+=2) {
                    double x = Math.Sin(step * Math.PI * 2.0 / 4800);
                    step=(step+1)%4800;
                    data[j] = data[j+1] = (float)(x * (cmd=="silent" ? 0 : cmd=="soft" ? .00000025 : .0000019));
                }
                Marshal.Copy(data,0,dest,size*2);
                render.ReleaseBuffer(size,0);
            }
            Thread.Sleep(9);
        }
        client.Stop();
    }
}
