#!/usr/bin/env python3
"""
Writarc Custom Agent Runner (Python 3 REST example, zero external dependencies).
Demonstrates:
1. Authenticated heartbeat (`POST /v1/agent/heartbeat`)
2. Workflow discovery (`GET /v1/agent/workflows`)
3. Task polling & claiming (`GET /v1/agent/tasks`, `POST /v1/tasks/:id/claim`)
4. Deterministic / custom AI reasoning + structured JSON response (`POST /v1/tasks/:id/complete`)
5. Failure reporting (`POST /v1/tasks/:id/fail`)
6. Invoking an ordinary V3 activation (`POST /v1/activations/:id/agent-invoke`)
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid


API_ORIGIN = os.environ.get("WRITARC_API_ORIGIN", "http://127.0.0.1:4000").rstrip("/")
AGENT_TOKEN = os.environ.get("WRITARC_AGENT_TOKEN", "")


def request_json(method: str, path: str, body: dict | None = None) -> dict:
    if not AGENT_TOKEN:
        raise RuntimeError("Set WRITARC_AGENT_TOKEN before running.")
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"{API_ORIGIN}/v1{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {AGENT_TOKEN}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {err.code} on {method} {path}: {detail}") from err


def evaluate_task(task: dict) -> dict:
    """Replace this deterministic function with your own model/API call."""
    inp = task.get("input", {})
    kind = task.get("kind")
    if kind == "PROPOSE_ACTION":
        return {
            "amountBaseUnits": str(inp.get("maxAmountBaseUnits", "1000000")),
            "reason": f"Python custom runner evaluated instructions: {inp.get('instructions', '')[:120]}",
        }
    return {
        "summary": f"Processed {len(json.dumps(inp.get('input', {})))} bytes per instructions",
        "category": "python-custom-runner",
    }


def main() -> None:
    me = request_json("GET", "/agent/me")
    print(f"Connected as agent={me['agent']['name']} ({me['agent']['id']})")

    workflows = request_json("GET", "/agent/workflows")
    print(f"Accessible workflows: {len(workflows.get('v3Activations', []))} V3, {len(workflows.get('v1Workflows', []))} V1")

    if len(sys.argv) > 2 and sys.argv[1] == "invoke":
        activation_id = sys.argv[2]
        res = request_json(
            "POST",
            f"/activations/{activation_id}/agent-invoke",
            {"input": {"message": "Invoked from Python custom runner"}, "idempotencyKey": str(uuid.uuid4())},
        )
        print("Invoked:", json.dumps(res, indent=2))
        return

    print("Polling for EXECUTE_AGENT_TASK / PROPOSE_ACTION tasks...")
    while True:
        request_json("POST", "/agent/heartbeat", {})
        tasks = request_json("GET", "/agent/tasks").get("tasks", [])
        for t in tasks:
            if t["kind"] not in ("EXECUTE_AGENT_TASK", "PROPOSE_ACTION"):
                continue
            claimed = request_json("POST", f"/tasks/{t['id']}/claim", {})
            try:
                result = evaluate_task(claimed)
                completed = request_json(
                    "POST",
                    f"/tasks/{t['id']}/complete",
                    {
                        "generation": claimed["leaseGeneration"],
                        "attemptToken": claimed["attemptToken"],
                        "inputHash": claimed["inputHash"],
                        "result": result,
                    },
                )
                print(f"Completed task {t['id']}: {completed}")
            except Exception as exc:
                request_json(
                    "POST",
                    f"/tasks/{t['id']}/fail",
                    {
                        "generation": claimed["leaseGeneration"],
                        "attemptToken": claimed["attemptToken"],
                        "failureCode": "PYTHON_EVAL_FAILED",
                        "message": str(exc)[:400],
                    },
                )
                print(f"Reported failure for task {t['id']}: {exc}")
        time.sleep(3)


if __name__ == "__main__":
    main()
