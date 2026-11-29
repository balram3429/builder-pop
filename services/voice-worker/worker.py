"""
NEXUS Artisan Cafe — Autonomous Barista Voice Agent ('nexus-cafe-barista')
--------------------------------------------------------------------------
Connects to the self-hosted LiveKit SDK server (locally or on GCP GCE) and runs
bidirectional speech-to-speech ordering using Gemini Live ('gemini-3.8-live').
"""

import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List

import httpx
from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import Agent, AgentSession, JobContext, WorkerOptions, cli, function_tool
from livekit.plugins import google

_p = Path(__file__).resolve()
ROOT_ENV = (_p.parents[2] if len(_p.parents) > 2 else _p.parent) / ".env"
if ROOT_ENV.exists():
    load_dotenv(ROOT_ENV)
else:
    load_dotenv()

logging.basicConfig(level=logging.INFO, format="%(asctime)s [CAFE-BARISTA] %(levelname)s: %(message)s")
logger = logging.getLogger("nexus-cafe-barista")

API_BASE_URL = os.getenv("NEXUS_API_BASE_URL", "http://127.0.0.1:8000").rstrip("/")
VOICE_AGENT_NAME = os.getenv("VOICE_AGENT_NAME", "nexus-cafe-barista")
GEMINI_LIVE_MODEL = os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live")

CAFE_MENU_INSTRUCTIONS = """
OUR MENU (12 ITEMS ONLY — STRICTLY MATCH THESE):
[HOT BREW]
  1. Cappuccino — ₹180
  2. Signature Filter Coffee — ₹140
  3. Americano/Espresso — ₹160 (matches Americano or Espresso)
  4. Masala Chai latte — ₹150
[COLD BREW]
  5. Classic cold coffee — ₹200
  6. Classic cold brew — ₹210
  7. Strawberry Iced Tea — ₹190
[SANDWICH]
  8. Mushroom and Cheese Croissant — ₹260
  9. Tandoori chicken sandwich (Non-Veg) — ₹280
[PANCAKE]
  10. Classic pancake — ₹220
[SHAREABLE BITES]
  11. Chilli cheese garlic toast (Veg) — ₹190
  12. Chicken And Cheese toasties — ₹240
"""


