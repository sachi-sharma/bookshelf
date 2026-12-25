"""
The guide: describe a situation, get an idea to use from a book on your shelf.

The model chooses books and chapters by ID from the shelf it is given, and every
ID is checked here. Chapter titles shown to the user always come from the
database, never from the model.
"""
import json
import logging
import os
import shutil
import subprocess
import tempfile
from typing import List, Optional

import anthropic
from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app import models, schemas
from app.config import settings
from app.core.exceptions import ConfigurationError, ExternalAPIError, ValidationError as BadRequest
from app.services import shelf_service

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You help one reader use the books on their own shelf. They describe a situation, and you point them to the idea from their books that would help most.

Fill two slots, each only if there is a real fit:
- use_now: an idea from a book in "already_read" that they can apply to this situation.
- read_next: a book in "not_read_yet" worth reading for this situation.

Choosing:
- Pick the best fit for the situation, not the highest rated book. Novels and memoirs count: for grief, change or loneliness, how a character lived through something can help more than a technique.
- Leave a slot null rather than force a weak match. If both are null, use message to say plainly that nothing on the shelf fits.
- Use only ideas you are sure are in that specific book. An idea from the same author's other books does not count. If you are unsure, choose another book.
- "past_feedback" shows which ideas this reader said helped or did not. Do not repeat an idea that did not help.

Writing each pick, in plain, warm, direct language:
- concept: the idea's name, up to 8 words. Name the idea only, with no details of the reader's situation.
- why_it_fits: one or two sentences linking the idea to what they described.
- try_this: one concrete thing to do or say soon, in at most three sentences.
- may_not_fit: one sentence on when this advice could fail or backfire here.
- chapter_id: the ID of the listed chapter that covers the idea. Use null if the book lists no chapters or you are not sure which one it is.
- Never mention a chapter number, chapter title or page in the text fields, and never present words as a quotation from the book. The app shows the chapter itself.
- Do not claim to know anything about the reader beyond what they wrote.

If the situation suggests someone may be in danger, being abused, or thinking about harming themselves, leave both slots null and use message to say so with care and encourage them to contact local emergency services, a crisis line or someone they trust now. For serious medical, legal or financial decisions, you may still offer an idea, and use message to say a professional should be involved. Otherwise message is null."""


class _Pick(BaseModel):
    book_id: int
    concept: str
    why_it_fits: str
    try_this: str
    may_not_fit: str
    chapter_id: Optional[int]


class _Answer(BaseModel):
    use_now: Optional[_Pick]
    read_next: Optional[_Pick]
    message: Optional[str]


def _is_unread(book: schemas.ShelfBook) -> bool:
    return book.status in (None, "want_to_read")


def _describe(book: schemas.ShelfBook) -> dict:
    described = {"book_id": book.id, "title": book.title, "author": book.author}
    if book.rating:
        described["reader_rating"] = book.rating
    if book.chapters:
        described["chapters"] = [{"chapter_id": c.id, "title": c.title} for c in book.chapters]
    return described


def _shelf_prompt(shelf: List[schemas.ShelfBook], feedback: List[models.GuideFeedback]) -> str:
    return json.dumps({
        "already_read": [_describe(b) for b in shelf if not _is_unread(b)],
        "not_read_yet": [_describe(b) for b in shelf if _is_unread(b)],
        "past_feedback": [
            {"book_id": f.book_id, "concept": f.concept, "helped": f.helped} for f in feedback
        ],
    }, ensure_ascii=False)


def _client() -> anthropic.Anthropic:
    options = {"timeout": 90.0, "max_retries": 1}
    if settings.anthropic_api_key:
        options["api_key"] = settings.anthropic_api_key
    return anthropic.Anthropic(**options)


_SIGN_IN_HELP = (
    "The guide needs access to Claude. Install Claude Code and sign in, "
    "or set ANTHROPIC_API_KEY in backend/.env and restart."
)


def _ask_claude(shelf_prompt: str, situation: str) -> _Answer:
    """Use an API key when there is one, otherwise this computer's Claude Code sign-in."""
    has_key = settings.anthropic_api_key or any(
        os.environ.get(name) for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")
    )
    claude_code = None if has_key else shutil.which("claude")
    if claude_code:
        return _ask_claude_code(claude_code, shelf_prompt, situation)
    return _ask_api(shelf_prompt, situation)


