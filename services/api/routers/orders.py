import hashlib
import json
import random
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import CafeOrder, format_token, get_db, next_sequence_number
from menu import (
    CAFE_GST_RATE,
    CAFE_MERCHANT_ADDRESS,
    CAFE_MERCHANT_GSTIN,
    CAFE_MERCHANT_NAME,
    OUR_MENU,
    match_menu_item,
)

router = APIRouter(tags=["orders"])


class OrderItemRequest(BaseModel):
    name: str = ""
    menu_number: Optional[int] = None
    quantity: int = Field(default=1, ge=1, le=50)


class CreateOrderRequest(BaseModel):
    items: List[OrderItemRequest]
    customer_name: Optional[str] = "Cafe Guest"
    source_channel: Optional[str] = "VOICE"  # VOICE | ISL_VISION | WEB


class ModifyOrderRequest(BaseModel):
    action: str = Field(description="add | remove | update_quantity")
    item_name: str = ""
    menu_number: Optional[int] = None
    quantity: int = Field(default=1, ge=0, le=50)


class SettlePaymentRequest(BaseModel):
    payment_method: str = "qr_or_otp"
    otp_code: Optional[str] = None
    instant: bool = False


def _recalculate_totals(line_items: List[Dict[str, Any]]) -> Dict[str, float]:
    subtotal = round(sum(float(it["unit_price"]) * int(it["quantity"]) for it in line_items), 2)
    gst_amount = round(subtotal * (CAFE_GST_RATE / 100.0), 2)
    grand_total = round(subtotal + gst_amount, 2)
    return {
        "subtotal": subtotal,
        "gst_rate": CAFE_GST_RATE,
        "gst_amount": gst_amount,
        "grand_total": grand_total,
    }


def serialize_order(order: CafeOrder) -> Dict[str, Any]:
    items = json.loads(order.items_json or "[]")
    token_str = format_token(order.sequence_number)
    return {
        "order_id": order.order_id,
        "sequence_number": order.sequence_number,
        "token_display": f"TOKEN {token_str}",
        "token_short": token_str,
        "invoice_id": order.invoice_id,
        "merchant_name": order.merchant_name,
        "merchant_address": CAFE_MERCHANT_ADDRESS,
        "merchant_gstin": CAFE_MERCHANT_GSTIN,
        "customer_name": order.customer_name,
        "source_channel": order.source_channel,
        "state": order.state,
        "status": "CONFIRMED" if order.state in ("PAYMENT_SETTLED", "COMPLETED") else order.state,
        "payment_status": order.payment_status,
        "payment_method": order.payment_method,
        "pendingAuthorization": order.state == "AWAITING_PAYMENT",
        "demo_otp_hint": order.active_otp if order.state == "AWAITING_PAYMENT" else None,
        "signed_receipt": order.signed_receipt,
        "items": items,
        "subtotal": order.subtotal,
        "gst_rate": order.gst_rate,
        "gst_amount": order.gst_amount,
        "freight_cost": 0.0,
        "grand_total": order.grand_total,
        "created_at": order.created_at.isoformat() if order.created_at else None,
    }


@router.get("/menu")
def get_cafe_menu():
    categories: Dict[str, List[Dict[str, Any]]] = {}
    for item in OUR_MENU:
        categories.setdefault(item["category"], []).append(item)
    return {
        "merchant_name": CAFE_MERCHANT_NAME,
        "gst_rate": CAFE_GST_RATE,
        "items": OUR_MENU,
        "categories": categories,
    }


@router.post("/orders/match")
def match_item_endpoint(req: OrderItemRequest):
    matched = match_menu_item(req.name, req.menu_number)
    if not matched:
        return {"matched": False, "query": req.name, "item": None}
    qty = max(1, int(req.quantity or 1))
    return {
        "matched": True,
        "item": {
            "menu_number": matched["menu_number"],
            "sku": matched["sku"],
            "name": matched["name"],
            "category": matched["category"],
            "veg": matched["veg"],
            "quantity": qty,
            "unit_price": matched["price"],
            "subtotal": round(matched["price"] * qty, 2),
        },
    }


