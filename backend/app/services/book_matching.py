"""Recognise the same book written differently (pasted list, Goodreads, built-in chapters)."""
import re
from typing import Optional, Tuple

from sqlalchemy.orm import Session

from app import models


def _normalise(text: str) -> str:
    return re.sub(r"[^\w]+", " ", text.casefold().replace("'", "").replace("’", "")).strip()


def _title_forms(title: str) -> Tuple[str, str]:
    """(full title, title without subtitle), both without series notes in brackets."""
    title = re.sub(r"\([^)]*\)", " ", title)
    return _normalise(title), _normalise(title.split(":", 1)[0])


def same_title(a: str, b: str) -> bool:
    full_a, short_a = _title_forms(a)
    full_b, short_b = _title_forms(b)
    if full_a == full_b:
        return True
    # Ignore a subtitle only when one side has none: "Star Wars: X" is not "Star Wars: Y"
    return short_a == short_b and (full_a == short_a or full_b == short_b)


def same_author(a: Optional[str], b: Optional[str]) -> bool:
    """Compare surnames; an author missing on either side doesn't rule a match out."""
    if not a or not b:
        return True
    return _normalise(a).split()[-1:] == _normalise(b).split()[-1:]


def find_book(db: Session, title: str, author: Optional[str]) -> Optional[models.Book]:
    for book in db.query(models.Book).order_by(models.Book.id):
        if same_title(book.title, title) and same_author(book.author, author):
            return book
    return None
