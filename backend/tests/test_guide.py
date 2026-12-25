import json
import logging
import sys

import pytest

from app import models
from app.config import settings
from app.database import SessionLocal

API = "/api/v1"
SITUATION = "A private worry about zebras at work"


@pytest.fixture
def shelf(client):
    client.post(f"{API}/shelf/import-text", json={
        "text": "Never Split the Difference, Chris Voss ★4\nQuit, Annie Duke ★3\nMiddlemarch, George Eliot unread"
    })
    return {b["title"]: b for b in client.get(f"{API}/shelf").json()}


def pick(book_id, chapter_id=None, concept="Labeling"):
    return {"book_id": book_id, "concept": concept, "why_it_fits": "w", "try_this": "t",
            "may_not_fit": "m", "chapter_id": chapter_id}


def ask(client, **extra):
    return client.post(f"{API}/guide", json={"situation": SITUATION, **extra})


def test_confirmed_chapter_comes_from_the_database(client, shelf, claude):
    voss = shelf["Never Split the Difference"]
    chapter = next(c for c in voss["chapters"] if c["number"] == "3")
    claude.answer["use_now"] = pick(voss["id"], chapter["id"])
    claude.answer["read_next"] = pick(shelf["Middlemarch"]["id"])
    answer = ask(client).json()
    assert answer["use_now"]["title"] == "Never Split the Difference"
    assert answer["use_now"]["chapter"] == chapter
    assert answer["read_next"]["title"] == "Middlemarch" and answer["read_next"]["chapter"] is None

    request = claude.requests[-1]
    assert request["model"] == "claude-opus-5-6" and request["fallbacks"] == "default"
    assert [b["title"] for b in claude.shelf["not_read_yet"]] == ["Middlemarch"]


def test_chapter_from_another_book_is_not_confirmed(client, shelf, claude):
    chapter_id = shelf["Never Split the Difference"]["chapters"][0]["id"]
    claude.answer["use_now"] = pick(shelf["Quit"]["id"], chapter_id)
    assert ask(client).json()["use_now"]["chapter"] is None


def test_books_off_the_shelf_or_in_the_wrong_slot_are_dropped(client, shelf, claude):
    claude.answer["use_now"] = pick(shelf["Middlemarch"]["id"])
    claude.answer["read_next"] = pick(9999)
    answer = ask(client).json()
    assert answer["use_now"] is None and answer["read_next"] is None
    assert "Nothing on your shelf" in answer["message"]


def test_excluded_books_are_not_offered(client, shelf, claude):
    ask(client, exclude_book_ids=[shelf["Quit"]["id"]])
    assert [b["title"] for b in claude.shelf["already_read"]] == ["Never Split the Difference"]


def test_feedback_is_remembered_and_can_change(client, shelf, claude):
    data = {"book_id": shelf["Quit"]["id"], "concept": "Kill criteria", "helped": True}
    assert client.post(f"{API}/guide/feedback", json=data).status_code == 204
    assert client.post(f"{API}/guide/feedback", json={**data, "helped": False}).status_code == 204
    ask(client)
    assert claude.shelf["past_feedback"] == [{**data, "helped": False}]
    assert client.post(f"{API}/guide/feedback", json={**data, "book_id": 9999}).status_code == 404


def test_situation_is_not_stored_or_logged(client, shelf, claude, caplog):
    caplog.set_level(logging.DEBUG)
    claude.answer["use_now"] = pick(shelf["Quit"]["id"])
    assert ask(client).status_code == 200
    assert "zebras" not in caplog.text
    with SessionLocal() as db:
        for table in models.Base.metadata.sorted_tables:
            assert "zebras" not in str(db.execute(table.select()).all())


def test_empty_shelf(client, claude):
    assert ask(client).status_code == 400
    assert claude.requests == []


@pytest.mark.parametrize("change", [
    {"status": 400}, {"stop_reason": "refusal"}, {"stop_reason": "max_tokens"},
    {"stop_reason": "schema_enforcement_failed"}, {"raw_text": '{"use_now":'},
])
def test_claude_failures_become_clear_errors(client, shelf, claude, change):
    for name, value in change.items():
        setattr(claude, name, value)
    response = ask(client)
    assert response.status_code == 502 and response.json()["detail"]


def test_bad_key(client, shelf, claude):
    claude.status = 401
    assert "ANTHROPIC_API_KEY" in ask(client).json()["detail"]


@pytest.fixture
def no_key(monkeypatch, tmp_path):
    """No API key, no sign-in, and nothing on PATH. Returns the PATH folder."""
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(tmp_path))
    return tmp_path


def install_claude_code(folder, reply, exit_code=0):
    """Put a stand-in `claude` command on PATH that records how it was called."""
    script = folder / "claude"
    script.write_text(
        f"#!{sys.executable}\nimport json, sys\n"
        f"json.dump([sys.argv[1:], sys.stdin.read()], open({str(folder / 'call.json')!r}, 'w'))\n"
        f"print({json.dumps(reply)!r})\nsys.exit({exit_code})\n"
    )
    script.chmod(0o755)


def test_no_key_and_no_claude_code(client, shelf, claude, no_key):
    response = ask(client)
    assert response.status_code == 500 and "Install Claude Code" in response.json()["detail"]


def test_claude_code_is_used_without_a_key(client, shelf, no_key):
    answer = {"use_now": pick(shelf["Quit"]["id"]), "read_next": None, "message": None}
    install_claude_code(no_key, {"is_error": False, "structured_output": answer})
    assert ask(client).json()["use_now"]["title"] == "Quit"
    arguments, question = json.loads((no_key / "call.json").read_text())
    assert SITUATION in question and SITUATION not in " ".join(arguments)
    assert arguments[arguments.index("--tools") + 1] == ""


@pytest.mark.parametrize("reply, exit_code, expected", [
    ({"is_error": True, "result": "Not logged in"}, 1, "Not logged in"),
    ({"is_error": False, "result": "private answer"}, 0, "check that you're signed in"),
    ({"is_error": False, "structured_output": {"use_now": 1}}, 0, "garbled"),
])
def test_claude_code_failures(client, shelf, no_key, reply, exit_code, expected):
    install_claude_code(no_key, reply, exit_code)
    response = ask(client)
    assert response.status_code == 502 and expected in response.json()["detail"]
    assert "private answer" not in response.text
