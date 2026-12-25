from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app import models, schemas
from app.core.auth import get_current_user_id
from app.core.exceptions import NotFoundError
from app.database import get_db
from app.services import guide_service

router = APIRouter()


@router.post("/guide", response_model=schemas.GuideResponse)
def ask_guide(
    request: schemas.GuideRequest,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Suggest an idea from the user's books for a situation. The situation is not stored."""
    return guide_service.get_guidance(db, user_id, request)


@router.post("/guide/feedback", status_code=204)
def give_feedback(
    data: schemas.GuideFeedbackCreate,
    user_id: int = Depends(get_current_user_id),
    db: Session = Depends(get_db)
):
    """Record whether an idea helped"""
    on_shelf = db.query(models.BookPreference).filter_by(user_id=user_id, book_id=data.book_id).first()
    if not on_shelf:
        raise NotFoundError("Book", f"id={data.book_id}")
    guide_service.save_feedback(db, user_id, data)
