"""The user's shelf: which books they have, and the real chapters of those books."""
import json
import re
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional

from sqlalchemy.orm import Session

from app import models, schemas
from app.services.book_matching import find_book, same_author, same_title

_KNOWN_CHAPTERS = json.loads(
    (Path(__file__).resolve().parents[1] / "data" / "known_chapters.json").read_text("utf-8")
)

_NUMBERING = re.compile(r"^\s*(?:\d+[.)]\s+|[-*•]\s+)")
_HEADING = re.compile(r"^(?:\d{4}|no date|undated)\s*:?$", re.IGNORECASE)
_RATING = re.compile(r"★\s*([1-5])\b|\b([1-5])\s*★|(★{1,5})")
_UNREAD = re.compile(r"[\s,(\[–—-]+(?:unread|to[- ]read|tbr)[)\]]?\s*$", re.IGNORECASE)
_CHAPTER = re.compile(r"^\s*(?:chapter\s+)?(\d{1,3})\s*[.):\s–—-]\s*(\S.*)$", re.IGNORECASE)


class ParsedBook(NamedTuple):
    title: str
    author: Optional[str]
    rating: Optional[int]
    unread: bool


def parse_book_line(line: str) -> Optional[ParsedBook]:
    """Read one line such as "9. The Psychology of Money, Morgan Housel ★5"."""
    text = line.strip()
    if not text or _HEADING.match(text):
        return None
    text = _NUMBERING.sub("", text)

    rating = None
    match = _RATING.search(text)
    if match:
        rating = int(match[1] or match[2] or len(match[3]))
        text = (text[:match.start()] + text[match.end():]).strip()

    unread = bool(_UNREAD.search(text))
    text = _UNREAD.sub("", text).strip(" ,")

    title, comma, author = text.rpartition(",")
    if not comma:
        title, by, author = text.rpartition(" by ")
        if not by:
            title, author = text, ""
    title = title.strip()
    return ParsedBook(title, author.strip() or None, rating, unread) if title else None


def add_known_chapters(db: Session, book: models.Book) -> None:
    """Attach built-in chapter titles to a book that has none."""
    if db.query(models.BookChapter).filter_by(book_id=book.id).first():
        return
    for known in _KNOWN_CHAPTERS:
        if same_title(known["title"], book.title) and same_author(known["author"], book.author):
            for number, title in known["chapters"].items():
                db.add(models.BookChapter(
                    book_id=book.id, position=int(number), number=number,
                    title=title, source="built_in",
                ))
            return


def import_text(db: Session, user_id: int, text: str) -> schemas.ShelfImportResult:
    added = updated = skipped = 0
    for line in text.splitlines():
        if not line.strip() or _HEADING.match(line.strip()):
            continue
        parsed = parse_book_line(line)
        if parsed is None:
            skipped += 1
            continue

        book = find_book(db, parsed.title, parsed.author)
        if book is None:
            book = models.Book(title=parsed.title, author=parsed.author)
            db.add(book)
            db.flush()
        elif parsed.author and not book.author:
            book.author = parsed.author

        preference = _preference(db, user_id, book.id)
        if preference is None:
            preference = models.BookPreference(user_id=user_id, book_id=book.id)
            preference.status = "want_to_read" if parsed.unread else "read"
            db.add(preference)
            added += 1
        else:
            if parsed.unread:
                preference.status = "want_to_read"
            updated += 1
        if parsed.rating:
            preference.rating = parsed.rating
        add_known_chapters(db, book)
        db.flush()
    db.commit()
    return schemas.ShelfImportResult(added=added, updated=updated, skipped=skipped)


def add_known_chapters_to_shelf(db: Session, user_id: int) -> None:
    for book, _ in _shelf_rows(db, user_id):
        add_known_chapters(db, book)
    db.commit()


def replace_chapters(db: Session, book_id: int, contents: str) -> None:
    """Store a pasted table of contents, one chapter per line."""
    db.query(models.BookChapter).filter_by(book_id=book_id).delete()
    lines = [line.strip() for line in contents.splitlines() if line.strip()]
    for position, line in enumerate(lines, start=1):
        # Drop dotted leaders and the page number that follow them
        line = re.sub(r"\s*(?:\.\s?){3,}\s*\d*$", "", line).strip()
        match = _CHAPTER.match(line)
        number, title = (match[1], match[2]) if match else (None, line)
        if title:
            db.add(models.BookChapter(
                book_id=book_id, position=position, number=number, title=title, source="user",
            ))


def get_shelf(db: Session, user_id: int) -> List[schemas.ShelfBook]:
    rows = _shelf_rows(db, user_id)
    chapters: Dict[int, List[models.BookChapter]] = {}
    for chapter in (
        db.query(models.BookChapter)
        .filter(models.BookChapter.book_id.in_([book.id for book, _ in rows]))
        .order_by(models.BookChapter.position)
    ):
        chapters.setdefault(chapter.book_id, []).append(chapter)
    return [
        schemas.ShelfBook(
            id=book.id, title=book.title, author=book.author,
            rating=preference.rating, status=preference.status,
            chapters=[schemas.ChapterResponse.model_validate(c) for c in chapters.get(book.id, [])],
        )
        for book, preference in rows
    ]


def _shelf_rows(db: Session, user_id: int):
    return (
        db.query(models.Book, models.BookPreference)
        .join(models.BookPreference, models.BookPreference.book_id == models.Book.id)
        .filter(models.BookPreference.user_id == user_id)
        .order_by(models.Book.id)
        .all()
    )


def _preference(db: Session, user_id: int, book_id: int) -> Optional[models.BookPreference]:
    return db.query(models.BookPreference).filter_by(user_id=user_id, book_id=book_id).first()
