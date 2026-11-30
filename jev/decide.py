"""The /api/decide handler's logic: validate what the browser built, forward it to Jev, return the
answers plus the metadata and trace the UI shows. Pure functions; the client is injected."""

from __future__ import annotations

import json
from typing import Any, Dict

ALLOWED_QUESTIONS = {"motion", "vector", "route", "headlights"}
MAX_STATE_BYTES = 24 * 1024
MAX_CRITERIA = 32
# Jev accepts 6,000 characters (checked live on 11 November 2026). The city suite's busiest moments,
# with several situation clauses at once, need about 3,000; the 2,000 used before rejected one
# request in six there (docs/model-results.md). A new clause must keep the total under 4,000.
MAX_INSTRUCTIONS_CHARS = 6000
MAX_CRITERION_ID_CHARS = 64
MAX_CRITERION_CHARS = 6000
MAX_QUESTIONS_BYTES = 32 * 1024
MAX_STATE_DEPTH = 32
MAX_SAFE_INTEGER = (1 << 53) - 1


class InvalidRequest(ValueError):
    pass


def request_sequence(body: dict, error=InvalidRequest) -> tuple:
    tick, epoch = body.get("tick", 0), body.get("epoch", 0)
    if type(tick) is not int or type(epoch) is not int:
        raise error("tick and epoch must be integers")
    if not 0 <= tick <= MAX_SAFE_INTEGER or not 0 <= epoch <= MAX_SAFE_INTEGER:
        raise error("tick and epoch must be non-negative safe integers")
    return tick, epoch


def _check_state(state: dict) -> None:
    pending = [(state, 1)]
    while pending:
        value, depth = pending.pop()
        if isinstance(value, (dict, list)) and depth > MAX_STATE_DEPTH:
            raise InvalidRequest("state is nested more than %d levels" % MAX_STATE_DEPTH)
        if isinstance(value, dict):
            if any(not isinstance(key, str) for key in value):
                raise InvalidRequest("state object keys must be strings")
            if any(not utf8_text(key) for key in value):
                raise InvalidRequest("state object keys must contain valid Unicode")
            pending.extend((item, depth + 1) for item in value.values())
        elif isinstance(value, list):
            pending.extend((item, depth + 1) for item in value)
        elif isinstance(value, str) and not utf8_text(value):
            raise InvalidRequest("state strings must contain valid Unicode")
        elif value is not None and not isinstance(value, (str, int, float, bool)):
            raise InvalidRequest("state must contain JSON values")


def _shown_id(key: str) -> str:
    """An option id for an error message: quoted, printable and short."""
    shown = "".join(ch if ch.isprintable() else "?" for ch in key[:40])
    return repr(shown + ("..." if len(key) > 40 else ""))


def utf8_text(value: str) -> bool:
    """JSON can carry escaped lone surrogates, which providers cannot decode as Unicode."""
    return not any(0xD800 <= ord(char) <= 0xDFFF for char in value)


def validate_request(body: dict) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise InvalidRequest("decision request must be a JSON object")
    state = body.get("state")
    questions = body.get("questions")
    if not isinstance(state, dict):
        raise InvalidRequest("state must be a JSON object")
    try:
        state_size = len(json.dumps(state, allow_nan=False))
    except (TypeError, ValueError, RecursionError) as err:
        raise InvalidRequest("state must contain finite JSON values") from err
    if state_size > MAX_STATE_BYTES:
        raise InvalidRequest("state is larger than %d bytes (%d)" % (MAX_STATE_BYTES, state_size))
    _check_state(state)
    if not isinstance(questions, dict) or not questions:
        raise InvalidRequest("questions must be a non-empty object")
    clean = {}
    for qid, q in questions.items():
        if qid not in ALLOWED_QUESTIONS:
            raise InvalidRequest(
                "unknown question id %r; questions are %s" % (str(qid)[:40], ", ".join(sorted(ALLOWED_QUESTIONS)))
            )
        if not isinstance(q, dict) or q.get("type") != "choice":
            raise InvalidRequest("question %s must be a choice" % qid)
        criteria = q.get("criteria")
        if not isinstance(criteria, dict) or not 1 <= len(criteria) <= MAX_CRITERIA:
            given = "%d" % len(criteria) if isinstance(criteria, dict) else "none"
            raise InvalidRequest("question %s needs 1..%d criteria (%s given)" % (qid, MAX_CRITERIA, given))
        instructions = q.get("instructions")
        if not isinstance(instructions, str) or not instructions.strip():
            raise InvalidRequest("question %s needs string instructions" % qid)
        if len(instructions) > MAX_INSTRUCTIONS_CHARS:
            raise InvalidRequest(
                "question %s instructions are too long (%d characters; Jev accepts %d)"
                % (qid, len(instructions), MAX_INSTRUCTIONS_CHARS)
            )
        if not utf8_text(instructions):
            raise InvalidRequest("question %s instructions contain invalid Unicode" % qid)
        for key, text in criteria.items():
            if not isinstance(key, str) or not key.strip():
                raise InvalidRequest("criteria for %s must have non-empty ids" % qid)
            if len(key) > MAX_CRITERION_ID_CHARS or not utf8_text(key):
                raise InvalidRequest(
                    "criteria ids for %s must be Unicode text up to %d characters" % (qid, MAX_CRITERION_ID_CHARS)
                )
            if text is not None and not isinstance(text, str):
                raise InvalidRequest("criteria for %s must be strings or null (option %s)" % (qid, _shown_id(key)))
            if text is not None and (len(text) > MAX_CRITERION_CHARS or not utf8_text(text)):
                raise InvalidRequest(
                    "criterion text for %s must be Unicode text up to %d characters (option %s is %d)"
                    % (qid, MAX_CRITERION_CHARS, _shown_id(key), len(text))
                )
        clean[qid] = {"type": "choice", "instructions": instructions, "criteria": dict(criteria)}
    size = len(json.dumps(clean))
    if size > MAX_QUESTIONS_BYTES:
        raise InvalidRequest("questions are larger than %d bytes (%d)" % (MAX_QUESTIONS_BYTES, size))
    tick, epoch = request_sequence(body)
    return {"state": state, "questions": clean, "tick": tick, "epoch": epoch}


