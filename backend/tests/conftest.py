import json
import os
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

# Must be set before the app is imported
_dir = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_dir}/test.db"
os.environ["ANTHROPIC_API_KEY"] = "test-key"
os.environ["DEBUG"] = "true"

from fastapi.testclient import TestClient  # noqa: E402

from app.core.local_user import ensure_local_user  # noqa: E402
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        ensure_local_user(db)
    return TestClient(app)


class FakeClaude:
    """A local stand-in for the Claude API, so tests run the real SDK end to end."""

    def __init__(self):
        self.requests = []
        self.answer = {"use_now": None, "read_next": None, "message": None}
        self.stop_reason = "end_turn"
        self.status = 200
        self.raw_text = None

    def respond(self, request):
        self.requests.append(request)
        if self.status != 200:
            return {"type": "error", "error": {"type": "api_error", "message": "nope"}}
        text = self.raw_text if self.raw_text is not None else json.dumps(self.answer)
        return {
            "id": "msg_1", "type": "message", "role": "assistant", "model": request["model"],
            "content": [{"type": "text", "text": text}],
            "stop_reason": self.stop_reason, "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }

    @property
    def shelf(self):
        return json.loads(self.requests[-1]["system"][1]["text"])


@pytest.fixture
def claude(monkeypatch):
    fake = FakeClaude()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            payload = json.dumps(fake.respond(body)).encode()
            self.send_response(fake.status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("ANTHROPIC_BASE_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    yield fake
    server.shutdown()
    server.server_close()
