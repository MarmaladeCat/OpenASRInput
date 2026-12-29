"""Explicit PulseAudio/PipeWire PCM16 capture subprocess, opened on activation."""

import asyncio
import os

from ..infrastructure.platform_support import config_home, exclusive_lock
from .audio_devices import default_device


def capture_for_platform(device=None):
    if os.name == "nt":
        from .windows import WindowsCapture

        return LockedCapture(WindowsCapture(device))
    return LockedCapture(AudioCapture(device))


class LockedCapture:
    """One microphone capture per user, including other settings processes."""

    def __init__(self, capture, lock_path=None):
        self.capture = capture
        self.lock_path = lock_path or config_home() / "microphone.lock"
        self.lock = None

    async def start(self):
        if self.lock is not None:
            raise RuntimeError("capture already started")
        self.lock_path.parent.mkdir(parents=True, exist_ok=True)
        lock = exclusive_lock(self.lock_path, blocking=False)
        try:
            lock.__enter__()
        except OSError as error:
            raise RuntimeError("麦克风正在被语音输入或校准使用，请先结束当前录音。") from error
        self.lock = lock
        try:
            await self.capture.start()
        except BaseException:
            await self.stop()
            raise

    async def chunks(self):
        async for chunk in self.capture.chunks():
            yield chunk

    async def stop(self):
        try:
            await self.capture.stop()
        finally:
            if self.lock is not None:
                self.lock.__exit__(None, None, None)
                self.lock = None


class AudioCapture:
    def __init__(self, device=None):
        self.device = device
        self.process = None

    async def start(self):
        if self.process is not None:
            raise RuntimeError("capture already started")
        # Pin a microphone rather than allowing stream restore to redirect
        # generic 'parec' streams to a different app's source (e.g. a monitor).
        source = self.device or await default_device()
        if not source or source.endswith(".monitor") or source == "@DEFAULT_MONITOR@":
            raise ValueError("麦克风不可用或无法确认身份，请检查系统默认输入设备；不能使用扬声器监听源。")
        command = [
            "parec",
            "--client-name=OpenASRInput",
            "--stream-name=OpenASRInput",
            # A shared recording stream, not a call: don't trigger phone-role
            # ducking or automatic communications profile switches.
            "--property=media.role=production",
            "--device=" + source,
            "--raw",
            "--format=s16le",
            "--rate=16000",
            "--channels=1",
            "--latency-msec=20",
        ]
        self.process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )

    async def chunks(self):
        pending = bytearray()
        while True:
            data = await self.process.stdout.read(640)
            if not data:
                break
            pending.extend(data)
            while len(pending) >= 640:
                chunk = bytes(pending[:640])
                del pending[:640]
                yield chunk
        if len(pending) % 2:
            raise RuntimeError("capture ended with an incomplete PCM16 sample")
        if pending:
            yield bytes(pending)
        code = await self.process.wait()
        if code not in (0, -15):
            raise RuntimeError("microphone capture failed; check device and permissions")

    async def stop(self):
        if self.process is not None and self.process.returncode is None:
            try:
                self.process.terminate()
            except ProcessLookupError:
                pass
            try:
                await asyncio.wait_for(self.process.wait(), 2)
            except asyncio.TimeoutError:
                self.process.kill()
                await self.process.wait()
