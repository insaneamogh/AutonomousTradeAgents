import base64
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException
from pydantic import ValidationError

from app.services.notifications import iphone


def encode(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def test_apple_payload_is_signed_and_encrypted(monkeypatch):
    secret = ec.generate_private_key(ec.SECP256R1())
    monkeypatch.setenv(
        "MORROW_VAPID_KEY", encode(secret.private_numbers().private_value.to_bytes(32, "big"))
    )
    phone = ec.generate_private_key(ec.SECP256R1()).public_key()
    keys = {
        "auth": encode(os.urandom(16)),
        "p256dh": encode(
            phone.public_bytes(
                serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
            )
        ),
    }
    with pytest.raises(ValidationError):
        iphone.Subscription(endpoint="https://web.push.apple.com.example.org/foo", keys=keys)
    sub = iphone.Subscription(endpoint="https://web.push.apple.com/example", keys=keys)
    calls = []

    def capture(self, method, url, **kwargs):
        calls.append((url, kwargs))
        return SimpleNamespace(status_code=201, text="", headers={})

    monkeypatch.setattr(requests.Session, "request", capture)
    assert iphone.send(sub, iphone.TEST) == 201
    assert calls[0][0] == sub.endpoint
    assert calls[0][1]["headers"]["authorization"].startswith("vapid ")
    assert b"sample breakout" not in calls[0][1]["data"]


def test_other_accounts_cannot_register(monkeypatch):
    monkeypatch.setenv("AGENT_CRON_USER_ID", str(uuid4()))
    with pytest.raises(HTTPException) as error:
        iphone.owner(SimpleNamespace(id=str(uuid4())))
    assert error.value.status_code == 403
