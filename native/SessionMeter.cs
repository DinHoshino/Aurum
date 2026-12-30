// Aurum: read-only per-application level meter, x64, Windows .NET Framework.
// Uses public Core Audio APIs for a selected game's render sessions.
// No recording, global mix, microphones, window titles, hooks or volume setters.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Reflection;

[assembly: AssemblyTitle("Aurum Game Audio Meter")]
[assembly: AssemblyProduct("Aurum")]
[assembly: AssemblyDescription("Read-only Windows audio session level meter")]

namespace Aurum {
    // Declarations are in the vtable order from mmdeviceapi.h, audiopolicy.h,
    // audioclient.h and endpointvolume.h. Unused slots are intentionally private
    // to the helper and have no implementation here.
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class DeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDevices {
        void EnumAudioEndpoints(int flow, uint mask, out IDeviceCollection devices);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDeviceCollection {
        void GetCount(out int count);
        void Item(int index, out IDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDevice {
        void Activate(ref Guid iid, uint context, IntPtr args, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IManager {
        void Slot1();
        void Slot2();
        void GetSessionEnumerator(out ISessions sessions);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISessions {
        void GetCount(out int count);
        void GetSession(int index, out ISession control);
    }
    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISession {
        void GetState(out int state);
    }
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISession2 {
        void GetState(out int state);
        void Slot2(); void Slot3(); void Slot4(); void Slot5();
        void Slot6(); void Slot7(); void Slot8(); void Slot9();
        void Slot10(); void Slot11();
        void GetProcessId(out int pid);
    }
    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMeter {
        void GetPeakValue(out float peak);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IVolume {
        void Slot1();
        void GetMasterVolume(out float volume);
        void Slot3();
        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
    }

    internal sealed class Session : IDisposable {
        private readonly ISession control;
        private readonly IMeter meter;
        private readonly IVolume volume;
        public readonly int Pid;
        public Session(ISession handle,int pid) {
            Pid = pid;
            control = handle;
            meter = (IMeter)handle;
            volume = (IVolume)handle;
        }
        public void Dispose() { Marshal.ReleaseComObject(control); }
        public int Read(out double level) {
            int state;
            bool muted;
            float peak, scale;
            level = 0;
            control.GetState(out state);
            if (state != 1) return 0;
            volume.GetMute(out muted);
            volume.GetMasterVolume(out scale);
            if (muted || scale <= 0) return 1;
            meter.GetPeakValue(out peak);
            // The session meter is before the app slider. Apply this one
            // session scalar only, never the shared endpoint/master volume.
            if (peak > 0) level = Math.Min(1, peak) * scale;
            return 2;
        }
    }

    internal sealed class Monitor : IDisposable {
        private static volatile bool done;
        private readonly List<Session> handles = new List<Session>();
        private readonly HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly string target;
        private bool meterError;
        private readonly bool processMode;
        private ProcessLevel stream;
        private long retryAt;
        private int emptyReads;
        private Monitor(string targetName,bool process) { target = targetName; processMode = process; }

        private void ReleaseSessions() {
            foreach (Session session in handles) session.Dispose();
            handles.Clear();
        }
        private void DropStream() {
            if (stream != null) stream.Dispose();
            stream = null;
            emptyReads = 0;
        }
        public void Dispose() { DropStream(); ReleaseSessions(); }
        private void UpdateStream(long now) {
            if (!processMode) return;
            int pid = handles.Count>0 ? handles[0].Pid : 0;
            foreach (Session handle in handles) if (handle.Pid != pid) { pid = 0; break; }
            if (stream != null && stream.Pid != pid) DropStream();
            if (pid <= 0 || stream != null || now < retryAt) return;
            try {
                stream = new ProcessLevel(pid);
                stream.Open();
            } catch (Exception) {
                // Unsupported audio stack, access restriction or device change.
                // Keep using the session meters without blocking playback.
                DropStream();
                retryAt = now + 60000;
            }
        }
        private static void Free(object value) {
            if (value != null) Marshal.ReleaseComObject(value);
        }
        private static string Name(int pid) {
            if (pid <= 0) return null;
            try {
                using (Process p = Process.GetProcessById(pid)) {
                    string name = p.ProcessName;
                    if (String.IsNullOrEmpty(name) || name.Length > 215) return null;
                    return name + ".exe";
                }
            } catch (Exception) { return null; } // Session owner closed or unavailable.
        }
        private bool Endpoint(IDeviceCollection devices, int index, Dictionary<int,string> owners) {
            IDevice device = null;
            ISessions sessions = null;
            object service = null;
            try {
                devices.Item(index, out device);
                Guid id = typeof(IManager).GUID;
                device.Activate(ref id, 23, IntPtr.Zero, out service);
                ((IManager)service).GetSessionEnumerator(out sessions);
                int count;
                sessions.GetCount(out count);
                for (int i = 0; i < count; i++) {
                    ISession control = null;
                    bool matched = false;
                    try {
                        sessions.GetSession(i, out control);
                        int state, pid;
                        control.GetState(out state);
                        if (state == 2 || (target != null && state != 1)) continue;
                        ((ISession2)control).GetProcessId(out pid);
                        string name;
                        if (!owners.TryGetValue(pid, out name)) owners[pid] = name = Name(pid);
                        if (name == null) continue;
                        if (target == null) {
                            names.Add(name);
                        } else if (String.Equals(name, target, StringComparison.OrdinalIgnoreCase)) {
                            matched = true;
                            handles.Add(new Session(control,pid));
                            control = null; // the Session now owns the reference
                        }
                    } catch (COMException) { if (matched) meterError = true; }
                      catch (InvalidCastException) { if (matched) meterError = true; }
                    finally { Free(control); }
                }
                return true;
            } catch (COMException) { return false; }
              catch (InvalidCastException) { return false; }
            finally { Free(sessions); Free(service); Free(device); }
        }

        // Recreate the enumerator to pick up routing changes, newly created
        // sessions and restarted games without keeping stale controls alive.
        private string Scan() {
            ReleaseSessions();
            names.Clear();
            meterError = false;
            IDevices enumerator = null;
            IDeviceCollection devices = null;
            try {
                enumerator = (IDevices)new DeviceEnumerator();
                enumerator.EnumAudioEndpoints(0, 1, out devices); // eRender, DEVICE_STATE_ACTIVE
                int count, successes = 0;
                devices.GetCount(out count);
                if (count == 0) return "device";
                Dictionary<int,string> owners = new Dictionary<int,string>();
                for (int i = 0; i < count; i++) if (Endpoint(devices,i,owners)) successes++;
                if (successes == 0 || (meterError && handles.Count == 0)) return "unavailable";
                return handles.Count == 0 ? "waiting" : "active";
            } catch (COMException) { return "unavailable"; }
            finally { Free(devices); Free(enumerator); }
        }

        private void Run() {
            // The input pipe is owned by Aurum. Its closure kills this read-only
            // companion even if the desktop process ended unexpectedly.
            Thread input = new Thread(delegate() {
                try { while (Console.ReadLine() != null) { } }
                finally { done = true; }
            });
            input.IsBackground = true;
            input.Start();
            Stopwatch clock = Stopwatch.StartNew();
            while (!done) {
                string status = Scan();
                UpdateStream(clock.ElapsedMilliseconds);
                if (status != "active") {
                    Console.WriteLine(status);
                    for (int j = 0; j < 10 && !done; j++) Thread.Sleep(100);
                    continue;
                }
                long refresh = clock.ElapsedMilliseconds + 1850;
                while (clock.ElapsedMilliseconds < refresh && !done) {
                    int count = 0, mode = 0;
                    double energy = 0;
                    bool invalid = false;
                    long until = clock.ElapsedMilliseconds + 96;
                    do {
                        double sum = 0;
                        foreach (Session session in handles) {
                            try {
                                double level;
                                mode = Math.Max(mode, session.Read(out level));
                                sum += level * level;
                            } catch (COMException) { invalid = true; }
                        }
                        if (stream != null) {
                            try { stream.Poll(); }
                            catch (COMException) { DropStream(); retryAt = clock.ElapsedMilliseconds + 5000; }
                        }
                        if (invalid) break;
                        count++;
                        energy += Math.Min(1, sum);
                        Thread.Sleep(12);
                    } while (!done && clock.ElapsedMilliseconds < until);
                    if (invalid || mode == 0) {
                        DropStream();
                        Console.WriteLine(invalid ? "unavailable" : "waiting");
                        Thread.Sleep(200);
                        break;
                    }
                    double levelValue = Math.Sqrt(energy/count);
                    string detail = "";
                    if (stream != null) {
                        double processPeak, weighted;
                        if (stream.Levels(out processPeak,out weighted)) {
                            emptyReads = 0;
                            if (processPeak > 0 || levelValue == 0) {
                                // Process loopback already includes the app's mixer volume.
                                levelValue = processPeak;
                                detail = "\t" + weighted.ToString("R",CultureInfo.InvariantCulture);
                            }
                        } else if (++emptyReads > 12) {
                            DropStream();
                            retryAt = clock.ElapsedMilliseconds + 5000;
                        }
                    }
                    if (mode == 1) Console.WriteLine("muted");
                    else Console.WriteLine("active\t" + levelValue.ToString("R",CultureInfo.InvariantCulture) + detail);
                }
            }
        }

        [MTAThread]
        public static int Main(string[] args) {
            try {
                Console.OutputEncoding = new UTF8Encoding(false);
                bool list = args.Length == 1 && args[0] == "--list";
                if (!list && !(args.Length == 2 && (args[0] == "--watch" || args[0] == "--game") &&
                        args[1].EndsWith(".exe",StringComparison.OrdinalIgnoreCase) &&
                        args[1].Length <= 220 && Path.GetFileName(args[1]) == args[1])) return 2;
                using (Monitor m = new Monitor(list ? null : args[1],!list && args[0] == "--game")) {
                    if (list) {
                        Console.WriteLine(m.Scan());
                        foreach (string name in m.names)
                            Console.WriteLine("app\t"+ Convert.ToBase64String(Encoding.UTF8.GetBytes(name)));
                    } else m.Run();
                }
                return 0;
            } catch (IOException) { return 0; }
              catch (Exception) { return 1; }
        }
    }
}
