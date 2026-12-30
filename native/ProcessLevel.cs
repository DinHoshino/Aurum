// Windows per-process WASAPI levels. Never attach to a global mix or input
// device. Reduce each OS-owned packet to levels in place, then release it.
// Neither audio samples nor window titles leave this helper.
using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace Aurum {
    [StructLayout(LayoutKind.Sequential, Pack=2)]
    internal struct StreamFormat {
        public ushort encoding, channels;
        public uint rate, bytesPerSecond;
        public ushort alignment, bits, extra;
    }
    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IRenderTap {
        void Initialize(int mode, uint flags, long duration, long period, ref StreamFormat format, IntPtr session);
        void GetBufferSize(out uint frames);
        void Latency();
        void Padding();
        void IsSupported();
        void MixFormat();
        void Period();
        void Start();
        void Stop();
        void Reset();
        void SetEvent(IntPtr handle);
        void GetService(ref Guid id, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }
    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IRenderPackets {
        void GetBuffer(out IntPtr block,out int frames,out uint flags,IntPtr pos, IntPtr clock);
        void ReleaseBuffer(int n);
        void GetNextPacketSize(out uint size);
    }
    [ComImport,Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAsyncResultAudio {
        void GetActivateResult(out int result, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    }
    [ComVisible(true), Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAsyncCompletionAudio {
        void ActivateCompleted(IAsyncResultAudio result);
    }
    [ComVisible(true), Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAgileObject {}
    [ComVisible(true),ClassInterface(ClassInterfaceType.None)]
    public sealed class Activation : IAsyncCompletionAudio, IAgileObject {
        [StructLayout(LayoutKind.Explicit,Size=24)]
        private struct Variant {
            [FieldOffset(0)] public ushort type;
            [FieldOffset(8)] public int size;
            [FieldOffset(16)] public IntPtr bytes;
        }
        [DllImport("Mmdevapi.dll", ExactSpelling=true, CharSet=CharSet.Unicode,PreserveSig=false)]
        private static extern void ActivateAudioInterfaceAsync(string device,ref Guid iid,ref Variant parameters,
            [MarshalAs(UnmanagedType.Interface)] IAsyncCompletionAudio completion,out IAsyncResultAudio operation);

        private readonly ManualResetEventSlim signal=new ManualResetEventSlim(false);
        private object instance;
        private int result;
        public void ActivateCompleted(IAsyncResultAudio operation){
            try { operation.GetActivateResult(out result,out instance); }
            finally { signal.Set(); }
        }
        internal IRenderTap Start(int process){
            var request=Marshal.AllocCoTaskMem(12);
            IAsyncResultAudio operation=null;
            try{
                // AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK with
                // PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE only.
                Marshal.WriteInt32(request,0,1);
                Marshal.WriteInt32(request,4,process);
                Marshal.WriteInt32(request,8,0);
                // x64 PROPVARIANT, VT_BLOB
                var blob=new Variant{type=65,size=12,bytes=request};
                Guid iid=typeof(IRenderTap).GUID;
                ActivateAudioInterfaceAsync(@"VAD\Process_Loopback",ref iid,ref blob,this,out operation);
                if(!signal.Wait(1800))throw new TimeoutException();
                signal.Dispose();
                Marshal.ThrowExceptionForHR(result);
                return (IRenderTap)instance;
            }finally{
                if(operation!=null)Marshal.ReleaseComObject(operation);
                Marshal.FreeCoTaskMem(request);
            }
        }
    }


    // K weighting at 48 kHz, ITU-R BS.1770-5, Annex 1, Tables 1 & 2.
    // These are short-term energy estimates, not an integrated LUFS meter.
    internal struct Weighting {
        private double s1,s2,h1,h2;
        public double Filter(double x){
            double s=1.53512485958697*x+s1;
            s1=-2.69169618940638*x+1.69065929318241*s+s2;
            s2=1.19839281085285*x-.73248077421585*s;
            double y=s+h1;
            h1=-2*s+1.99004745483398*y+h2;
            h2=s-.99007225036621*y;
            return y;
        }
    }

    internal sealed class ProcessLevel:IDisposable {
        private IRenderTap client;
        private IRenderPackets packets;
        private AutoResetEvent ready;
        private bool started;
        private Weighting left,right;
        private int frames;
        private double energy,peakEnergy;
        public readonly int Pid;

        public ProcessLevel(int pid){ Pid=pid; }
        public void Open(){
            if(Pid<=0)throw new ArgumentException();
            client=new Activation().Start(Pid);
            StreamFormat format=new StreamFormat {encoding=3,channels=2,rate=48000,bytesPerSecond=384000,alignment=8,bits=32};
            // Shared, loopback on a virtual process device, event-driven,
            // automatic conversion to the exact format used by Weighting.
            client.Initialize(0,0x80060000,200000,0,ref format,IntPtr.Zero);
            ready=new AutoResetEvent(false);
            client.SetEvent(ready.SafeWaitHandle.DangerousGetHandle());
            Guid iid=typeof(IRenderPackets).GUID;
            object service;
            client.GetService(ref iid,out service);
            packets=(IRenderPackets)service;
            client.Start();
            started=true;
        }
        // A two-channel 32-bit float buffer is valid only between GetBuffer
        // and ReleaseBuffer. The iterator is bounded by the reported frames.
        private unsafe void Measure(IntPtr pointer,int count,uint flags){
            if(count<=0||count>48000)return;
            frames+=count;
            if((flags&1)!=0){left=new Weighting();right=new Weighting();}
            if((flags&2)!=0||pointer==IntPtr.Zero){
                left=new Weighting();right=new Weighting();
                return;
            }
            float* values=(float*)pointer;
            double peak=0,sum=0;
            for(int i=0;i<count*2;i+=2){
                double l=values[i],r=values[i+1];
                if(!(l>=-32&&l<=32&&r>=-32&&r<=32))continue;
                peak=Math.Max(peak,Math.Max(Math.Abs(l),Math.Abs(r)));
                double a=left.Filter(l),b=right.Filter(r);
                sum+=a*a+b*b;
            }
            energy+=sum*.5;
            peakEnergy+=peak*peak*count;
        }
        public void Poll(){
            for(int i=0;i<32;i++){
                uint count,flags;
                packets.GetNextPacketSize(out count);
                if(count==0)break;
                IntPtr pointer;
                int n;
                packets.GetBuffer(out pointer,out n,out flags,IntPtr.Zero,IntPtr.Zero);
                try{Measure(pointer,n,flags);}
                finally{packets.ReleaseBuffer(n);}
            }
        }
        public bool Levels(out double peak,out double rms){
            bool valid=frames>0;
            peak=valid?Math.Min(1,Math.Sqrt(peakEnergy/frames)):0;
            rms=valid?Math.Min(4,Math.Sqrt(energy/frames)):0;
            frames=0;energy=peakEnergy=0;
            return valid;
        }
        public void Dispose(){
            if(client!=null&&started)try{client.Stop();}catch(COMException){}
            if(packets!=null)Marshal.ReleaseComObject(packets);
            if(client!=null)Marshal.ReleaseComObject(client);
            if(ready!=null)ready.Dispose();
            packets=null;client=null;ready=null;started=false;
        }
    }
}
