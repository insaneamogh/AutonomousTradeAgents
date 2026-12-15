import json
from functools import partial

import httpx
import pytest

from trading_agents import chat_transport

_PAYLOAD = {
    "system": [{"type": "text", "text": "System", "cache_control": {"type": "ephemeral"}}],
    "messages": [{"role": "user", "content": "Read a quote."}],
    "max_tokens": 128,
    "temperature": 0,
}


def _mock_client(monkeypatch, handler):
    monkeypatch.setattr(
        chat_transport.httpx,
        "AsyncClient",
        partial(httpx.AsyncClient, transport=httpx.MockTransport(handler)),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("provider", "model", "endpoint", "token_field"),
    [
        (
            "openai",
            "gpt-5-mini",
            "https://api.openai.com/v1/chat/completions",
            "max_completion_tokens",
        ),
        (
            "gemini",
            "gemini-3-flash-preview",
            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            "max_tokens",
        ),
    ],
)
async def test_chat_transport(monkeypatch, provider, model, endpoint, token_field):
    def handler(request):
        assert str(request.url) == endpoint
        assert request.headers["authorization"] == "Bearer test-key"
        body = json.loads(request.content)
        assert body["model"] == model
        assert body[token_field] == 128
        assert body["messages"] == [
            {"role": "system", "content": "System"},
            {"role": "user", "content": "Read a quote."},
        ]
        assert ("temperature" in body) == (provider == "gemini")
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": "{}", "role": "assistant"}, "finish_reason": "stop"}
                ],
                "usage": {
                    "prompt_tokens": 20,
                    "prompt_tokens_details": {"cached_tokens": 4},
                    "completion_tokens": 5,
                },
            },
        )

    _mock_client(monkeypatch, handler)
    result = await chat_transport.send_chat(provider, "test-key", model, _PAYLOAD)
    assert result.content[0].text == "{}"
    assert result.stop_reason == "end_turn"
    assert result.usage.input_tokens == 16
    assert result.usage.cache_read_input_tokens == 4
    assert result.usage.output_tokens == 5


@pytest.mark.asyncio
async def test_gemini_round_trips_tool_signature(monkeypatch):
    signature = {"google": {"thought_signature": "opaque"}}
    call = {
        "id": "call-1",
        "type": "function",
        "function": {"name": "quote", "arguments": '{"ticker": "ABC"}'},
        "extra_content": signature,
    }
    payload = {
        **_PAYLOAD,
        "tools": [{"name": "quote", "input_schema": {"type": "object"}}],
        "tool_choice": {"type": "tool", "name": "quote"},
    }

    def handler(request):
        body = json.loads(request.content)
        assert body["tool_choice"] == {"type": "function", "function": {"name": "quote"}}
        assert body["tools"] == [
            {
                "type": "function",
                "function": {
                    "name": "quote",
                    "description": "",
                    "parameters": {"type": "object"},
                },
            },
        ]
        if body["messages"][-1]["role"] == "tool":
            assert body["messages"][-2]["tool_calls"] == [call]
            assert body["messages"][-1] == {
                "role": "tool",
                "tool_call_id": "call-1",
                "content": "100",
            }
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "Done."}, "finish_reason": "stop"}]},
            )
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {"content": None, "tool_calls": [call]},
                        "finish_reason": "tool_calls",
                    }
                ]
            },
        )

    _mock_client(monkeypatch, handler)
    first = await chat_transport.send_chat("gemini", "test-key", "gemini-test", payload)
    assert first.stop_reason == "tool_use"
    block = first.content[0]
    assert block.input == {"ticker": "ABC"}
    assert block.extra_content == signature
    payload["messages"] = [
        *payload["messages"],
        {"role": "assistant", "content": [vars(block)]},
        {
            "role": "user",
            "content": [
                {"type": "tool_result", "tool_use_id": "call-1", "content": "100"},
            ],
        },
    ]
    second = await chat_transport.send_chat("gemini", "test-key", "gemini-test", payload)
    assert second.content[0].text == "Done."


@pytest.mark.asyncio
@pytest.mark.parametrize(("http_status", "failure_status"), [(429, 429), (200, 502)])
async def test_provider_error_does_not_include_response_content(
    monkeypatch,
    http_status,
    failure_status,
):
    _mock_client(
        monkeypatch, lambda request: httpx.Response(http_status, text="sensitive response")
    )
    with pytest.raises(chat_transport.ChatFailure) as raised:
        await chat_transport.send_chat("openai", "test-key", "gpt-test", _PAYLOAD)
    assert raised.value.status_code == failure_status
    assert "sensitive response" not in str(raised.value)
    assert "test-key" not in str(raised.value)


@pytest.mark.asyncio
async def test_gemini_remaps_invalid_key_and_preserves_retry_header(monkeypatch):
    def handler(request):
        assert json.loads(request.content)["reasoning_effort"] == "minimal"
        return httpx.Response(
            400,
            headers={"Retry-After": "42"},
            json={"error": {"details": [{"reason": "API_KEY_INVALID"}]}},
        )

    _mock_client(monkeypatch, handler)
    with pytest.raises(chat_transport.ChatFailure) as raised:
        await chat_transport.send_chat("gemini", "test-key", "gemini-3.1-flash-lite", _PAYLOAD)
    assert raised.value.status_code == 401
    assert raised.value.retry_after == 42
