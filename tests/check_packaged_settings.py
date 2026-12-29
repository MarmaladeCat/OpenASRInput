"""Exercise the real deb's start/stop/settings lifecycle in a disposable home.

systemctl, the native framework and the browser are test doubles; the package's
settings server is real. No host services, microphone or installed files change.
"""

import argparse
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", type=Path, required=True)
    args = parser.parse_args()
    results = ROOT / "test-results"
    results.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ps-", dir=results) as directory:
        stage = Path(directory).resolve()
        payload = stage / "package"
        subprocess.run(["dpkg-deb", "-x", str(args.package.resolve()), str(payload)], check=True)
        home, tools = stage / "home", stage / "tools"
        home.mkdir()
        tools.mkdir()
        state = home / "config/openasrinput/package"
        state.mkdir(parents=True)
        ready = state / "settings-ready.json"
        launcher = payload / "usr/bin/openasrinput"
        config = home / "config/openasrinput/input.json"
        pidfile = stage / "settings.pid"
        browser_record = stage / "browser.json"
        commands = stage / "systemctl.jsonl"
        bridge = stage / "bridge.sock"
        bridge.touch()  # Native test double's replaceable readiness marker.
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        systemctl = tools / "systemctl"
        systemctl.write_text(
            "#!"
            + sys.executable
            + "\n"
            + r"""
import json, os, select, signal, subprocess, sys
from pathlib import Path
args=sys.argv[1:]
with open(os.environ["TEST_COMMANDS"], "a") as log:
    log.write(json.dumps({"args":args,"ldLibraryPath":os.environ.get("LD_LIBRARY_PATH")})+"\n")
if "is-active" in args:
    print("active")
if "enable" in args:
    assert args[-1] == "openasrinput.service" and "openasrinput-settings.service" not in args
"""
        )
        systemctl.chmod(0o755)
        for command in ("gdbus", "fcitx-remote"):
            target = tools / command
            target.write_text(
                "#!" + sys.executable + "\n"
                "import os\nfrom pathlib import Path\n"
                "p=Path(os.environ['OPENASRINPUT_DEFAULT_SOCKET'])\n"
                "p.unlink(missing_ok=True)\np.touch()\n"
            )
            target.chmod(0o755)
        browser = tools / "xdg-open"
        browser.write_text(
            "#!" + sys.executable + "\n"
            "import json,os,sys\n"
            "with open(os.environ['TEST_BROWSER'], 'w') as output:\n"
            "    json.dump({'url':sys.argv[-1],'ldLibraryPath':os.environ.get('LD_LIBRARY_PATH')},output)\n"
        )
        browser.chmod(0o755)
        env = {
            **os.environ,
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(home / "config"),
            "XDG_STATE_HOME": str(home / "state"),
            "XDG_CACHE_HOME": str(home / "cache"),
            "XDG_SESSION_TYPE": "x11",
            "OPENASRINPUT_APP_ROOT": str(payload / "usr/lib/openasrinput"),
            "OPENASRINPUT_PACKAGE_LAUNCHER": str(launcher),
            "OPENASRINPUT_CONFIG": str(config),
            "OPENASRINPUT_DEFAULT_SOCKET": str(bridge),
            "OPENASRINPUT_SETTINGS_PORT": str(port),
            "PATH": str(tools) + os.pathsep + os.environ.get("PATH", "/usr/bin:/bin"),
            "BROWSER": "xdg-open",
            "OPENASR_UI": "browser",
            "TEST_READY": str(ready),
            "TEST_PID": str(pidfile),
            "TEST_BROWSER": str(browser_record),
            "TEST_COMMANDS": str(commands),
            "TEST_SETTINGS_LOG": str(stage / "settings.log"),
        }
        for name in (
            "PYTHONPATH",
            "LD_LIBRARY_PATH",
            "LD_LIBRARY_PATH_ORIG",
            "OPENASRINPUT_FRAMEWORK",
        ):
            env.pop(name, None)
        packaged_framework = (payload / "usr/lib/openasrinput/framework").read_text().strip()
        if packaged_framework == "auto":
            # This fixture isolates service lifecycle, not desktop discovery.
            env["OPENASRINPUT_FRAMEWORK"] = "fcitx5"

        def run(action, check=True):
            result = subprocess.run(
                [str(launcher), action],
                cwd=stage,
                env=env,
                check=False,
                capture_output=True,
                text=True,
                timeout=30,
            )
            if check and result.returncode:
                log = stage / "settings.log"
                raise RuntimeError(
                    f"{action}: {result.stdout}\n{result.stderr}\n"
                    + (log.read_text() if log.exists() else "")
                )
            return result

        def history():
            return [json.loads(line) for line in commands.read_text().splitlines()]

        run("start")
        assert not ready.exists() and not browser_record.exists()
        original_config = config.read_bytes()
        child = subprocess.Popen([launcher], env=env, stdout=subprocess.PIPE, text=True)
        try:
            deadline = time.monotonic() + 10
            while not browser_record.exists() and time.monotonic() < deadline:
                assert child.poll() is None
                time.sleep(0.05)
            address = json.loads(browser_record.read_text())["url"]
            origin, launch = address.split("/#settings=")
            assert origin == f"http://127.0.0.1:{port}"
            with urlopen(Request(origin + "/_settings/exit", data=b"", headers={"X-Settings-Launch": launch})):
                pass
            assert child.wait(timeout=5) == 0
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
        for mode in ("--local", "--remote"):
            child = subprocess.Popen([launcher, "settings", mode, "--no-open", "--port", "0", "--ready-file", ready],
                                     env=env, stdout=subprocess.PIPE, text=True)
            try:
                deadline = time.monotonic() + 10
                while not ready.exists() and time.monotonic() < deadline:
                    assert child.poll() is None
                    time.sleep(0.05)
                url = next(url for url in json.loads(ready.read_text())["urls"] if "127.0.0.1" in url)
                origin, launch = url.split("/#settings=")
                headers = {"X-Settings-Launch": launch, "Content-Type": "application/json"}
                password = "test-only-password"
                data = {"setup": mode == "--local", "password": password, "confirmPassword": password}
                with urlopen(Request(origin + "/_settings/login", data=json.dumps(data).encode(), headers=headers)) as response:
                    token = json.load(response)["token"]
                for resource in ("/api/config", "/api/health", "/api/audio/calibration", "/audio-calibration.mjs"):
                    with urlopen(Request(origin + resource, headers={"Authorization": "Bearer " + token})) as response:
                        assert response.status == 200 and response.read()
                with urlopen(Request(origin + "/_settings/exit", data=b"", headers=headers)):
                    pass
                assert child.wait(timeout=5) == 0 and not ready.exists()
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait()
        run("stop")
        assert config.read_bytes() == original_config
        assert all(row["ldLibraryPath"] is None for row in history())
        print("PASS packaged lifecycle: on-demand local and remote login, exit, config preserved")


if __name__ == "__main__":
    main()
