import os
import sys
from pathlib import Path

os.environ["DATABASE_URL"] = "sqlite:///./test_cafe_nexus.db"

API_DIR = Path(__file__).resolve().parents[1] / "services" / "api"
sys.path.insert(0, str(API_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from database import Base, engine  # noqa: E402
from main import app  # noqa: E402


def setup_module():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)


def teardown_module():
    test_db = Path("./test_cafe_nexus.db")
    if test_db.exists():
        test_db.unlink()


def test_menu_has_exact_12_our_menu_items():
    client = TestClient(app)
    resp = client.get("/menu")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["items"]) == 12
    names = [it["name"] for it in body["items"]]
    assert "Cappuccino" in names
    assert "Signature Filter Coffee" in names
    assert "Tandoori chicken sandwich (Non-Veg)" in names
    assert "Chicken And Cheese toasties" in names


def test_voice_and_isl_orders_increment_sequence_numbers_and_settle():
    client = TestClient(app)

    # Order 1: Conversational Voice Order -> TOKEN #001
    r1 = client.post(
        "/orders",
        json={
            "items": [
                {"name": "filter coffee", "quantity": 2},
                {"name": "chilli garlic toast", "quantity": 1},
            ],
            "customer_name": "Voice Customer",
            "source_channel": "VOICE",
        },
    )
    assert r1.status_code == 200
    o1 = r1.json()["order"]
    assert o1["sequence_number"] == 1
    assert o1["token_display"] == "TOKEN #001"
    assert o1["order_id"].startswith("NEXUS-ORD-001-")
    assert o1["subtotal"] == 2 * 140.0 + 190.0  # 470.0
    assert o1["gst_amount"] == 23.5
    assert o1["grand_total"] == 493.5

    # Modify open unpaid Order 1 in-place (add 1 Classic pancake)
    m1 = client.patch(
        f"/orders/{o1['order_id']}/modify",
        json={"action": "add", "item_name": "Classic pancake", "quantity": 1},
    )
    assert m1.status_code == 200
    assert m1.json()["order"]["subtotal"] == 690.0

    # Settle Order 1 payment -> Verify Receipt Hash + Paid state
    s1 = client.post(
        f"/orders/{o1['order_id']}/settle-payment",
        json={"payment_method": "express_qr", "instant": True},
    )
    assert s1.status_code == 200
    settled1 = s1.json()["order"]
    assert settled1["state"] == "PAYMENT_SETTLED"
    assert settled1["signed_receipt"].startswith("NEXUS-REC-")

    # Order 2: Disabled / ISL Menu Card Order -> TOKEN #002
    r2 = client.post(
        "/orders",
        json={
            "items": [{"menu_number": 5, "name": "Classic cold coffee", "quantity": 3}],
            "customer_name": "ISL Guest",
            "source_channel": "ISL_VISION",
        },
    )
    assert r2.status_code == 200
    o2 = r2.json()["order"]
    assert o2["sequence_number"] == 2
    assert o2["token_display"] == "TOKEN #002"

    # Mobile QR Pay Page renders & settles Order 2
    qr_get = client.get(f"/documents/pay/{o2['order_id']}")
    assert qr_get.status_code == 200
    assert "TOKEN #002" in qr_get.text

    qr_post = client.post(f"/documents/pay/{o2['order_id']}/complete", data={"instant": "true"})
    assert qr_post.status_code == 200
    assert "Payment Confirmed" in qr_post.text


def test_self_hosted_livekit_session_minting():
    client = TestClient(app)
    resp = client.post("/api/v1/voice/sessions", json={"voiceName": "Puck", "isl_mode": False})
    assert resp.status_code == 200
    data = resp.json()
    assert data["roomName"].startswith("nexus-cafe-")
    assert data["livekitUrl"] == "ws://127.0.0.1:7880"
    assert len(data["livekitToken"]) > 40
