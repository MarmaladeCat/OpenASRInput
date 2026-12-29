"""Password verifier and an optional per-user local sign-in grant."""

import asyncio
import hashlib
import json
import secrets
import time

from aiohttp import web

from ..infrastructure.config import atomic_json
from ..infrastructure.platform_support import exclusive_lock


class SettingsAuth:
    def __init__(self, config, host):
        self.path = config.with_suffix(".settings-auth.json")
        self.host = host
        self.attempts = []
        self.busy = asyncio.Lock()

    def read(self):
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None

    async def info(self, request):
        self.host.verify(request)
        record = self.read()
        return web.json_response({
            "initialized": record is not None,
            "local": not self.host.remote,
            "remembered": bool(record and not self.host.remote and record["localUntil"] > time.time()),
        }, headers={"Cache-Control": "no-store"})

    def check(self, data):
        self.path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        with exclusive_lock(self.path.with_suffix(".lock")):
            record = self.read()
            setup = data.get("setup") is True
            if setup != (record is None):
                raise web.HTTPConflict(text="请刷新页面 / Reload this page")
            remember = not self.host.remote and data.get("remember") is True
            if data.get("remembered") is True:
                if not self.host.remote and record and record["localUntil"] > time.time():
                    # Unchecking allows this final sign-in without extending the grant.
                    if not remember:
                        record["localUntil"] = 0
                        atomic_json(self.path, record)
                    return
                raise web.HTTPUnauthorized(text="请使用密码登录 / Enter your password")
            password = data.get("password")
            if not isinstance(password, str) or not 12 <= len(password) <= 1024:
                raise web.HTTPBadRequest(text="密码需要 12–1024 个字符 / Use 12–1024 characters")
            if setup and password != data.get("confirmPassword"):
                raise web.HTTPBadRequest(text="两次密码不一致 / Passwords do not match")
            salt = secrets.token_bytes(16) if setup else bytes.fromhex(record["salt"])
            digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600000).hex()
            if setup:
                record = {"salt": salt.hex(), "digest": digest, "localUntil": 0}
            elif not secrets.compare_digest(record["digest"], digest):
                raise web.HTTPUnauthorized(text="密码错误 / Incorrect password")
            # Local launches require a fresh random proof from this OS user's
            # launcher. No password or reusable browser credential is stored.
            if remember:
                record["localUntil"] = time.time() + 30 * 86400
            elif not self.host.remote:
                record["localUntil"] = 0
            if setup or not self.host.remote:
                atomic_json(self.path, record)

    async def login(self, request):
        self.host.verify(request)
        if request.content_type != "application/json" or not 0 < (request.content_length or 0) <= 16384:
            raise web.HTTPBadRequest()
        try:
            data = await request.json()
        except ValueError:
            raise web.HTTPBadRequest() from None
        if not isinstance(data, dict):
            raise web.HTTPBadRequest()
        async with self.busy:
            now = time.monotonic()
            self.attempts = [t for t in self.attempts if t > now - 60]
            if len(self.attempts) >= 10:
                raise web.HTTPTooManyRequests(text="稍后重试 / Retry later")
            self.attempts.append(now)
            await asyncio.to_thread(self.check, data)
