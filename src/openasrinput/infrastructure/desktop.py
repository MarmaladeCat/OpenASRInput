"""Installed deb lifecycle: per-user activation, remote Portal, no repo dependency."""

import json
import os
import shutil
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

from ..desktop_window import open_window
from .config import ConfigStore, atomic_json
from .files import FileTransaction
from .frameworks import select_framework


class PackageDesktop:
    def __init__(self):
        self.home = Path.home()
        self.config_dir = Path(os.environ.get("XDG_CONFIG_HOME", self.home / ".config"))
        self.store = ConfigStore()
        self.state = self.store.path.parent / "package"
        legacy = Path(os.environ.get("XDG_STATE_HOME", self.home / ".local/state")) / "openasrinput/package"
        if not os.environ.get("OPENASRINPUT_CONFIG") and not self.state.exists() and legacy.is_dir():
            if legacy.is_symlink() or any(p.is_symlink() for p in legacy.rglob("*")):
                raise ValueError("Legacy package state must not contain symlinks")
            import tempfile

            self.state.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with tempfile.TemporaryDirectory(prefix=".package-migrate-", dir=self.state.parent) as temp:
                staged = Path(temp) / "package"
                shutil.copytree(legacy, staged)
                staged.rename(self.state)
        self.files = FileTransaction(self.state)
        self.units = self.config_dir / "systemd/user"
        self.launcher = os.environ.get("OPENASRINPUT_PACKAGE_LAUNCHER", "/usr/bin/openasrinput")
        self.framework = os.environ.get("OPENASRINPUT_FRAMEWORK", "auto")
        if self.framework not in ("auto", "ibus", "fcitx4", "fcitx5"):
            raise ValueError("输入框架必须是 auto、ibus、fcitx4 或 fcitx5")
        self.unified = os.environ.get("OPENASRINPUT_PACKAGE_FRAMEWORK", "auto") == "auto"
        self.active_socket = None
        self.settings_port = int(os.environ.get("OPENASRINPUT_SETTINGS_PORT", "10088"))
        if not 1 <= self.settings_port <= 65535:
            raise ValueError("设置端口必须为 1–65535")

    def run(self, *args, check=True):
        return subprocess.run(args, check=check, capture_output=True, text=True, timeout=30)

    def ensure_config(self):
        config, _ = self.store.read()
        if not self.store.path.exists():
            atomic_json(self.store.path, config)
        return config

    def setup_units(self):
        config = self.ensure_config()

        def q(value):
            return json.dumps(str(value))

        for name, command in (
            ("openasrinput.service", f"run-daemon --config {q(self.store.path)}"),
            (
                "openasrinput-settings.service",
                f"settings-server --no-open --port {self.settings_port} --config {q(self.store.path)} --ready-file {q(self.state / 'settings-ready.json')}",
            ),
        ):
            if name == "openasrinput.service" and self.active_socket:
                command += f" --socket {q(self.active_socket)}"
            self.files.write(
                self.units / name,
                (
                    "[Unit]\nDescription=OpenASRInput user application\n"
                    "After=graphical-session.target\nPartOf=graphical-session.target\n"
                    + ("Wants=openasrinput-tray.service\n" if name == "openasrinput.service" else "")
                    + (
                        "Wants=openasrinput-ibus.service\nAfter=openasrinput-ibus.service\n"
                        if name == "openasrinput.service" and self.framework == "ibus"
                        else ""
                    )
                    + "[Service]\nType=simple\n"
                    f"ExecStart={q(self.launcher)} {command}\nEnvironment=PYTHONDONTWRITEBYTECODE=1\n"
                    + (
                        f"Environment=OPENASRINPUT_ACTIVE_FRAMEWORK={self.framework}\n"
                        if self.framework != "auto"
                        else ""
                    )
                    + "KillMode=control-group\nTimeoutStopSec=5\nRestart=on-failure\nRestartSec=3\n"
                    "[Install]\nWantedBy=graphical-session.target\n"
                ).encode(),
                0o644,
            )
        self.run("systemctl", "--user", "daemon-reload")
        self.run("systemctl", "--user", "disable", "--now", "openasrinput-settings.service", check=False)
        return config

    def start(self):
        config, _ = self.store.read()
        if self.store.path.exists():
            raw = json.loads(self.store.path.read_bytes())
            previous = self.files.manifest.get("framework")
            if "framework" not in raw.get("input", {}) and previous in ("fcitx4", "fcitx5"):
                config["input"]["framework"] = previous
                atomic_json(self.store.path, config)
        preference = config["input"]["framework"]
        if preference == "auto":
            preference = os.environ.get("OPENASRINPUT_FRAMEWORK", "auto")
        # Keep a legacy installation's explicitly packaged framework on upgrade.
        if preference == "auto":
            preference = os.environ.get("OPENASRINPUT_PACKAGE_FRAMEWORK", "auto")
        self.framework = select_framework(preference)
        if self.unified and "OPENASRINPUT_FRAMEWORK" not in os.environ:
            self.active_socket = config["runtime"]["socketPath"] + "." + self.framework
            if len(os.fsencode(self.active_socket)) >= 108:
                raise ValueError("框架专用 socket 路径过长，请缩短 runtime.socketPath")
        if self.framework == "fcitx4" and os.environ.get("XDG_SESSION_TYPE") == "wayland":
            raise RuntimeError("Fcitx4 桥接仅支持 X11；请登录 X11 会话，或安装 Fcitx5 版本")
        config = self.setup_units()
        socket = Path(self.active_socket or config["runtime"]["socketPath"])
        if self.framework == "ibus":
            self.start_ibus(socket)
            return
        self.files.write(
            self.config_dir
            / (
                "fcitx/conf/openasrinput.conf"
                if self.framework == "fcitx4"
                else "fcitx5/conf/openasrinput.conf"
            ),
            ("[OpenASRInput]\nSocketPath=" + str(socket) + "\n").encode(),
            0o644,
        )
        # enable --now leaves an already running, pre-upgrade frozen process
        # untouched. Stop it before reloading the bridge and start a fresh one.
        self.stop()
        previous_socket = socket.stat() if socket.exists() else None
        # Refresh does not unload a mapped addon. Explicit activation must load
        # the installed Fcitx5 plugin, even when an old socket still exists.
        for method in ("Reload",) if self.framework == "fcitx4" else ("Restart",):
            if self.framework == "fcitx4":
                self.run("fcitx-remote", "-r")
            else:
                self.run(
                    "gdbus",
                    "call",
                    "--session",
                    "--dest",
                    "org.fcitx.Fcitx5",
                    "--object-path",
                    "/controller",
                    "--method",
                    "org.fcitx.Fcitx.Controller1." + method,
                )
            for _ in range(30):
                try:
                    current_socket = socket.stat()
                except FileNotFoundError:
                    current_socket = None
                replaced = previous_socket is None or (
                    current_socket is not None
                    and (current_socket.st_ino, current_socket.st_ctime_ns)
                    != (previous_socket.st_ino, previous_socket.st_ctime_ns)
                )
                if current_socket and (self.framework == "fcitx4" or replaced):
                    self.files.manifest["active"] = True
                    self.files.manifest["framework"] = self.framework
                    self.files.commit()
                    try:
                        self.run(
                            "systemctl",
                            "--user",
                            "enable",
                            "--now",
                            "openasrinput.service",
                        )
                    except (OSError, RuntimeError, subprocess.SubprocessError):
                        self.stop()
                        raise
                    return
                time.sleep(0.1)
        hint = (
            "首次安装后请注销重新登录，或执行 fcitx -r 后重试"
            if self.framework == "fcitx4"
            else "请检查 Fcitx5 是否运行"
        )
        raise RuntimeError("原生桥接未就绪，" + hint)

    def start_ibus(self, socket):
        helper = (
            Path(os.environ.get("OPENASRINPUT_APP_ROOT", "/usr/lib/openasrinput"))
            / "ibus/engine.py"
        )
        if not helper.is_file():
            raise RuntimeError("安装包缺少 IBus 桥接")
        self.run(
            "/usr/bin/python3",
            "-c",
            "import gi; gi.require_version('IBus', '1.0'); from gi.repository import IBus",
        )
        self.stop()
        self.run("systemctl", "--user", "stop", "openasrinput-ibus.service", check=False)
        self.files.write(
            self.units / "openasrinput-ibus.service",
            (
                "[Unit]\nDescription=OpenASRInput IBus bridge\nPartOf=openasrinput.service\n"
                "[Service]\nType=simple\nExecStart=/usr/bin/python3 "
                + json.dumps(str(helper))
                + " --socket "
                + json.dumps(str(socket))
                + "\nRestart=on-failure\nRestartSec=3\n"
            ).encode(),
            0o644,
        )
        self.run("systemctl", "--user", "daemon-reload")
        previous_socket = socket.stat() if socket.exists() else None
        self.run("systemctl", "--user", "start", "openasrinput-ibus.service")
        for _ in range(50):
            current_socket = socket.stat() if socket.exists() else None
            replaced = previous_socket is None or (
                current_socket is not None
                and (current_socket.st_ino, current_socket.st_ctime_ns)
                != (previous_socket.st_ino, previous_socket.st_ctime_ns)
            )
            if current_socket and replaced:
                self.files.manifest.update(active=True, framework="ibus")
                self.files.commit()
                try:
                    self.run(
                        "systemctl",
                        "--user",
                        "enable",
                        "--now",
                        "openasrinput.service",
                    )
                except (OSError, RuntimeError, subprocess.SubprocessError):
                    self.stop()
                    raise
                return
            time.sleep(0.1)
        self.run("systemctl", "--user", "stop", "openasrinput-ibus.service", check=False)
        raise RuntimeError("IBus 桥接未就绪，请检查 openasrinput-ibus.service 日志")

    def stop(self):
        self.run(
            "systemctl",
            "--user",
            "stop",
            "openasrinput.service",
            "openasrinput-settings.service",
        )
        (self.state / "settings-ready.json").unlink(missing_ok=True)
        if (self.units / "openasrinput-ibus.service").exists():
            self.run("systemctl", "--user", "stop", "openasrinput-ibus.service", check=False)

    def rollback(self):
        self.framework = self.files.manifest.get("framework", self.framework)
        self.stop()
        self.run(
            "systemctl",
            "--user",
            "disable",
            "openasrinput.service",
            "openasrinput-settings.service",
            check=False,
        )
        self.files.restore()
        self.run("systemctl", "--user", "daemon-reload")
        if self.framework == "fcitx4":
            self.run("fcitx-remote", "-r", check=False)
        elif self.framework == "fcitx5":
            self.run(
                "gdbus",
                "call",
                "--session",
                "--dest",
                "org.fcitx.Fcitx5",
                "--object-path",
                "/controller",
                "--method",
                "org.fcitx.Fcitx.Controller1.Restart",
                check=False,
            )


def activate_for_settings():
    """The application shortcut must not restart an already active input method."""
    try:
        app = PackageDesktop()
        status = app.run("systemctl", "--user", "is-active", "openasrinput.service", check=False)
        if status.stdout.strip() not in ("active", "activating", "reloading"):
            app.start()
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        # Still let the user configure the framework when activation is unavailable.
        print(f"OpenASRInput: {error}", file=sys.stderr)


def dispatch(action):
    app = PackageDesktop()
    if action == "start":
        app.start()
    elif action == "stop":
        app.stop()
    elif action == "rollback":
        app.rollback()
    elif action == "portal":
        url = app.store.read()[0]["portal"]["url"] + "/admin"
        if not open_window(url, "OpenASRPortal"):
            webbrowser.open(url)
    else:
        print(json.dumps(app.store.status(), ensure_ascii=False, indent=2))
