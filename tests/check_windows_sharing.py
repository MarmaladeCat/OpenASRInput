"""Opt-in shared audio check on an isolated Windows desktop; no PCM is saved."""

import ctypes as c
import struct
import subprocess
import threading
import time
from contextlib import ExitStack, contextmanager


class Header(c.Structure):
    _fields_ = [
        ("data", c.c_void_p), ("length", c.c_uint), ("recorded", c.c_uint),
        ("user", c.c_size_t), ("flags", c.c_uint), ("loops", c.c_uint),
        ("next", c.c_void_p), ("reserved", c.c_size_t),
    ]


@contextmanager
def peer(direction):
    """Independent WinMM recorder or renderer with a long 48 kHz PCM buffer."""
    library = c.WinDLL("winmm")
    handle = c.c_void_p()
    fmt = c.create_string_buffer(struct.pack("<HHIIHHH", 1, 1, 48000, 96000, 2, 16, 0))
    data = c.create_string_buffer(96000 * 30)
    header = Header(c.addressof(data), len(data))
    args = (c.byref(header), c.sizeof(header))

    def call(method, *params):
        name = "wave" + direction + method
        code = getattr(library, name)(*params)
        if code:
            raise RuntimeError(f"{name} failed: WinMM {code}")

    def position():
        clock = (c.c_uint * 3)(1)  # MMTIME, TIME_MS
        call("GetPosition", handle, c.byref(clock), c.sizeof(clock))
        return clock[1]

    with ExitStack() as stack:
        call("Open", c.byref(handle), c.c_uint(0xFFFFFFFF), c.byref(fmt), 0, 0, 0)
        stack.callback(call, "Close", handle)
        call("PrepareHeader", handle, *args)
        stack.callback(call, "UnprepareHeader", handle, *args)
        stack.callback(call, "Reset", handle)
        if direction == "In":
            call("AddBuffer", handle, *args)
            call("Start", handle)
        else:
            call("Write", handle, *args)
        yield position


def check(bridge):
    mm = c.WinDLL("winmm")
    if not mm.waveInGetNumDevs() or not mm.waveOutGetNumDevs():
        raise RuntimeError("Shared audio blocked: Windows requires recording and playback devices")
    device, flags = c.c_uint(), c.c_uint()
    assert mm.waveInMessage(c.c_void_p(0xFFFFFFFF), 0x2015, c.byref(device), c.byref(flags)) == 0
    with peer("In") as recording, peer("Out") as playing:
        time.sleep(0.3)
        for identity in ("default", str(device.value)):
            before = recording(), playing()
            with subprocess.Popen(
                [bridge, "--capture", identity], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW,
            ) as process:
                watchdog = threading.Timer(8, process.kill)
                watchdog.start()
                try:
                    ready = process.stderr.readline()
                    assert ready.strip() == b"OpenASRInput.Capture\tREADY", ready
                    assert len(process.stdout.read(16000)) == 16000
                    during = recording(), playing()
                    assert len(process.stdout.read(16000)) == 16000
                    end = recording(), playing()
                    tail, error = process.communicate(b"stop\n", timeout=4)
                    assert process.returncode == 0 and len(tail) % 2 == 0, error
                finally:
                    watchdog.cancel()
                    if process.poll() is None:
                        process.kill()
            time.sleep(0.2)
            after = recording(), playing()
            for a, b, d, e in zip(before, during, end, after):
                assert a < b < d < e, (before, during, end, after)
            print(f"PASS Windows concurrent recording + playback, {identity=}, {before=} {during=} {end=} {after=}")