class NexusCafeBaristaAgent(Agent):
    def __init__(self, instructions: str, ctx: JobContext):
        super().__init__(instructions=instructions)
        self.ctx = ctx
        self.active_order_id: str = ""
        self.isl_mode: bool = False
        self._isl_speak_lock = asyncio.Lock()
        self._isl_latest_speak: str = ""

    async def _publish(self, payload: Dict[str, Any]) -> None:
        try:
            if self.ctx and self.ctx.room and self.ctx.room.local_participant:
                await self.ctx.room.local_participant.publish_data(
                    json.dumps(payload).encode("utf-8"),
                    reliable=True,
                )
        except Exception as exc:
            logger.warning("Data publish failed: %s", exc)

    @function_tool
    async def place_cafe_order(self, items_json: str, customer_name: str = "Cafe Guest") -> str:
        """
        Creates a new Cafe Order from OUR MENU, assigns an Order ID and Counter Sequence Token (#001, #002...),
        and displays the NEXUS Commercial Order Card on screen for payment.

        Args:
            items_json: JSON array of items, e.g. '[{"name": "Signature Filter Coffee", "quantity": 2}, {"name": "Classic pancake", "quantity": 1}]'
            customer_name: Optional guest name if mentioned.
        """
        try:
            parsed: List[Dict[str, Any]] = json.loads(items_json)
            if not isinstance(parsed, list) or not parsed:
                return "Please provide a non-empty JSON list of menu items."
        except Exception:
            return "Invalid items_json format. Pass a JSON list like [{\"name\": \"Cappuccino\", \"quantity\": 1}]."

        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{API_BASE_URL}/orders",
                json={
                    "items": parsed,
                    "customer_name": customer_name or "Cafe Guest",
                    "source_channel": "ISL_VISION" if self.isl_mode else "VOICE",
                },
            )
            if resp.status_code != 200:
                detail = resp.json().get("detail", resp.text)
                return f"Could not place order: {detail}"
            data = resp.json()
            order = data["order"]
            self.active_order_id = order["order_id"]

        await self._publish({"action": "PRESENT_ORDER_CARD", "order": order})
        return (
            f"Order created on screen! Order ID: {order['order_id']}, "
            f"Sequence Token: {order['token_display']}, Grand Total (incl. 5% GST): ₹{order['grand_total']:.2f}. "
            "Ask the guest to scan the QR code, tap Pay on screen, or speak their 4-digit OTP."
        )

    @function_tool
    async def modify_active_cafe_order(self, action: str, item_name: str, quantity: int = 1) -> str:
        """
        Updates the currently open unpaid Cafe Order in-place when the guest adds, removes, or changes item quantities.

        Args:
            action: One of 'add', 'remove', or 'update_quantity'.
            item_name: Item name from OUR MENU.
            quantity: New or added quantity.
        """
        if not self.active_order_id:
            return "No active unpaid order open yet. Use place_cafe_order first."

        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.patch(
                f"{API_BASE_URL}/orders/{self.active_order_id}/modify",
                json={"action": action, "item_name": item_name, "quantity": quantity},
            )
            if resp.status_code != 200:
                detail = resp.json().get("detail", resp.text)
                return f"Could not modify order: {detail}"
            order = resp.json()["order"]

        await self._publish({"action": "PRESENT_ORDER_CARD", "order": order})
        return (
            f"Updated order {order['order_id']} ({order['token_display']}). "
            f"Revised Grand Total: ₹{order['grand_total']:.2f}."
        )

    @function_tool
    async def confirm_and_pay_order(self, otp_code: str = "", instant_pay: bool = False) -> str:
        """
        Settles payment for the active Cafe Order using either the spoken 4-digit OTP code or instant confirmation,
        and locks in the guest's Barista Sequence Token number.

        Args:
            otp_code: 4-digit OTP spoken by the guest (if paying by OTP).
            instant_pay: Set True if the guest explicitly asks to confirm/pay directly now.
        """
        if not self.active_order_id:
            return "No active order awaiting payment."

        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{API_BASE_URL}/orders/{self.active_order_id}/settle-payment",
                json={
                    "payment_method": "voice_2fa" if otp_code else "voice_express",
                    "otp_code": otp_code or None,
                    "instant": bool(instant_pay or not otp_code),
                },
            )
            if resp.status_code != 200:
                detail = resp.json().get("detail", resp.text)
                return f"Payment verification failed: {detail}"
            res = resp.json()
            order = res["order"]

        await self._publish({"action": "ORDER_PAYMENT_CONFIRMED", "order": order})
        return (
            f"Payment confirmed! Announce warmly: Your coffee order is confirmed with "
            f"{order['token_display']} (Order ID {order['order_id']}). Please collect at the counter when your sequence number is called!"
        )


