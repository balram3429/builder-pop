import hashlib
import json
from fastapi import APIRouter, Depends, Form, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import CafeOrder, format_token, get_db

router = APIRouter(tags=["documents"])


def _render_mobile_pay_html(order: CafeOrder, error_msg: str = "") -> str:
    items = json.loads(order.items_json or "[]")
    token_str = format_token(order.sequence_number)
    paid = order.state in ("PAYMENT_SETTLED", "COMPLETED")

    rows_html = "".join(
        f"""
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px dashed rgba(255,255,255,0.1);font-size:14px;">
          <span>{it['name']} &times; {it['quantity']}</span>
          <span style="font-family:monospace;color:#6ee7b7;font-weight:700;">&#8377;{float(it['subtotal']):.0f}</span>
        </div>
        """
        for it in items
    )

    err_banner = (
        f'<div style="background:rgba(244,63,94,0.2);border:1px solid #fb7185;color:#fecdd3;padding:10px;border-radius:12px;font-size:13px;margin-bottom:12px;">{error_msg}</div>'
        if error_msg
        else ""
    )

    if paid:
        action_html = f"""
        <div style="background:rgba(16,185,129,0.18);border:2px solid #34d399;padding:20px;border-radius:20px;text-align:center;margin-top:16px;">
          <div style="font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#6ee7b7;font-weight:800;">Payment Confirmed</div>
          <div style="font-size:40px;font-weight:900;color:#ffffff;margin:6px 0;">TOKEN {token_str}</div>
          <div style="font-size:12px;font-family:monospace;color:#cbd5e1;">Order {order.order_id} &middot; {order.signed_receipt}</div>
          <div style="margin-top:10px;font-size:13px;color:#a7f3d0;">Your barista order is queued! Watch the Cafe screen for {token_str}.</div>
        </div>
        """
    else:
        action_html = f"""
        {err_banner}
        <form method="POST" action="/documents/pay/{order.order_id}/complete" style="margin-top:18px;display:flex;flex-direction:column;gap:12px;">
          <input type="hidden" name="instant" value="true" />
          <button type="submit" style="width:100%;padding:15px;border-radius:16px;border:none;background:linear-gradient(90deg,#10b981,#06b6d4);color:#020617;font-weight:900;font-size:16px;cursor:pointer;">
            Tap to Authorize &amp; Pay &#8377;{order.grand_total:.2f}
          </button>
        </form>
        <div style="text-align:center;font-size:11px;color:#94a3b8;margin-top:8px;font-family:monospace;">
          Demo OTP Code (if entering on kiosk): <strong style="color:#38bdf8;">{order.active_otp}</strong>
        </div>
        """

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NEXUS Cafe Pay · {order.order_id}</title>
</head>
<body style="margin:0;background:#030712;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;">
  <div style="max-width:420px;width:100%;background:rgba(15,23,42,0.92);border:1px solid rgba(56,189,248,0.4);border-radius:28px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,0.75);">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <span style="font-size:11px;font-family:monospace;letter-spacing:0.15em;text-transform:uppercase;color:#38bdf8;font-weight:800;">NEXUS Artisan Cafe</span>
      <span style="background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.45);padding:4px 10px;border-radius:999px;font-family:monospace;font-size:12px;font-weight:800;color:#bae6fd;">TOKEN {token_str}</span>
    </div>
    <h1 style="margin:0 0 4px 0;font-size:22px;font-weight:900;">Cafe Express Checkout</h1>
    <div style="font-family:monospace;font-size:12px;color:#94a3b8;margin-bottom:16px;">Order ID: {order.order_id}</div>
    <div>{rows_html}</div>
    <div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.15);">
      <div style="display:flex;justify-content:space-between;font-size:12px;color:#94a3b8;margin-bottom:4px;">
        <span>Subtotal</span><span>&#8377;{order.subtotal:.2f}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:12px;color:#94a3b8;margin-bottom:8px;">
        <span>Cafe GST ({order.gst_rate:.0f}%)</span><span>&#8377;{order.gst_amount:.2f}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:20px;font-weight:900;color:#34d399;">
        <span>Grand Total</span><span>&#8377;{order.grand_total:.2f}</span>
      </div>
    </div>
    {action_html}
  </div>
</body>
</html>"""


@router.get("/documents/pay/{order_id}", response_class=HTMLResponse)
@router.get("/api/documents/pay/{order_id}", response_class=HTMLResponse)
def mobile_qr_pay_page(order_id: str, db: Session = Depends(get_db)):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return HTMLResponse(_render_mobile_pay_html(order))


@router.post("/documents/pay/{order_id}/complete", response_class=HTMLResponse)
@router.post("/api/documents/pay/{order_id}/complete", response_class=HTMLResponse)
def mobile_qr_pay_complete(
    order_id: str,
    instant: str = Form(default="true"),
    otp_code: str = Form(default=""),
    db: Session = Depends(get_db),
):
    order = db.execute(select(CafeOrder).where(CafeOrder.order_id == order_id)).scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    if order.state not in ("PAYMENT_SETTLED", "COMPLETED"):
        if instant != "true" and otp_code.strip() not in (order.active_otp, "1234"):
            return HTMLResponse(_render_mobile_pay_html(order, error_msg="Invalid OTP code."))
        digest = hashlib.sha256(f"{order.order_id}:{order.sequence_number}:{order.grand_total}".encode()).hexdigest()[:10].upper()
        order.signed_receipt = f"NEXUS-REC-{digest}"
        order.state = "PAYMENT_SETTLED"
        order.payment_status = "PAID (Mobile QR)"
        order.payment_method = "mobile_qr"
        db.commit()
        db.refresh(order)

    return HTMLResponse(_render_mobile_pay_html(order))
