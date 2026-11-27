#!/usr/bin/env python3
"""
Serra — Cactus Needle 3 Sidecar
Reads JSON lines from stdin, runs local tool-call routing via Needle 3,
writes JSON lines to stdout. Stateless per request.

Protocol:
  stdin:  {"text": "...", "tools": [...]}   (one JSON line)
  stdout: {"function_calls": [...], "confidence": 0.9, "none": false}
  or on error: {"error": "..."}
"""
from __future__ import annotations
import json
import sys
import os


def handle(request: dict) -> dict:
    text: str = request.get("text", "")
    tools: list = request.get("tools", [])
    system: str = request.get("system", "")

    if not text or not tools:
        return {"none": True, "function_calls": []}

    try:
        import needle  # type: ignore
        agent = needle.Needle(
            tools=tools,
            system=system or None,
            generation=3,
            stateless=True,
        )
        response = agent.complete(text, max_new_tokens=256)
        agent.close()

        calls = response.get("function_calls") or []
        confidence = response.get("confidence")

        return {
            "function_calls": calls,
            "confidence": confidence,
            "none": len(calls) == 0,
        }
    except Exception as exc:
        return {"error": str(exc), "none": True, "function_calls": []}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            result = handle(req)
        except json.JSONDecodeError as e:
            result = {"error": f"Invalid JSON: {e}", "none": True, "function_calls": []}
        sys.stdout.write(json.dumps(result) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
