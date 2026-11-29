# LLM API

Direct API access to Large Language Model capabilities without requiring workflow execution.

## Chat Completion

Send a chat completion request to the configured LLM provider.

```bash
curl -X POST http://localhost:8002/tango/api/llm/v1/chat/completions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "messages": [
      {"role": "system", "content": "You are a security analyst."},
      {"role": "user", "content": "Analyze the security posture of example.com"}
    ],
    "max_tokens": 1000,
    "temperature": 0.7
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `messages` | array | Yes | Array of message objects with `role` and `content` |
| `model` | string | No | Model to use (defaults to provider's default model) |
| `max_tokens` | int | No | Maximum tokens in response |
| `temperature` | float | No | Sampling temperature (0.0-2.0) |
| `top_p` | float | No | Top-p sampling parameter |
| `top_k` | int | No | Top-k sampling parameter |
| `n` | int | No | Number of completions to generate |
| `stream` | bool | No | Forwarded to the provider, but the endpoint always returns a single JSON response (streaming is not supported) |
| `tools` | array | No | Tool definitions for function calling |
| `tool_choice` | string/object | No | Tool selection strategy |
| `response_format` | object | No | Response format (`{"type": "json_object"}`) |

**Message Roles:**
- `system` - System prompt to set assistant behavior
- `user` - User message
- `assistant` - Previous assistant response
- `tool` - Tool call result

**Response:**
```json
{
  "id": "chatcmpl-abc123",
  "model": "gpt-4",
  "content": "Based on my analysis of example.com...",
  "finish_reason": "stop",
  "usage": {
    "prompt_tokens": 50,
    "completion_tokens": 200,
    "total_tokens": 250
  }
}
```

The response is a flattened form of the provider's reply (first choice only), not the raw OpenAI `choices` array. When `model`, `max_tokens`, `temperature`, `top_p` or `top_k` are omitted, the values from the `llm` section of the settings file are used (`temperature` falls back to `0.7`). If `llm.system_prompt` is configured and the request has no `system` message, it is prepended automatically. The upstream request times out after 120 seconds.

**Error Responses:**

| Status | Message |
|--------|---------|
| 400 | `Invalid request body: ...` |
| 400 | `Messages field is required` |
| 500 | `No LLM providers configured` |
| 500 | `No LLM provider available` |
| 500 | `LLM request failed: ...` |
| 500 | `LLM API error: <message> (<type>)` |

---

## With Tools (Function Calling)

```bash
curl -X POST http://localhost:8002/tango/api/llm/v1/chat/completions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "messages": [
      {"role": "user", "content": "What DNS records exist for example.com?"}
    ],
    "tools": [
      {
        "type": "function",
        "function": {
          "name": "dns_lookup",
          "description": "Look up DNS records for a domain",
          "parameters": {
            "type": "object",
            "properties": {
              "domain": {"type": "string", "description": "Domain to look up"},
              "record_type": {"type": "string", "enum": ["A", "AAAA", "MX", "TXT", "NS"]}
            },
            "required": ["domain"]
          }
        }
      }
    ],
    "tool_choice": "auto"
  }'
```

**Response with Tool Calls:**
```json
{
  "id": "chatcmpl-xyz789",
  "model": "gpt-4",
  "content": null,
  "finish_reason": "tool_calls",
  "tool_calls": [
    {
      "id": "call_abc123",
      "type": "function",
      "function": {
        "name": "dns_lookup",
        "arguments": "{\"domain\": \"example.com\", \"record_type\": \"A\"}"
      }
    }
  ],
  "usage": {
    "prompt_tokens": 100,
    "completion_tokens": 25,
    "total_tokens": 125
  }
}
```

---

## Generate Embeddings

Generate vector embeddings for input text.

```bash
curl -X POST http://localhost:8002/tango/api/llm/v1/embeddings \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "input": ["security analysis", "vulnerability assessment"],
    "model": "text-embedding-3-small"
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `input` | array | Yes | Array of strings to embed |
| `model` | string | No | Embedding model (defaults to provider's model) |

**Response:**
```json
{
  "model": "text-embedding-3-small",
  "embeddings": [
    [0.0023, -0.0045, 0.0178, ...],
    [0.0112, -0.0067, 0.0234, ...]
  ],
  "usage": {
    "prompt_tokens": 10,
    "total_tokens": 10
  }
}
```

**Error Responses:** `400` `Input field is required`; `500` `No LLM providers configured`, `Embedding request failed: ...`, `Embedding API error: <message> (<type>)`.

If the provider's base URL ends in `/chat/completions`, the request is sent to the same URL with that suffix replaced by `/embeddings`.

---

## Agent Chat Completion (ACP)

Spawn a local ACP coding agent as a subprocess, send it the conversation as a single prompt, and return its output in the OpenAI chat-completion format. Unlike the LLM endpoints above, this does not call the configured LLM provider; it runs an agent binary on the server host.

```bash
curl -X POST http://localhost:8002/tango/api/agent/chat/completions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-code",
    "messages": [
      {"role": "system", "content": "You are a security analyst."},
      {"role": "user", "content": "Summarize the findings in ./report.md"}
    ]
  }'
```

**Request Body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `messages` | array | Yes | Message objects with `role` and `content` (both strings). Messages are joined into one prompt as `role: content` lines; empty contents are skipped |
| `model` | string | No | Agent name: `claude-code` (default), `codex`, `opencode`, or `gemini`. An unknown or empty value falls back to `claude-code` |

**Response:**
```json
{
  "id": "agent-1736935800000000000",
  "object": "chat.completion",
  "created": 1736935800,
  "model": "claude-code",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "The report lists three high-severity findings..."
      },
      "finish_reason": "stop"
    }
  ]
}
```

There is no `usage` object and no streaming. Only one agent subprocess may run at a time, and a request is cut off after 10 minutes.

**Error Responses:**

| Status | Message |
|--------|---------|
| 400 | `Invalid request body: ...` |
| 400 | `Messages field is required and must not be empty` |
| 400 | `Messages must contain at least one non-empty content` |
| 409 | `An agent is already running. Only one agent subprocess is allowed at a time.` |
| 500 | `Agent execution failed: ...` |