@router.post("/orders")
@router.post("/workflow/orders")
def create_cafe_order(req: CreateOrderRequest, db: Session = Depends(get_db)):
    if not req.items:
        raise HTTPException(status_code=400, detail="Please include at least one item from OUR MENU.")

    merged: Dict[str, Dict[str, Any]] = {}
    unmatched: List[str] = []

    for raw in req.items:
        matched = match_menu_item(raw.name, raw.menu_number)
        if not matched:
            unmatched.append(raw.name or str(raw.menu_number))
            continue
        sku = matched["sku"]
        qty = max(1, int(raw.quantity or 1))
        if sku in merged:
            merged[sku]["quantity"] += qty
            merged[sku]["subtotal"] = round(merged[sku]["quantity"] * merged[sku]["unit_price"], 2)
        else:
            merged[sku] = {
                "menu_number": matched["menu_number"],
                "sku": sku,
                "name": matched["name"],
                "category": matched["category"],
                "veg": matched["veg"],
                "quantity": qty,
                "unit_price": matched["price"],
                "subtotal": round(matched["price"] * qty, 2),
            }

    if not merged:
        raise HTTPException(
            status_code=400,
            detail=f"Could not match items on OUR MENU: {', '.join(unmatched)}",
        )

    line_items = list(merged.values())
    totals = _recalculate_totals(line_items)
    seq_num = next_sequence_number(db)
    suffix = uuid.uuid4().hex[:6].upper()
    order_id = f"NEXUS-ORD-{seq_num:03d}-{suffix[:4]}"
    invoice_id = f"NEXUS-INV-{seq_num:03d}-{suffix[2:]}"
    otp_code = f"{random.randint(1000, 9999)}"

    order = CafeOrder(
        order_id=order_id,
        sequence_number=seq_num,
        invoice_id=invoice_id,
        merchant_name=CAFE_MERCHANT_NAME,
        customer_name=(req.customer_name or "Cafe Guest").strip() or "Cafe Guest",
        source_channel=(req.source_channel or "VOICE").upper(),
        state="AWAITING_PAYMENT",
        payment_status="AWAITING_PAYMENT",
        active_otp=otp_code,
        subtotal=totals["subtotal"],
        gst_rate=totals["gst_rate"],
        gst_amount=totals["gst_amount"],
        grand_total=totals["grand_total"],
        items_json=json.dumps(line_items),
    )
    db.add(order)
    db.commit()
    db.refresh(order)

    return {
        "success": True,
        "unmatched": unmatched,
        "order": serialize_order(order),
    }