def jev_decide(client, body: dict) -> dict:
    req = validate_request(body)
    result = client.system_one(req["state"], req["questions"])
    answers = {}
    for qid, question in req["questions"].items():
        answer = result.answers.get(qid)
        if not isinstance(answer, dict) or answer.get("type", "choice") != "choice":
            continue
        choice = answer.get("choice")
        if isinstance(choice, str) and choice in question["criteria"]:
            answers[qid] = answer
    return {
        "tick": req["tick"],
        "epoch": req["epoch"],
        "answers": answers,
        "meta": dict(result.meta(), source="jev"),
        "trace": result.trace(),
    }


# What a saved snapshot may expect of a live answer (scripts/verify_jev.py checks it).
EXPECT_FIELDS = ("motion", "motion_min_p", "motion_absent", "vector_in", "vector_not_in")


def validate_expect(expect: Any) -> dict:
    """A snapshot's `expect` block with known fields of the right types, or InvalidRequest naming the
    first problem. A misspelt field would otherwise be ignored and its expectation never checked."""
    if expect is None:
        return {}
    if not isinstance(expect, dict):
        raise InvalidRequest("expect must be an object")
    unknown = sorted(str(key)[:40] for key in expect if key not in EXPECT_FIELDS)
    if unknown:
        raise InvalidRequest("expect has unknown field %s; use %s" % (unknown[0], ", ".join(EXPECT_FIELDS)))
    motion = expect.get("motion")
    if "motion" in expect and (not isinstance(motion, str) or not motion.strip()):
        raise InvalidRequest("expect.motion must be an option id")
    if "motion_min_p" in expect:
        p = expect["motion_min_p"]
        if isinstance(p, bool) or not isinstance(p, (int, float)) or not 0 <= p <= 1:
            raise InvalidRequest("expect.motion_min_p must be a probability from 0 to 1")
        if "motion" not in expect:
            raise InvalidRequest("expect.motion_min_p needs expect.motion")
    if "motion_absent" in expect:
        if not isinstance(expect["motion_absent"], bool):
            raise InvalidRequest("expect.motion_absent must be true or false")
        if expect["motion_absent"] and "motion" in expect:
            raise InvalidRequest("expect cannot name a motion and also expect motion to be absent")
    for field in ("vector_in", "vector_not_in"):
        values = expect.get(field)
        if field in expect and (
            not isinstance(values, list)
            or not values
            or not all(isinstance(v, str) and v.strip() for v in values)
            or len(set(values)) != len(values)
        ):
            raise InvalidRequest("expect.%s must be a non-empty list of unique option ids" % field)
    return dict(expect)


# AGENTS.md keeps a question's instructions under 4,000 characters on the city suite (Jev refuses 6,000).
INSTRUCTION_BUDGET_CHARS = 4000


# A saved state this close to MAX_STATE_BYTES leaves little room for a busier moment of the same drive.
STATE_NOTE_SHARE = 0.8


def snapshot_notes(questions: dict, expect: dict, state: Any = None) -> list:
    """What a valid snapshot gets wrong without failing validation: expectations that can never fail
    or name options it does not ask, and instructions over the 4,000-character budget. Shared by
    /api/snapshot/save and scripts/verify_jev.py."""
    out = []
    expect = expect or {}
    vector = questions.get("vector") if isinstance(questions.get("vector"), dict) else {}
    options = set(vector.get("criteria") or {})
    if "vector_not_in" in expect and not set(expect["vector_not_in"]) & options:
        out.append("vector_not_in names no asked option, so it can never fail")
    wanted = set(expect.get("vector_in", ()))
    missing = sorted(wanted - options)
    if missing and wanted & options:
        out.append(
            "vector_in also names %s, which %s not asked" % (", ".join(missing), "is" if len(missing) == 1 else "are")
        )
    motion = questions.get("motion") if isinstance(questions.get("motion"), dict) else None
    if "motion" in expect and (motion is None or expect["motion"] not in (motion.get("criteria") or {})):
        out.append("expected motion %s is not an asked option" % expect["motion"])
    for qid, question in sorted(questions.items()):
        length = len(question.get("instructions", "")) if isinstance(question, dict) else 0
        if length > INSTRUCTION_BUDGET_CHARS:
            out.append(
                "%s instructions are %d characters, over the %d budget" % (qid, length, INSTRUCTION_BUDGET_CHARS)
            )
    if state is not None:
        try:
            size = len(json.dumps(state, allow_nan=False))
        except (TypeError, ValueError, RecursionError):
            size = 0
        if size > STATE_NOTE_SHARE * MAX_STATE_BYTES:
            share = 100 * size // MAX_STATE_BYTES
            out.append("state is %d bytes, %d%% of the %d-byte limit" % (size, share, MAX_STATE_BYTES))
    return out
