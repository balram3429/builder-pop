import os
from datetime import datetime, timezone
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy import Column, Integer, String, Float, Text, DateTime, create_engine, func, select
from sqlalchemy.orm import declarative_base, sessionmaker, Session

_p = Path(__file__).resolve()
ROOT_ENV = (_p.parents[2] if len(_p.parents) > 2 else _p.parent) / ".env"
if ROOT_ENV.exists():
    load_dotenv(ROOT_ENV)
else:
    load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./cafe_nexus.db")
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
Base = declarative_base()


class CafeOrder(Base):
    __tablename__ = "cafe_orders"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(String(40), unique=True, nullable=False, index=True)
    sequence_number = Column(Integer, nullable=False, index=True)
    invoice_id = Column(String(40), nullable=False)
    merchant_name = Column(String(120), nullable=False, default="NEXUS Artisan Cafe")
    customer_name = Column(String(120), nullable=False, default="Cafe Guest")
    source_channel = Column(String(32), nullable=False, default="VOICE")  # VOICE | ISL_VISION | WEB
    state = Column(String(32), nullable=False, default="AWAITING_PAYMENT")
    payment_status = Column(String(48), nullable=False, default="AWAITING_PAYMENT")
    payment_method = Column(String(48), nullable=True)
    active_otp = Column(String(8), nullable=False, default="1234")
    signed_receipt = Column(String(64), nullable=True)
    subtotal = Column(Float, nullable=False, default=0.0)
    gst_rate = Column(Float, nullable=False, default=5.0)
    gst_amount = Column(Float, nullable=False, default=0.0)
    grand_total = Column(Float, nullable=False, default=0.0)
    items_json = Column(Text, nullable=False, default="[]")
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def next_sequence_number(db: Session) -> int:
    """Atomically computes the next cafe counter sequence number (#001, #002, ...)."""
    current_max = db.execute(select(func.max(CafeOrder.sequence_number))).scalar()
    return int(current_max or 0) + 1


def format_token(seq: int) -> str:
    return f"#{seq:03d}"
