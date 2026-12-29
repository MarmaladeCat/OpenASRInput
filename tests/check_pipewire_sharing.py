"""Run via check_pipewire_sharing.sh, with distinct virtual feed and speaker sinks."""

import asyncio
import json
import os
import struct
import subprocess
from contextlib import ExitStack
from pathlib import Path

from openasrinput.adapters.audio import capture_for_platform
from openasrinput.adapters.audio_devices import selected_device


def pactl(*args):
    return subprocess.check_output(["pactl", *args], text=True).strip()


async def main():
    assert os.environ["XDG_RUNTIME_DIR"] == str(Path.home())
    assert (await selected_device(""))["id"] == "test_mic"
    with ExitStack() as stack:
        def stream(*args):
            process = stack.enter_context(subprocess.Popen(args))
            stack.callback(process.terminate)
            return process

        # Independent 48 kHz stereo applications open the input and output first.
        fmt = ("--raw", "--format=s16le", "--rate=48000", "--channels=2", "--latency-msec=40")
        other = Path.home() / "other.raw"
        playing = Path.home() / "playing.raw"
        sources = []
        for sink, level in (("test_feed", 8000), ("test_speakers", 2000)):
            path = Path.home() / (sink + ".raw")
            path.write_bytes((struct.pack("<hh", level, level) * 24
                              + struct.pack("<hh", -level, -level) * 24) * 12000)
            sources.append(stream("paplay", *fmt, "--device=" + sink, str(path)))
        sources.append(stream("parec", *fmt, "--device=test_mic", str(other)))
        sources.append(stream("parec", *fmt, "--device=test_speakers.monitor", str(playing)))

        async def check_peers():
            for file in (other, playing):
                start = file.stat().st_size if file.exists() else 0
                for _ in range(60):
                    assert all(p.poll() is None for p in sources)
                    if file.exists() and file.stat().st_size >= start + 8192:
                        if any(file.read_bytes()[-8192:]):
                            break
                    await asyncio.sleep(0.025)
                else:
                    raise AssertionError(f"Silent or stalled peer: {file.name}")

        await check_peers()
        for device in ("", "test_mic"):
            capture = capture_for_platform(device)
            try:
                await capture.start()
                chunks = capture.chunks()
                peak = 0
                for _ in range(25):
                    pcm = await asyncio.wait_for(anext(chunks), 2)
                    peak = max(peak, max(struct.unpack("<320h", pcm)))
                assert peak > 4000, f"Unexpected microphone level: {peak}"
                outputs = json.loads(pactl("-f", "json", "list", "source-outputs"))
                assert any(o["properties"].get("application.name") == "OpenASRInput"
                           and o["properties"].get("media.role") == "production" for o in outputs)
                await check_peers()
            finally:
                await capture.stop()
            await check_peers()
            assert pactl("get-default-source") == "test_mic"
            assert pactl("get-default-sink") == "test_speakers"
        print("PASS: concurrent 48 kHz recording/playback and 16 kHz Input, default + explicit mic")


if __name__ == "__main__":
    asyncio.run(main())
