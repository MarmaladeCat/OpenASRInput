"""Independent settings UI for OpenASRInput."""

import asyncio
import hmac
import logging
import secrets
import sys
import time
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import ClientError, web

from .. import __version__
from ..adapters.audio_devices import devices as audio_devices
from ..adapters.portal import PortalClient, PortalRequestError
from ..adapters.text_edit import TextEditor
from ..application.calibration import ACTIVE, Calibration
from ..desktop_window import open_window
from ..infrastructure.config import ConfigConflict, ConfigStore, atomic_json
from ..infrastructure.model_cards import merge_cards, require_complete
from ..infrastructure.portal_cards import fingerprint as portal_fingerprint
from ..infrastructure.portal_cards import merge_cards as merge_portal_cards
from ..infrastructure.portal_cards import validate_card as validate_portal_card
from ..settings_host import SettingsHost
from .settings_auth import SettingsAuth
from .themes import public_themes

ASSETS = Path(__file__).with_name("web")
BRANDING = Path(__file__).with_name("branding")


class SettingsServer:
    def __init__(self, store=None, *, clock=time.time, host=None):
        self.store = store or ConfigStore()
        self.host = host
        self.auth = SettingsAuth(self.store.path, host) if host else None
        self.clock = clock
        self.token = secrets.token_urlsafe(32)
        self.connection_secret = secrets.token_bytes(32)
        self.page_sessions = {}
        self.calibration_owner = None
        self.origin = ""
        self.browser_loads = {}
        self.browser_tasks = set()
        self.calibration = Calibration(self.store)

    async def open_settings(self, portal_url="", timeout=20):
        # A fresh navigation nonce distinguishes this browser tab from health
        # probes and other settings windows. Open Portal only after Input loads.
        nonce = secrets.token_urlsafe(16)
        loaded = asyncio.Event()
        self.browser_loads[nonce] = loaded
        url = self.origin + "/?launch=" + nonce + "#token=" + self.token
        try:
            if not await asyncio.to_thread(open_window, url, "OpenASRInput"):
                await asyncio.to_thread(webbrowser.open, url, new=2)
            if portal_url:
                await self.open_after_navigation(loaded, portal_url, timeout)
        finally:
            self.browser_loads.pop(nonce, None)

    def queue_open(self, portal_url=""):
        if portal_url:
            parsed = urlsplit(portal_url)
            if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username:
                raise ValueError("Portal 设置地址必须为 HTTP/HTTPS 网页")
        task = asyncio.create_task(self.open_settings(portal_url))
        self.browser_tasks.add(task)
        task.add_done_callback(self.browser_tasks.discard)

    async def open_after_navigation(self, loaded, portal_url, timeout=20):
        try:
            await asyncio.wait_for(loaded.wait(), timeout)
        except asyncio.TimeoutError:
            logging.warning("Input settings did not load before Portal launch")
        finally:
            if self.browser_loads.get("") is loaded:
                self.browser_loads.pop("")
        if not await asyncio.to_thread(open_window, portal_url, "OpenASRPortal"):
            await asyncio.to_thread(webbrowser.open, portal_url, new=2, autoraise=True)

    async def close_browsers(self, app):
        await self.calibration.close()
        tasks = list(self.browser_tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def open_browser(self, request):
        body = await request.json()
        self.queue_open(body.get("portalUrl", ""))
        return web.json_response({"ok": True})

    def session_deadline(self, minutes):
        return {
            "timeoutMinutes": minutes,
            "expiresAt": self.clock() + minutes * 60 if minutes else None,
        }

    @staticmethod
    def session_view(session):
        deadline = session["expiresAt"]
        return {**session, "expiresAt": deadline * 1000 if deadline is not None else None}

    def check_page_session(self, request):
        if request["launcher"]:
            return
        session = self.page_sessions.get(request["page_token"])
        if session is None or (
            session["expiresAt"] is not None and self.clock() >= session["expiresAt"]
        ):
            raise web.HTTPUnauthorized(text="设置会话已失效，请重新打开设置")

    async def prune_sessions(self):
        expired = [
            token
            for token, session in self.page_sessions.items()
            if session["expiresAt"] is not None and self.clock() >= session["expiresAt"]
        ]
        for token in expired:
            self.page_sessions.pop(token, None)
        if self.calibration_owner is not None and self.calibration_owner not in self.page_sessions:
            # Serialize cleanup with start/apply/cancel, and recheck ownership after waiting.
            async with self.calibration.operation:
                if self.calibration_owner is None or self.calibration_owner in self.page_sessions:
                    return
                self.calibration_owner = None
                await self.calibration.close()
                if self.calibration.job["state"] in ACTIVE | {"await-validation"}:
                    self.calibration.job.update(
                        state="cancelled", message="设置页已离开，校准已结束。", canApply=False
                    )

    async def session_lifecycle(self, app):
        async def sweep():
            while True:
                await asyncio.sleep(1)
                await self.prune_sessions()

        task = asyncio.create_task(sweep())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            self.page_sessions.clear()

    def new_session(self):
        config, _ = self.store.read()
        token = secrets.token_urlsafe(32)
        session = self.session_deadline(config["settings"]["timeoutMinutes"])
        self.page_sessions[token] = session
        return web.json_response({"token": token, "settingsSession": self.session_view(session)})

    async def login(self, request):
        await self.auth.login(request)
        return self.new_session()

    async def page_session(self, request):
        if request.method == "POST":
            if not request["launcher"]:
                raise web.HTTPForbidden(text="请通过 settings 命令重新打开设置")
            return self.new_session()
        if request["launcher"]:
            raise web.HTTPUnauthorized(text="请通过 settings 命令重新打开设置")
        return web.json_response({"settingsSession": self.session_view(request["page_session"])})

    @web.middleware
    async def boundary(self, request, handler):
        try:
            if request.path.startswith("/api/"):
                await self.prune_sessions()
                authorization = request.headers.get("Authorization", "")
                request["launcher"] = self.host is None and secrets.compare_digest(
                    authorization.encode(), ("Bearer " + self.token).encode()
                )
                token = authorization.removeprefix("Bearer ")
                session = (
                    self.page_sessions.get(token) if authorization.startswith("Bearer ") else None
                )
                if not request["launcher"] and session is None:
                    raise web.HTTPUnauthorized(text="设置会话已失效，请重新打开设置")
                request["page_session"] = session
                request["page_token"] = token if session is not None else None
                if self.host is None and request.headers.get("Origin") not in (None, self.origin):
                    raise web.HTTPForbidden(text="设置请求来源无效")
                if request.path == "/api/settings/open" and not request["launcher"]:
                    raise web.HTTPForbidden(text="请通过 settings 命令重新打开设置")
                if request.can_read_body:
                    # A request started just before expiry must not save a slowly arriving body.
                    await request.read()
                    await self.prune_sessions()
                    self.check_page_session(request)
            response = await handler(request)
        except ConfigConflict as error:
            response = web.json_response({"error": str(error)}, status=409)
        except (ValueError, KeyError, TypeError) as error:
            response = web.json_response({"error": str(error)}, status=400)
        except PortalRequestError as error:
            response = web.json_response({"error": str(error), "code": error.code}, status=502)
        except (OSError, asyncio.TimeoutError, ClientError) as error:
            response = web.json_response({"error": "连接或配置操作失败：" + str(error)}, status=502)
        except web.HTTPException as error:
            response = web.json_response({"error": error.text}, status=error.status)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
        )
        return response

    def app(self):
        app = web.Application(middlewares=[self.boundary], client_max_size=8 * 1024 * 1024)
        app.router.add_get("/", self.asset)
        app.router.add_get("/{name:settings-access\\.js}", self.asset)
        if self.auth:
            app.router.add_get("/_settings/info", self.auth.info)
            app.router.add_post("/_settings/login", self.login)
        app.router.add_get("/branding/logo.svg", self.logo)
        app.router.add_get("/{name:settings\\.(?:css|mjs)}", self.asset)
        app.router.add_get("/{name:personal-hotwords\\.mjs}", self.asset)
        app.router.add_get("/{name:model-cards\\.mjs}", self.asset)
        app.router.add_get("/{name:portal-cards\\.mjs}", self.asset)
        app.router.add_get("/{name:form-utils\\.mjs}", self.asset)
        app.router.add_get("/{name:audio-calibration\\.mjs}", self.asset)
        app.router.add_get("/{name:settings-session\\.mjs}", self.asset)
        app.router.add_get(
            "/{name:(?:themes|i18n|messages|dynamic-messages|error-messages)\\.mjs}", self.asset
        )
        app.router.add_get("/api/config", self.config)
        app.router.add_get("/api/health", self.health)
        app.router.add_post("/api/settings/open", self.open_browser)
        app.router.add_post("/api/settings/session", self.page_session)
        app.router.add_get("/api/settings/session", self.page_session)
        app.cleanup_ctx.append(self.session_lifecycle)
        app.on_cleanup.append(self.close_browsers)
        app.router.add_patch("/api/config", self.save)
        app.router.add_get("/api/themes", self.themes)
        app.router.add_get("/api/status", self.status)
        app.router.add_post("/api/portal/test", self.test_portal)
        app.router.add_post("/api/text-model/{action:test|models}", self.text_model)
        for method in ("GET", "PATCH", "DELETE"):
            app.router.add_route(method, "/api/portal/hotwords", self.hotwords)
        app.router.add_get("/api/portal/hotwords/catalog", self.hotwords)
        app.router.add_post("/api/portal/hotwords/dictionaries", self.hotwords)
        app.router.add_get("/api/portal/hotwords/dictionaries/{dictionary_id}", self.hotwords)
        for method in ("PATCH", "DELETE"):
            app.router.add_route(
                method, "/api/portal/hotwords/dictionaries/{dictionary_id}", self.hotwords
            )
        app.router.add_post("/api/audio/devices", self.devices)
        app.router.add_get("/api/audio/calibration", self.calibration_status)
        app.router.add_post("/api/audio/calibration/{action}", self.calibration_action)
        return app

    async def asset(self, request):
        if request.path == "/":
            loaded = self.browser_loads.get(request.query.get("launch", ""))
            if loaded is not None:
                loaded.set()
        return web.FileResponse(ASSETS / request.match_info.get("name", "index.html"))

    async def logo(self, request):
        return web.FileResponse(BRANDING / "logo.svg")

    async def config(self, request):
        return web.json_response(self.store.public())

    async def health(self, request):
        return web.json_response(
            {
                "service": "OpenASRInput.Settings",
                "version": __version__,
                "apiVersion": 1,
                "features": [
                    "personal-hotwords",
                    "dictionary-import",
                    "portal-cards",
                    "audio-calibration",
                ],
            }
        )

    async def save(self, request):
        body = await request.json()
        value = self.store.save(body["patch"], body["revision"])
        session = request["page_session"]
        if session is not None:
            minutes = body["patch"].get("settings", {}).get("timeoutMinutes")
            if minutes is not None and minutes != session["timeoutMinutes"]:
                session.update(self.session_deadline(minutes))
            value["settingsSession"] = self.session_view(session)
        return web.json_response(value)

    async def themes(self, request):
        return web.json_response({"themes": public_themes()})

    async def status(self, request):
        return web.json_response(self.store.status())

    async def test_portal(self, request):
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("Portal 测试请求必须是 JSON 对象")
        if "card" in body:
            config, revision = self.store.read()
            if body.get("revision") != revision:
                raise ConfigConflict("Portal 卡已更新，请重新载入后测试")
            portal = merge_portal_cards([body["card"]], config["portal"]["cards"])[0]
            validate_portal_card(portal, complete=True)
        else:
            portal = self.store.patched({"portal": body.get("portal", {})})["portal"]
        if not portal["apiKey"]:
            raise ValueError("请填写 Portal 接入 Key")
        started = time.monotonic()
        try:
            async with PortalClient(portal["url"], portal["apiKey"], portal["profileId"]) as client:
                capabilities = await client.capabilities()
                listing = await client.profiles()
        except (
            ValueError,
            OSError,
            asyncio.TimeoutError,
            ClientError,
            PortalRequestError,
        ) as error:
            if "card" not in body:
                raise
            message = (str(error) or "连接超时或请求失败").replace(portal["apiKey"], "[redacted]")
            result = {
                "ok": False,
                "error": message[:500],
                "elapsedMs": round((time.monotonic() - started) * 1000),
            }
            self.store.record_portal_result(portal, result)
            return web.json_response(result)
        profiles = []
        for profile in listing.get("profiles", []):
            profiles.append(
                {
                    "id": profile["id"],
                    "title": profile.get("title", profile["id"]),
                    "provider": profile.get("provider", ""),
                    "capabilities": profile.get("capabilities", {}),
                    "latencyClass": profile.get("capabilities", {}).get("latencyClass", "unknown"),
                    "textProcessing": profile.get("capabilities", {}).get(
                        "textProcessing", "unknown"
                    ),
                }
            )
        result = {
            "ok": True,
            "elapsedMs": round((time.monotonic() - started) * 1000),
            "profiles": profiles,
            "defaultProfileId": listing.get("defaultProfileId"),
            "maxRecordingMs": capabilities.get("maxRecordingMs", 300000),
        }
        if "card" in body:
            self.store.record_portal_result(portal, result)
        return web.json_response(result)

    async def devices(self, request):
        return web.json_response(await audio_devices())

    async def calibration_status(self, request):
        return web.json_response(self.calibration.view())

    async def calibration_action(self, request):
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError("校准请求必须是 JSON 对象")
        action = request.match_info["action"]
        if action == "start":
            result = await self.calibration.start(body.get("revision"))
            self.calibration_owner = request["page_token"]
            # Starting may have waited for the preceding job's cleanup across the deadline.
            await self.prune_sessions()
            self.check_page_session(request)
        elif action == "reset":
            if self.calibration.job["state"] in ACTIVE | {"await-validation"}:
                raise ValueError("请先取消校准任务")
            config, revision = self.store.read()
            if body.get("revision") != revision:
                raise ConfigConflict("设置已变化，请重新载入后恢复")
            device = await self.calibration.device_resolver(config["audio"]["deviceId"])
            profiles = [x for x in config["audio"]["calibrations"] if x["deviceId"] != device["id"]]
            value = self.store.save({"audio": {"calibrations": profiles}}, body.get("revision"))
            self.calibration.job.update(state="idle", canApply=False, message="已恢复手动增益。")
            return web.json_response({"job": self.calibration.view(), "settings": value})
        else:
            result = await self.calibration.action(body.get("id"), action)
        return web.json_response(
            {"job": result, **({"settings": self.store.public()} if action == "apply" else {})}
        )

    async def text_model(self, request):
        body = await request.json()
        current, revision = self.store.read()
        if body.get("revision") != revision:
            raise ConfigConflict("模型卡已更新，请重新载入后重试")
        card = merge_cards([body["card"]], current["textEdit"]["cards"])[0]
        require_complete(card, model=request.match_info["action"] != "models")
        editor = TextEditor(card)
        if request.match_info["action"] == "models":
            result = {"models": await editor.models(), "updatedAt": time.time()}
            self.store.record_model_result(card, "models", result)
            return web.json_response(result)
        started = time.monotonic()
        try:
            await editor.edit("这是一段测试文本。", "将这句话改为礼貌的问候，只返回一句简短中文。")
        except ValueError as error:
            self.store.record_model_result(card, "test", {"ok": False, "error": str(error)})
            raise
        result = {"ok": True, "elapsedMs": round((time.monotonic() - started) * 1000)}
        self.store.record_model_result(card, "test", result)
        return web.json_response(result)

    async def hotwords(self, request):
        config, revision = self.store.read()
        portal = config["portal"]
        # An unrelated settings save must not invalidate an open word list.
        identity = portal["activePortalCardId"] + ":" + portal_fingerprint(portal)
        connection = hmac.digest(self.connection_secret, identity.encode(), "sha256").hex()
        if not portal["apiKey"]:
            raise ValueError("请先在语音识别中保存 Portal 地址和接入 Key")
        body = None
        if request.method != "GET":
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("热词请求必须为 JSON 对象")
            if body.get("configRevision") not in (connection, revision):
                raise ConfigConflict("Portal 连接配置已更新，请刷新热词后重试")
        async with PortalClient(portal["url"], portal["apiKey"], portal["profileId"]) as client:
            capabilities = await client.capabilities()
            if capabilities.get("hotwords", {}).get("version") != 1:
                raise ValueError("此 Portal 尚不支持热词 API，请升级 Portal")
            dictionary_support = bool(capabilities.get("hotwords", {}).get("dictionaries"))
            is_dictionary = request.path != "/api/portal/hotwords"
            if is_dictionary:
                if not dictionary_support:
                    raise ValueError("此 Portal 尚不支持词库导入，请升级 Portal")
                if request.path.endswith("/catalog"):
                    result = await client.dictionary_catalog()
                else:
                    result = await client.hotword_dictionary(
                        request.method,
                        {key: value for key, value in body.items() if key != "configRevision"}
                        if body is not None
                        else None,
                        request.match_info.get("dictionary_id"),
                    )
            elif request.method == "DELETE":
                await client.clear_hotword_statistics()
                result = await client.hotwords()
            else:
                result = await client.hotwords(
                    request.method,
                    {"revision": body.get("revision"), "settings": body.get("settings")}
                    if body is not None
                    else None,
                )
        return web.json_response(
            {**result, "configRevision": connection, "dictionarySupport": dictionary_support}
        )


async def serve(
    store, *, port=10088, open_window=True, ready_file=None, announce=True, portal_settings_url="",
    mode="local", host=None,
):
    host = host or SettingsHost("OpenASRInput", mode == "remote")
    activation = None
    if sys.platform == "linux" and open_window and not host.remote and port:
        activation = await host.claim_desktop(store.path, port)
        if activation is None:
            return
    server = SettingsServer(store, host=host)

    def ready(info):
        if ready_file:
            atomic_json(Path(ready_file), {"url": info["settingsUrl"], "urls": info["urls"]})
        if portal_settings_url and not host.remote:
            parsed = urlsplit(portal_settings_url)
            if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username:
                raise ValueError("Portal 设置地址必须为 HTTP/HTTPS 网页")
            loaded = server.browser_loads[""] = asyncio.Event()
            task = asyncio.create_task(server.open_after_navigation(loaded, portal_settings_url))
            server.browser_tasks.add(task)
            task.add_done_callback(server.browser_tasks.discard)

    try:
        await host.run(server.app(), port, "/", display=open_window, ready=ready, announce=announce)
    finally:
        if activation is not None:
            activation.close()
            await activation.wait_closed()
        if ready_file and host.origins:
            Path(ready_file).unlink(missing_ok=True)
