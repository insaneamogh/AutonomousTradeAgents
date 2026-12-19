"""Account-scoped iPhone Home Screen push. Never log capability URLs or push keys."""

import asyncio
import base64
import hashlib
import json
import logging
import os
from typing import Annotated
from uuid import UUID

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pywebpush import WebPushException, webpush
from sqlalchemy import text

from app.middleware.auth import AuthedUser, require_real_auth
from app.services.broker.crypto import decrypt_from_storage, encrypt_for_storage
from engine.db import async_session_factory

router = APIRouter(prefix="/notifications/iphone")
log = logging.getLogger(__name__)
TEST = {
    "title": "Morrow · Test only · KO",
    "body": "Entry: sample breakout above resistance. Exit: sample profit target reached. Paper P&L: +$0.17. No order placed.",
}


class Keys(BaseModel):
    p256dh: str = Field(pattern=r"^[A-Za-z0-9_-]{87}$")
    auth: str = Field(pattern=r"^[A-Za-z0-9_-]{22}$")


class Subscription(BaseModel):
    endpoint: str = Field(
        pattern=r"^https://web\.push\.apple\.com/[A-Za-z0-9_./=-]+$", max_length=2048
    )
    keys: Keys

    def digest(self):
        return hashlib.sha256(self.endpoint.encode()).hexdigest()


def owner(user: Annotated[AuthedUser, Depends(require_real_auth)]) -> UUID:
    return UUID(str(user.id))


@router.get("/key")
async def public_key(user_id: Annotated[UUID, Depends(owner)]):
    secret = os.getenv("MORROW_VAPID_KEY")
    if not secret:
        raise HTTPException(503, "Push unavailable")
    key = ec.derive_private_key(
        int.from_bytes(base64.urlsafe_b64decode(secret + "="), "big"), ec.SECP256R1()
    )
    raw = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return {"key": base64.urlsafe_b64encode(raw).decode().rstrip("=")}


def send(sub: Subscription, message: dict) -> int:
    try:
        result = webpush(
            subscription_info=sub.model_dump(),
            data=json.dumps(message),
            vapid_private_key=os.environ["MORROW_VAPID_KEY"],
            vapid_claims={"sub": "https://autonomoustradeagents-autonomous.up.railway.app"},
            ttl=3600,
            timeout=8,
        )
        return result.status_code
    except WebPushException as exc:
        return getattr(exc.response, "status_code", 503)
    except Exception:
        return 503


@router.post("/status")
async def registration_status(sub: Subscription, user_id: Annotated[UUID, Depends(owner)]):
    async with async_session_factory()() as db:
        found = await db.scalar(
            text("SELECT 1 FROM iphone_push WHERE endpoint_hash=:key AND user_id=:uid"),
            {"key": sub.digest(), "uid": user_id},
        )
    return {"registered": bool(found)}


@router.post("/register")
async def register(sub: Subscription, user_id: Annotated[UUID, Depends(owner)]):
    encrypted = encrypt_for_storage(sub.model_dump_json())
    status = await asyncio.to_thread(send, sub, TEST)
    if not 200 <= status < 300:
        raise HTTPException(
            502, "Apple did not accept the test. Disable and re-enable notifications."
        )
    async with async_session_factory()() as session, session.begin():
        await session.execute(
            text("""INSERT INTO iphone_push VALUES (:key,:uid,:payload)
          ON CONFLICT(endpoint_hash) DO UPDATE SET subscription=EXCLUDED.subscription,user_id=EXCLUDED.user_id"""),
            {"key": sub.digest(), "uid": user_id, "payload": encrypted},
        )
    return {"accepted": True}


async def remove(user_id: UUID, key: str):
    async with async_session_factory()() as session, session.begin():
        await session.execute(
            text("DELETE FROM iphone_push WHERE user_id=:uid AND endpoint_hash=:key"),
            {"uid": user_id, "key": key},
        )


@router.post("/disable")
async def disable(sub: Subscription, user_id: Annotated[UUID, Depends(owner)]):
    await remove(user_id, sub.digest())
    return {"disabled": True}


def exit_message(notice: dict) -> dict:
    pnl = notice["pnl"]
    sign = "+" if pnl > 0 else "−" if pnl < 0 else ""
    signal = notice["signal"]
    if len(signal) > 110:
        signal = signal[:109].rsplit(" ", 1)[0] + "…"
    return {
        "title": f"Morrow · {notice['symbol']} · {sign}${abs(pnl):,.2f} paper P&L",
        "body": f"Exit: {notice['exit']}\nEntry: {signal}",
        "decisionId": notice["id"],
    }


async def notify(factory, user_id: UUID, ids: list[UUID]):
    if not os.getenv("MORROW_VAPID_KEY"):
        return
    async with factory() as session:
        devices = (
            await session.execute(
                text("SELECT endpoint_hash,subscription FROM iphone_push WHERE user_id=:uid"),
                {"uid": user_id},
            )
        ).all()
    if not devices:
        return
    from app.services.notifications.exit_watch import recent

    for notice in await recent(factory, user_id, ids):
        msg = exit_message(notice)
        for key, cipher in devices:
            try:
                sub = Subscription.model_validate_json(decrypt_from_storage(cipher))
                status = await asyncio.to_thread(send, sub, msg)
                if status in (404, 410):
                    await remove(user_id, key)
                log.info("Apple push response: %d", status)
            except Exception:
                log.warning("Apple push failed for a registered device")
