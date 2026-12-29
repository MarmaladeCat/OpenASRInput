using System.Runtime.InteropServices;
using System.Text.Json;

namespace OpenASRInput;

internal static class Capture
{
    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    private struct Format
    {
        public ushort Tag, Channels; public uint Rate, BytesPerSecond;
        public ushort BlockAlign, Bits, Extra;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Caps
    {
        public ushort Manufacturer, Product; public uint Version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
        public uint Formats; public ushort Channels, Reserved;
    }
    [DllImport("winmm.dll")] private static extern uint waveInGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] private static extern uint waveInGetDevCapsW(nuint device, out Caps caps, uint size);
    [DllImport("winmm.dll", EntryPoint = "waveInMessage")]
    private static extern uint QuerySize(nuint device, uint message, out uint bytes, nuint unused);
    [DllImport("winmm.dll", EntryPoint = "waveInMessage", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern uint QueryId(nuint device, uint message, [Out] char[] data, nuint size);

    // The order of these IUnknown slots is defined by mmdeviceapi.h and audioclient.h.
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class Enumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int flow, uint state, out nint collection);
        void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
        void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        void Activate(ref Guid iid, uint context, nint parameters, [MarshalAs(UnmanagedType.Interface)] out IAudioClient client);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        void Initialize(int mode, uint flags, long duration, long periodicity, ref Format format, nint session);
        void GetBufferSize(out uint frames);
        void GetStreamLatency(out long latency);
        void GetCurrentPadding(out uint frames);
        void IsFormatSupported(int mode, nint format, out nint closest);
        void GetMixFormat(out nint format);
        void GetDevicePeriod(out long normal, out long minimum);
        void Start();
        void Stop();
        void Reset();
        void SetEventHandle(nint handle);
        void GetService(ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IAudioCaptureClient capture);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        void GetBuffer(out nint data, out uint frames, out uint flags, nint position, nint timestamp);
        void ReleaseBuffer(uint frames);
        void GetNextPacketSize(out uint frames);
    }

    internal static void Devices()
    {
        var devices = new List<object>();
        for (uint i = 0; i < waveInGetNumDevs(); ++i)
            if (waveInGetDevCapsW(i, out var caps, (uint)Marshal.SizeOf<Caps>()) == 0)
                devices.Add(new
                {
                    id = i.ToString(),
                    title = caps.Name
                });
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            devices
        }));
    }
    private static IMMDevice Endpoint(string device)
    {
        var enumerator = (IMMDeviceEnumerator)new Enumerator();
        if (device == "default")
        {
            enumerator.GetDefaultAudioEndpoint(1, 1, out var microphone); // eCapture, eMultimedia
            return microphone;
        }
        // Preserve existing WinMM device numbers and calibration identities.
        // DRV_QUERYFUNCTIONINSTANCEID returns the WASAPI endpoint, not the display name.
        uint id = uint.Parse(device);
        if (QuerySize(id, 0x0812, out uint bytes, 0) != 0 || bytes is < 2 or > 65536 || bytes % 2 != 0)
            throw new InvalidOperationException(Program.Chinese ? "请重新选择麦克风。" : "Select your microphone again.");
        var buffer = new char[bytes / 2];
        if (QueryId(id, 0x0811, buffer, bytes) != 0)
            throw new InvalidOperationException(Program.Chinese ? "麦克风不可用。" : "Microphone unavailable.");
        enumerator.GetDevice(new string(buffer).TrimEnd('\0'), out var selected);
        return selected;
    }

    internal static void Run(string device)
    {
        const int DeviceInUse = unchecked((int)0x8889000A);
        try
        {
            Record(Endpoint(device));
        }
        catch (COMException error) when (error.HResult == DeviceInUse)
        {
            throw new InvalidOperationException(Program.Chinese
                ? "其他应用正在独占麦克风，请将其改为共享模式或关闭独占后重试。"
                : "Another app has exclusive microphone access. Switch it to shared mode and retry.");
        }
        catch (COMException error)
        {
            throw new InvalidOperationException(Program.Chinese
                ? $"无法共享采集麦克风（WASAPI {error.HResult:X8}），请检查设备及权限。"
                : $"Cannot record shared audio (WASAPI {error.HResult:X8}). Check your device and permissions.");
        }
    }

    private static void Record(IMMDevice endpoint)
    {
        const int Shared = 0;
        const uint AutoConvertPcm = 0x80000000, DefaultSrcQuality = 0x08000000, Silent = 2;
        var format = new Format { Tag = 1, Channels = 1, Rate = 16000, BytesPerSecond = 32000, BlockAlign = 2, Bits = 16 };
        Guid clientId = typeof(IAudioClient).GUID, captureId = typeof(IAudioCaptureClient).GUID;
        endpoint.Activate(ref clientId, 23, 0, out var client); // CLSCTX_ALL
        // Let the audio engine convert the shared mix. Never open a render,
        // loopback or communications stream and never change endpoint settings.
        client.Initialize(Shared, AutoConvertPcm | DefaultSrcQuality, 1_000_000, 0, ref format, 0);
        client.GetService(ref captureId, out var capture);
        client.GetBufferSize(out var capacity);
        var pcm = new byte[capacity * format.BlockAlign];
        using var output = Console.OpenStandardOutput();
        using var stopping = new ManualResetEventSlim();
        client.Start();
        bool running = true;
        try
        {
            Console.Error.WriteLine("OpenASRInput.Capture\tREADY");
            Console.Error.Flush();
            _ = Task.Run(() => { Console.ReadLine(); stopping.Set(); });
            while (true)
            {
                if (running && stopping.IsSet)
                {
                    client.Stop();
                    running = false; // Drain queued packets, including the stop tail.
                }
                capture.GetNextPacketSize(out uint pending);
                if (pending == 0)
                {
                    if (!running) break;
                    stopping.Wait(5);
                    continue;
                }
                capture.GetBuffer(out var data, out var frames, out var flags, 0, 0);
                int length = checked((int)frames * format.BlockAlign);
                try
                {
                    if ((flags & Silent) != 0) Array.Clear(pcm, 0, length);
                    else Marshal.Copy(data, pcm, 0, length);
                }
                finally { capture.ReleaseBuffer(frames); }
                output.Write(pcm, 0, length);
                output.Flush();
            }
        }
        finally { if (running) client.Stop(); }
    }
}