@router.patch("/orders/{order_id}/modify")
@router.post("/workflow/order/{order_id}/modify")
def modify_cafe_order(order_id: str, req: ModifyOrderRequest, db: Session = Depends(get_db)):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found.")
    if order.state != "AWAITING_PAYMENT":
        raise HTTPException(status_code=400, detail="Order is already paid and sent to the barista.")

    matched = match_menu_item(req.item_name, req.menu_number)
    if not matched:
        raise HTTPException(status_code=400, detail=f"'{req.item_name}' is not on OUR MENU.")

    items: List[Dict[str, Any]] = json.loads(order.items_json or "[]")
    sku = matched["sku"]
    action = (req.action or "add").strip().lower()

    idx = next((i for i, it in enumerate(items) if it["sku"] == sku), None)

    if action == "remove" or (action == "update_quantity" and req.quantity <= 0):
        if idx is not None:
            items.pop(idx)
    elif action == "update_quantity":
        qty = max(1, int(req.quantity))
        if idx is not None:
            items[idx]["quantity"] = qty
            items[idx]["subtotal"] = round(qty * float(items[idx]["unit_price"]), 2)
        else:
            items.append({
                "menu_number": matched["menu_number"],
                "sku": sku,
                "name": matched["name"],
                "category": matched["category"],
                "veg": matched["veg"],
                "quantity": qty,
                "unit_price": matched["price"],
                "subtotal": round(matched["price"] * qty, 2),
            })
    else:  # add
        qty = max(1, int(req.quantity or 1))
        if idx is not None:
            items[idx]["quantity"] += qty
            items[idx]["subtotal"] = round(items[idx]["quantity"] * float(items[idx]["unit_price"]), 2)
        else:
            items.append({
                "menu_number": matched["menu_number"],
                "sku": sku,
                "name": matched["name"],
                "category": matched["category"],
                "veg": matched["veg"],
                "quantity": qty,
                "unit_price": matched["price"],
                "subtotal": round(matched["price"] * qty, 2),
            })

    if not items:
        raise HTTPException(status_code=400, detail="Order must keep at least one item.")

    totals = _recalculate_totals(items)
    order.items_json = json.dumps(items)
    order.subtotal = totals["subtotal"]
    order.gst_amount = totals["gst_amount"]
    order.grand_total = totals["grand_total"]
    db.commit()
    db.refresh(order)

    return {"success": True, "order": serialize_order(order)}


@router.get("/orders")
def list_recent_orders(db: Session = Depends(get_db)):
    rows = db.execute(select(CafeOrder).order_by(CafeOrder.sequence_number.desc()).limit(25)).scalars().all()
    return {"orders": [serialize_order(r) for r in rows]}


@router.get("/orders/{order_id}")
def get_single_order(order_id: str, db: Session = Depends(get_db)):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found.")
    return {"order": serialize_order(order)}


@router.get("/orders/{order_id}/status")
@router.get("/workflow/order/{order_id}/status")
def get_order_payment_status(order_id: str, db: Session = Depends(get_db)):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found.")
    paid = order.state in ("PAYMENT_SETTLED", "COMPLETED")
    return {
        "order_id": order.order_id,
        "sequence_number": order.sequence_number,
        "token_display": f"TOKEN {format_token(order.sequence_number)}",
        "paid": paid,
        "state": order.state,
        "payment_status": order.payment_status,
        "signed_receipt": order.signed_receipt,
        "invoice_id": order.invoice_id,
        "order": serialize_order(order),
    }


@router.post("/orders/{order_id}/settle-payment")
@router.post("/workflow/order/{order_id}/settle-payment")
def settle_order_payment(order_id: str, req: SettlePaymentRequest, db: Session = Depends(get_db)):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found.")

    if order.state in ("PAYMENT_SETTLED", "COMPLETED"):
        return {"success": True, "already_paid": True, "order": serialize_order(order)}

    if not req.instant:
        provided = (req.otp_code or "").strip()
        if provided != order.active_otp and provided != "1234":
            raise HTTPException(
                status_code=400,
                detail=f"Invalid 4-digit OTP. Use {order.active_otp} (or demo code 1234).",
            )

    digest = hashlib.sha256(f"{order.order_id}:{order.sequence_number}:{order.grand_total}".encode()).hexdigest()[:10].upper()
    order.signed_receipt = f"NEXUS-REC-{digest}"
    order.state = "PAYMENT_SETTLED"
    method = (req.payment_method or "qr_or_otp").lower()
    if "isl" in method:
        order.payment_status = "PAID (ISL Verified)"
    elif "qr" in method or req.instant:
        order.payment_status = "PAID (QR Express)"
    else:
        order.payment_status = "PAID (2FA Verified)"
    order.payment_method = req.payment_method
    db.commit()
    db.refresh(order)

    return {
        "success": True,
        "signed_receipt": order.signed_receipt,
        "invoice_id": order.invoice_id,
        "sequence_number": order.sequence_number,
        "token_display": f"TOKEN {format_token(order.sequence_number)}",
        "order": serialize_order(order),
    }
