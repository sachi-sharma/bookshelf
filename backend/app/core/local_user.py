"""The single user of local (debug) mode."""
from sqlalchemy.orm import Session

from app import models

LOCAL_USER_ID = 1


def ensure_local_user(db: Session) -> None:
    """Create user 1 if missing. The password hash is unusable, so it can't log in."""
    if db.get(models.User, LOCAL_USER_ID) is None:
        db.add(models.User(
            id=LOCAL_USER_ID,
            email="reader@example.com",
            username="reader",
            hashed_password="!",
        ))
        db.commit()