async def entrypoint(ctx: JobContext):
    await ctx.connect()
    try:
        meta = json.loads(ctx.job.metadata or "{}")
    except Exception:
        meta = {}

    voice_name = str(meta.get("voiceName") or "Puck")
    customer_name = str(meta.get("customer_name") or "Guest")
    isl_mode = bool(meta.get("isl_mode", False))
    custom_key = str(meta.get("custom_gemini_api_key") or "").strip()
    gemini_key = custom_key or os.getenv("GEMINI_API_KEY", "").strip()
    use_vertex = os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "false").lower() == "true"

    instructions = (
        f"You are the warm, crisp AI Barista at NEXUS Artisan Cafe speaking with {customer_name}.\n"
        f"{CAFE_MENU_INSTRUCTIONS}\n\n"
        "RULES:\n"
        "1. Keep every spoken reply short, friendly, and natural (1 to 2 short sentences max).\n"
        "2. Only accept items from OUR MENU above. If a guest asks for something off-menu, politely suggest the closest item on OUR MENU.\n"
        "3. As soon as the guest states what they want to drink or eat, immediately call `place_cafe_order` so the NEXUS Order Card appears on screen with their Sequence Token.\n"
        "4. If the guest modifies an open unpaid order (adds an item, removes an item, or changes cup count), call `modify_active_cafe_order` in-place.\n"
        "5. When the guest pays, gives their 4-digit OTP, or says 'confirm payment', call `confirm_and_pay_order` and clearly announce their Sequence Token (e.g., Token #001) and Order ID!"
    )

    agent = NexusCafeBaristaAgent(instructions=instructions, ctx=ctx)
    agent.isl_mode = isl_mode

    realtime_kwargs: Dict[str, Any] = {
        "model": GEMINI_LIVE_MODEL,
        "voice": voice_name,
        "instructions": instructions,
        "api_version": "v1beta",
    }
    if use_vertex and not custom_key:
        realtime_kwargs["vertexai"] = True
        realtime_kwargs["project"] = os.getenv("GOOGLE_CLOUD_PROJECT", "")
        realtime_kwargs["location"] = os.getenv("GOOGLE_CLOUD_REGION", "asia-south1")
    elif gemini_key:
        realtime_kwargs["api_key"] = gemini_key
    else:
        logger.warning("No GEMINI_API_KEY or Vertex AI config found yet — notifying UI.")
        await agent._publish({
            "action": "VOICE_KEY_MISSING",
            "message": "Add GEMINI_API_KEY (or GCP Vertex credentials) in Settings to activate Gemini Live audio.",
        })
        return

    session = AgentSession(llm=google.realtime.RealtimeModel(**realtime_kwargs))
    await session.start(room=ctx.room, agent=agent)

    if isl_mode:
        h = session.generate_reply(
            instructions="Say warmly in 6 words: 'Show your menu card on camera.'"
        )
        await h.wait_for_playout()
    else:
        h = session.generate_reply(
            instructions="Greet the guest warmly to NEXUS Artisan Cafe in one short sentence and ask what coffee or bite from Our Menu they'd like today."
        )
        await h.wait_for_playout()

    @ctx.room.on("data_received")
    def on_data(packet: rtc.DataPacket):
        try:
            payload = json.loads(packet.data.decode("utf-8"))
        except Exception:
            return

        action = payload.get("action")
        if action == "SET_ISL_MODE":
            agent.isl_mode = bool(payload.get("enabled", True))
        elif action == "ISL_SPEAK":
            text = str(payload.get("text") or "").strip()
            if not text:
                return
            agent._isl_latest_speak = text

            async def _speak(line: str):
                async with agent._isl_speak_lock:
                    if agent._isl_latest_speak != line:
                        return
                    try:
                        handle = session.generate_reply(
                            instructions=f'Speak ONLY this exact short phrase warmly with zero extra words and zero tool calls: "{line}"'
                        )
                        await handle.wait_for_playout()
                    except Exception as exc:
                        logger.warning("ISL_SPEAK error: %s", exc)

            asyncio.create_task(_speak(text))
        elif action == "EXTERNAL_PAYMENT_SETTLED":
            order = payload.get("order") or {}
            token_disp = order.get("token_display", "your token")
            oid = order.get("order_id", "")

            async def _announce_paid():
                try:
                    handle = session.generate_reply(
                        instructions=f"Payment just succeeded! Announce warmly in one short sentence: 'Payment confirmed! Your pickup number is {token_disp}, Order {oid}.'"
                    )
                    await handle.wait_for_playout()
                except Exception:
                    pass

            asyncio.create_task(_announce_paid())


if __name__ == "__main__":
    cli.run_app(
        WorkerOptions(
            entrypoint_fnc=entrypoint,
            agent_name=VOICE_AGENT_NAME,
        )
    )
