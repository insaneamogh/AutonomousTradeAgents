"""Chat Completions transport for the council's text and function calls."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from types import SimpleNamespace
from typing import Any

import httpx

_ENDPOINTS = {
    "openai": "https://api.openai.com/v1/chat/completions",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
}
_TIMEOUT = httpx.Timeout(60.0, connect=10.0)
_STOP_REASONS = {
    "stop": "end_turn",
    "length": "max_tokens",
    "tool_calls": "tool_use",
    "content_filter": "refusal",
}


class ChatFailure(RuntimeError):
    """Provider failure safe to include in logs."""

    def __init__(
        self,
        provider: str,
        status_code: int,
        reason: str,
        *,
        retry_after: float | None = None,
    ) -> None:
        self.status_code = status_code
        self.retry_after = retry_after
        super().__init__(f"{provider} chat failed ({status_code}, {reason})")


def _text(content: str | list[dict[str, Any]]) -> str:
    if isinstance(content, str):
        return content
    if any(block["type"] != "text" for block in content):
        raise ValueError("expected text blocks")
    return "\n".join(block["text"] for block in content)


def _messages(provider: str, payload: dict[str, Any]) -> list[dict[str, Any]]:
    messages = [{"role": "system", "content": _text(payload["system"])}]
    for message in payload["messages"]:
        role, content = message["role"], message["content"]
        if isinstance(content, str):
            messages.append({"role": role, "content": content})
            continue

        text = []
        calls = []
        for block in content:
            match block["type"]:
                case "text":
                    text.append(block["text"])
                case "tool_use" if role == "assistant":
                    call = {
                        "id": block["id"],
                        "type": "function",
                        "function": {
                            "name": block["name"],
                            "arguments": json.dumps(block["input"]),
                        },
                    }
                    if provider == "gemini" and "extra_content" in block:
                        call["extra_content"] = block["extra_content"]
                    calls.append(call)
                case "tool_result" if role == "user":
                    if text:
                        messages.append({"role": role, "content": "\n".join(text)})
                        text.clear()
                    result = _text(block.get("content", ""))
                    if block.get("is_error"):
                        result = f"Tool error: {result}"
                    messages.append(
                        {"role": "tool", "tool_call_id": block["tool_use_id"], "content": result}
                    )
                case _:
                    raise ValueError("unsupported content block")

        if text or calls or not content:
            turn: dict[str, Any] = {"role": role, "content": "\n".join(text)}
            if calls:
                turn["tool_calls"] = calls
            messages.append(turn)
    return messages


def _request(provider: str, model: str, payload: dict[str, Any]) -> dict[str, Any]:
    token_field = "max_completion_tokens" if provider == "openai" else "max_tokens"
    request = {
        "model": model,
        "messages": _messages(provider, payload),
        token_field: payload["max_tokens"],
    }
    # GPT-5 and o-series reasoning models generally reject non-default sampling.
    reasoning = model.startswith(("gpt-5", "o1", "o3", "o4"))
    if "temperature" in payload and (provider != "openai" or not reasoning):
        request["temperature"] = payload["temperature"]
    if provider == "gemini" and model.startswith("gemini-3.1-flash-lite"):
        request["reasoning_effort"] = "minimal"
    if payload.get("tools"):
        request["tools"] = [
            {
                "type": "function",
                "function": {
                    "name": tool["name"],
                    "description": tool.get("description", ""),
                    "parameters": tool["input_schema"],
                },
            }
            for tool in payload["tools"]
        ]
        choice = payload.get("tool_choice", {"type": "auto"})
        if choice["type"] == "tool":
            request["tool_choice"] = {"type": "function", "function": {"name": choice["name"]}}
        else:
            request["tool_choice"] = {
                "auto": "auto",
                "any": "required",
                "none": "none",
            }[choice["type"]]
        if provider == "openai" and choice.get("disable_parallel_tool_use"):
            request["parallel_tool_calls"] = False
    return request


def _response(provider: str, body: dict[str, Any]) -> SimpleNamespace:
    choice = body["choices"][0]
    message = choice["message"]
    finish = choice["finish_reason"]
    stop_reason = _STOP_REASONS.get(finish, finish)
    blocks = []
    if message.get("refusal"):
        stop_reason = "refusal"
    if stop_reason != "refusal":
        if message.get("content"):
            if not isinstance(message["content"], str):
                raise ValueError("expected text response")
            blocks.append(SimpleNamespace(type="text", text=message["content"]))
        for call in message.get("tool_calls") or []:
            function = call["function"]
            arguments = json.loads(function["arguments"])
            if not isinstance(arguments, dict):
                raise ValueError("expected tool argument object")
            if not all(
                isinstance(value, str) and value for value in (call["id"], function["name"])
            ):
                raise ValueError("expected tool id and name")
            blocks.append(
                SimpleNamespace(
                    type="tool_use",
                    id=call["id"],
                    name=function["name"],
                    input=arguments,
                    extra_content=call.get("extra_content") if provider == "gemini" else None,
                )
            )

    usage = body.get("usage") or {}
    prompt_tokens = int(usage.get("prompt_tokens") or 0)
    output_tokens = int(usage.get("completion_tokens") or 0)
    details = usage.get("prompt_tokens_details") or {}
    cached_tokens = min(max(0, prompt_tokens), max(0, int(details.get("cached_tokens") or 0)))
    return SimpleNamespace(
        content=blocks,
        stop_reason=stop_reason,
        usage=SimpleNamespace(
            input_tokens=max(0, prompt_tokens) - cached_tokens,
            output_tokens=max(0, output_tokens),
            cache_read_input_tokens=cached_tokens,
            cache_creation_input_tokens=0,
        ),
    )


def _retry_after(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after")
    if value is None:
        return None
    try:
        seconds = float(value)
    except ValueError:
        try:
            retry_time = parsedate_to_datetime(value)
            seconds = retry_time.timestamp() - datetime.now(UTC).timestamp()
        except (TypeError, OverflowError, ValueError):
            return None
    return max(0.0, seconds) if math.isfinite(seconds) else None


def _http_status(provider: str, response: httpx.Response) -> int:
    if provider == "gemini" and response.status_code == 400:
        try:
            details = response.json()["error"]["details"]
            if any(info.get("reason") == "API_KEY_INVALID" for info in details):
                return 401
        except (AttributeError, KeyError, TypeError, ValueError):
            pass
    return response.status_code


async def send_chat(
    provider: str, key: str, model: str, payload: dict[str, Any]
) -> SimpleNamespace:
    """Translate Messages inputs and return the shape used by the council."""
    try:
        endpoint = _ENDPOINTS[provider]
        request = _request(provider, model, payload)
    except (KeyError, TypeError, ValueError):
        raise ChatFailure(provider, 400, "invalid request") from None

    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(
                endpoint, json=request, headers={"Authorization": f"Bearer {key}"}
            )
    except httpx.TimeoutException:
        raise ChatFailure(provider, 408, "timeout") from None
    except httpx.HTTPError:
        raise ChatFailure(provider, 503, "connection error") from None
    except (TypeError, ValueError):
        raise ChatFailure(provider, 400, "invalid request") from None

    if not response.is_success:
        raise ChatFailure(
            provider,
            _http_status(provider, response),
            "HTTP error",
            retry_after=_retry_after(response),
        )
    try:
        return _response(provider, response.json())
    except (AttributeError, IndexError, KeyError, OverflowError, TypeError, ValueError):
        raise ChatFailure(provider, 502, "invalid response") from None