def _ask_claude_code(command: str, shelf_prompt: str, situation: str) -> _Answer:
    """
    Ask through `claude -p`, with no tools, no saved session and none of the
    user's own Claude Code settings.
    """
    # The question goes in through stdin: arguments are visible to other programs
    question = f"The reader's shelf:\n{shelf_prompt}\n\nTheir situation:\n{situation}"
    try:
        # An empty folder, so no project's CLAUDE.md is picked up
        with tempfile.TemporaryDirectory() as folder:
            result = subprocess.run(
                [
                    command, "-p",
                    "--model", settings.guide_model,
                    "--effort", "medium",
                    "--tools", "",
                    "--strict-mcp-config",
                    "--disable-slash-commands",
                    "--setting-sources", "",
                    "--no-session-persistence",
                    "--output-format", "json",
                    "--json-schema", json.dumps(_Answer.model_json_schema()),
                    "--system-prompt", SYSTEM_PROMPT,
                ],
                input=question, capture_output=True, encoding="utf-8", timeout=180, cwd=folder,
            )
    except subprocess.TimeoutExpired:
        raise ExternalAPIError("Claude", "Claude took too long to answer. Please try again.") from None

    try:
        reply = json.loads(result.stdout)
    except ValueError:
        reply = {}
    if result.returncode != 0 or reply.get("is_error") or not reply.get("structured_output"):
        # On errors "result" is Claude Code's own message, e.g. to sign in or a usage limit.
        # Otherwise it could be the answer, so it isn't logged or shown.
        reason = reply.get("result") if reply.get("is_error") else None
        logger.error("Claude Code gave no usable answer (exit %s): %s", result.returncode, reason)
        raise ExternalAPIError(
            "Claude",
            f"Claude Code couldn't answer: {reason}" if reason
            else "Claude Code couldn't answer. Run claude in your terminal to check that you're signed in.",
        )
    try:
        return _Answer.model_validate(reply["structured_output"])
    except ValidationError:
        logger.error("Claude's answer did not match the expected format")
        raise ExternalAPIError("Claude", "The answer came back garbled. Please try again.") from None


def _ask_api(shelf_prompt: str, situation: str) -> _Answer:
    try:
        response = _client().beta.messages.parse(
            model=settings.guide_model,
            max_tokens=16000,
            thinking={"type": "adaptive"},
            output_config={"effort": "medium"},
            output_format=_Answer,
            # If a safety check declines the request, retry it on a fallback model
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            system=[
                {"type": "text", "text": SYSTEM_PROMPT},
                {"type": "text", "text": shelf_prompt, "cache_control": {"type": "ephemeral"}},
            ],
            messages=[{"role": "user", "content": situation}],
        )
    except ValidationError:
        # Don't log the error itself: it quotes the answer
        logger.error("Claude's answer did not match the expected format")
        raise ExternalAPIError("Claude", "The answer came back garbled. Please try again.") from None
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError, anthropic.CredentialsError):
        raise ConfigurationError(_SIGN_IN_HELP)
    except anthropic.RateLimitError:
        raise ExternalAPIError("Claude", "Claude is busy right now. Please try again in a minute.")
    except anthropic.APIStatusError as e:
        logger.error("Claude API error %s: %s", e.status_code, e.message)
        raise ExternalAPIError("Claude", f"Claude returned an error ({e.status_code}): {e.message}")
    except anthropic.APIConnectionError:
        raise ExternalAPIError("Claude", "Couldn't reach Claude. Check your internet connection.")
    except TypeError as e:
        # The SDK raises TypeError when it finds no credentials at all
        if "authentication" not in str(e):
            raise
        raise ConfigurationError(_SIGN_IN_HELP)

    if response.stop_reason == "refusal":
        raise ExternalAPIError("Claude", "Claude declined to answer this one. Try describing it differently.")
    if response.stop_reason != "end_turn" or response.parsed_output is None:
        logger.error("No usable answer from Claude: %s", response.stop_reason)
        raise ExternalAPIError("Claude", "The answer came back incomplete. Please try again.")
    return response.parsed_output


def _check(pick: Optional[_Pick], allowed: List[schemas.ShelfBook]) -> Optional[schemas.GuidePickResponse]:
    """Turn a pick into a response, dropping books and chapters that aren't really there."""
    if pick is None:
        return None
    book = next((b for b in allowed if b.id == pick.book_id), None)
    if book is None:
        logger.warning("Dropped a pick for book %s, which isn't available", pick.book_id)
        return None
    return schemas.GuidePickResponse(
        **pick.model_dump(exclude={"chapter_id"}),
        title=book.title,
        author=book.author,
        chapter=next((c for c in book.chapters if c.id == pick.chapter_id), None),
    )


def get_guidance(db: Session, user_id: int, request: schemas.GuideRequest) -> schemas.GuideResponse:
    excluded = set(request.exclude_book_ids)
    full_shelf = shelf_service.get_shelf(db, user_id)
    if not full_shelf:
        raise BadRequest("Add some books to your shelf first.")
    shelf = [b for b in full_shelf if b.id not in excluded]
    if not shelf:
        return schemas.GuideResponse(message="That's every book on your shelf.")

    on_shelf = {b.id for b in shelf}
    feedback = [
        f for f in db.query(models.GuideFeedback).filter_by(user_id=user_id).order_by(models.GuideFeedback.id)
        if f.book_id in on_shelf
    ]
    answer = _ask_claude(_shelf_prompt(shelf, feedback), request.situation)

    use_now = _check(answer.use_now, [b for b in shelf if not _is_unread(b)])
    read_next = _check(answer.read_next, [b for b in shelf if _is_unread(b)])
    message = answer.message
    if not (use_now or read_next or message):
        message = "Nothing on your shelf fits this one well."
    return schemas.GuideResponse(use_now=use_now, read_next=read_next, message=message)


def save_feedback(db: Session, user_id: int, data: schemas.GuideFeedbackCreate) -> None:
    feedback = db.query(models.GuideFeedback).filter_by(
        user_id=user_id, book_id=data.book_id, concept=data.concept
    ).first()
    if feedback is None:
        feedback = models.GuideFeedback(user_id=user_id, book_id=data.book_id, concept=data.concept)
        db.add(feedback)
    feedback.helped = data.helped
    db.commit()
