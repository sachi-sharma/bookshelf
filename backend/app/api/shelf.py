import os
import tempfile
from typing import List

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.orm import Session

from app import models, schemas
from app.core.auth import get_current_user_id
from app.core.exceptions import NotFoundError, ValidationError
from app.database import get_db
from app.importers.goodreads_importer import import_goodreads_csv
from app.services import shelf_service

router = APIRouter()

MAX_CSV_BYTES = 20 * 1024 * 1024


@router.get("/shelf", response_model=List[schemas.ShelfBook])
def get_shelf(user_id: int = Depends(get_current_user_id), db: Session = Depends(get_db)):
    """Every book on the user's shelf, with its confirmed chapters"""
    return shelf_service.get_shelf(db, user_id)


@router.post("/shelf/import-text", response_model=schemas.ShelfImportResult)
def import_text(
    data: schemas.ShelfImportText,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Add books from a pasted list, one per line"""
    return shelf_service.import_text(db, user_id, data.text)


@router.post("/shelf/import-goodreads", response_model=schemas.ShelfImportResult)
def import_goodreads(
    file: UploadFile = File(...),
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Add books from a Goodreads library export"""
    content = file.file.read(MAX_CSV_BYTES + 1)
    if len(content) > MAX_CSV_BYTES:
        raise ValidationError("That file is too large to be a Goodreads export.")
    header = content.split(b"\n", 1)[0]
    if b"Title" not in header or b"Author" not in header:
        raise ValidationError("That doesn't look like a Goodreads export (CSV).")

    with tempfile.NamedTemporaryFile(suffix=".csv", delete=False) as temp:
        temp.write(content)
    try:
        stats = import_goodreads_csv(temp.name, user_id, db)
    finally:
        os.unlink(temp.name)
    shelf_service.add_known_chapters_to_shelf(db, user_id)
    return schemas.ShelfImportResult(
        added=stats["preferences_created"],
        updated=stats["preferences_updated"],
        skipped=stats["rows_skipped"],
    )


def _get_preference(db: Session, user_id: int, book_id: int) -> models.BookPreference:
    preference = db.query(models.BookPreference).filter_by(user_id=user_id, book_id=book_id).first()
    if not preference:
        raise NotFoundError("Book", f"id={book_id}")
    return preference


@router.patch("/shelf/{book_id}", status_code=204)
def update_shelf_book(
    book_id: int,
    data: schemas.ShelfBookUpdate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Change a book's status, or replace its chapters with a pasted table of contents"""
    preference = _get_preference(db, user_id, book_id)
    if data.status is not None:
        preference.status = data.status
    if data.contents is not None:
        shelf_service.replace_chapters(db, book_id, data.contents)
    db.commit()


@router.delete("/shelf/{book_id}", status_code=204)
def remove_shelf_book(
    book_id: int,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Take a book off the shelf"""
    db.delete(_get_preference(db, user_id, book_id))
    db.commit()
