import asyncio
import ctypes
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from openasrinput.entrypoints.windows import application, stop_signal
from openasrinput.infrastructure.config import ROOT

try:
    import aiohttp
except ImportError:
    aiohttp = None


@unittest.skipIf(aiohttp is None, "requires settings dependency")
class WindowsApplicationTests(unittest.IsolatedAsyncioTestCase):
    async def test_activation_during_webview_startup_is_delivered_after_ready(self):
        from aiohttp import web

        from openasrinput.settings_host import SettingsHost

        host = SettingsHost("OpenASRInput", False)
        loop = asyncio.get_running_loop()

        def open_window(_url, _title, _closed, ready):
            # The native window is already on screen, but its PID has not been
            # handed back by the startup handshake yet.
            loop.call_soon_threadsafe(host.present)
            marker = asyncio.run_coroutine_threadsafe(asyncio.sleep(0), loop)
            marker.result(timeout=2)
            ready(MagicMock(pid=1234))
            return True

        with (
            patch("openasrinput.settings_host.open_window", open_window),
            patch("openasrinput.settings_host.os") as platform,
            patch("openasrinput.settings_host.present_window",
                  side_effect=lambda pid: host.stopped.set()) as present,
        ):
            platform.name = "nt"
            await asyncio.wait_for(host.run(web.Application(), 0, "/", announce=False), 3)
            present.assert_called_once_with(1234)

    async def test_second_launch_presents_the_resident_settings_window(self):
        bridge, runtime = MagicMock(), MagicMock()
        runtime.tick = AsyncMock()
        launched = asyncio.Queue()

        async def serve(_store, *, host, **kwargs):
            host.origins.add("http://127.0.0.1:10088")
            host.present = MagicMock()
            launched.put_nowait(host)
            await host.stopped.wait()

        async def run():
            tick = daemon.call_args.kwargs["on_tick"]
            await tick(daemon)
            host = await asyncio.wait_for(launched.get(), 2)
            self.assertFalse(host.remote)
            await tick(daemon)
            host.present.assert_called_once()
            self.assertTrue(launched.empty())

        with (
            tempfile.TemporaryDirectory(dir=ROOT / "test-results") as directory,
            patch("openasrinput.adapters.windows.WindowsBridge", return_value=bridge),
            patch("openasrinput.application.runtime.ConfigRuntime", return_value=runtime),
            patch("openasrinput.application.daemon.Daemon") as daemon,
            patch("openasrinput.presentation.settings_server.serve", serve),
        ):
            daemon.return_value.run = run
            await application(MagicMock(), Path(directory) / "ready.json", False, open_requested=lambda: True)

    async def test_tray_starts_settings_on_demand_and_exit_keeps_dictation_alive(self):
        bridge, runtime, daemon = MagicMock(), MagicMock(), MagicMock()
        started = asyncio.Queue()
        stopped = asyncio.Event()

        async def serve(_store, *, host, **kwargs):
            started.put_nowait(host)
            await host.stopped.wait()
            stopped.set()

        async def run():
            self.assertTrue(started.empty())
            for remote in (True, False):
                stopped.clear()
                (bridge.on_remote_settings if remote else bridge.on_settings)()
                host = await asyncio.wait_for(started.get(), 2)
                self.assertEqual(host.remote, remote)
                host.stopped.set()
                await asyncio.wait_for(stopped.wait(), 2)
                bridge.close.assert_not_called()

        daemon.run = run
        with (
            tempfile.TemporaryDirectory(dir=ROOT / "test-results") as directory,
            patch("openasrinput.adapters.windows.WindowsBridge", return_value=bridge),
            patch("openasrinput.application.runtime.ConfigRuntime", return_value=runtime),
            patch("openasrinput.application.daemon.Daemon", return_value=daemon),
            patch("openasrinput.presentation.settings_server.serve", serve),
        ):
            await application(MagicMock(), Path(directory) / "ready.json", False)
        bridge.close.assert_called_once()

    @unittest.skipUnless(os.name == "nt", "Windows named-event lifecycle")
    async def test_installer_can_signal_only_this_process_and_handle_is_removed(self):
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenEventW.argtypes = [ctypes.c_uint, ctypes.c_bool, ctypes.c_wchar_p]
        kernel.OpenEventW.restype = ctypes.c_void_p
        kernel.SetEvent.argtypes = [ctypes.c_void_p]
        name = f"Local\\OpenASRInput-Stop-{os.getpid()}"
        with stop_signal(kernel) as requested:
            self.assertFalse(requested())
            sender = kernel.OpenEventW(2, False, name)
            self.assertTrue(sender)
            try:
                self.assertTrue(kernel.SetEvent(sender))
                self.assertTrue(requested())
                self.assertFalse(requested())
            finally:
                kernel.CloseHandle(sender)
        self.assertFalse(kernel.OpenEventW(2, False, name))

    async def test_exit_status_failure_still_closes_bridge_and_removes_ready_file(self):
        (ROOT / "test-results").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=ROOT / "test-results") as directory:
            ready = Path(directory) / "settings-ready.json"
            ready.write_text("{}")
            bridge = MagicMock()
            runtime = MagicMock()
            runtime.stopped.side_effect = PermissionError("status locked")
            daemon = MagicMock()
            daemon.run = AsyncMock(side_effect=RuntimeError("session failure"))
            with (
                patch("openasrinput.adapters.windows.WindowsBridge", return_value=bridge),
                patch("openasrinput.application.runtime.ConfigRuntime", return_value=runtime),
                patch("openasrinput.application.daemon.Daemon", return_value=daemon),
                patch("openasrinput.presentation.settings_server.serve", new=AsyncMock()),
                self.assertLogs(level="ERROR"),
            ):
                with self.assertRaisesRegex(RuntimeError, "session failure"):
                    await application(MagicMock(), ready, False)
            bridge.close.assert_called_once_with()
            self.assertFalse(ready.exists())
            self.assertEqual(runtime.error, "session failure")
