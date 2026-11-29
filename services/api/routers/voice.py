import json
import logging
import os
import time
import uuid
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse, urlunparse

import httpx
import jwt
from fastapi import APIRouter, HTTPException
from google import genai
from pydantic import BaseModel, Field

from menu import match_menu_item, menu_prompt_text

logger = logging.getLogger("nexus-cafe-voice")
router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


def _livekit_ws_url() -> str:
    return os.getenv("LIVEKIT_URL", "ws://127.0.0.1:7880").strip()


def _livekit_public_ws_url() -> str:
    return os.getenv("LIVEKIT_PUBLIC_URL", _livekit_ws_url()).strip()


def _livekit_http_url() -> str:
    parsed = urlparse(_livekit_ws_url())
    scheme = "https" if parsed.scheme == "wss" else "http" if parsed.scheme == "ws" else parsed.scheme
    return urlunparse((scheme, parsed.netloc, parsed.path.rstrip("/"), "", "", "")).rstrip("/")


def _lk_creds() -> tuple[str, str]:
    key = os.getenv("LIVEKIT_API_KEY", "").strip()
    secret = os.getenv("LIVEKIT_API_SECRET", "").strip()
    return key, secret


def create_livekit_token(room_name: str, identity: str, ttl_seconds: int = 3600) -> str:
    api_key, api_secret = _lk_creds()
    now = int(time.time())
    payload = {
        "iss": api_key,
        "sub": identity,
        "nbf": now,
        "exp": now + ttl_seconds,
        "video": {
            "room": room_name,
            "roomJoin": True,
            "canPublish": True,
            "canSubscribe": True,
            "canPublishData": True,
        },
    }
    return jwt.encode(payload, api_secret, algorithm="HS256")


def create_livekit_admin_token(room_name: str, ttl_seconds: int = 120) -> str:
    api_key, api_secret = _lk_creds()
    now = int(time.time())
    payload = {
        "iss": api_key,
        "sub": "nexus-cafe-dispatcher",
        "nbf": now,
        "exp": now + ttl_seconds,
        "video": {
            "room": room_name,
            "roomAdmin": True,
        },
    }
    return jwt.encode(payload, api_secret, algorithm="HS256")


class VoiceSessionRequest(BaseModel):
    voiceName: Optional[str] = "Puck"
    customer_name: Optional[str] = "Cafe Guest"
    isl_mode: Optional[bool] = False
    custom_gemini_api_key: Optional[str] = None


def _detect_public_base_url() -> str:
    """Auto-discovers active local ngrok HTTPS tunnel if running, falling back to NEXUS_PUBLIC_BASE_URL."""
    configured = os.getenv("NEXUS_PUBLIC_BASE_URL", "http://localhost:3000").strip().rstrip("/")
    # On Cloud Run (https://*.run.app), use configured public URL directly
    if configured.startswith("https://") and "ngrok" not in configured:
        return configured
    try:
        with httpx.Client(timeout=0.4) as c:
            r = c.get("http://127.0.0.1:4040/api/tunnels")
            if r.status_code == 200:
                for t in r.json().get("tunnels", []):
                    pub = str(t.get("public_url") or "").strip().rstrip("/")
                    if pub.startswith("https://"):
                        return pub
    except Exception:
        pass
    return configured


@router.get("/capabilities")
async def get_voice_capabilities():
    lk_reachable = False
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            r = await client.get(_livekit_http_url())
            lk_reachable = r.status_code < 500
    except Exception:
        lk_reachable = False

    use_vertex = os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "false").lower() == "true"
    gemini_ready = bool(os.getenv("GEMINI_API_KEY")) or (use_vertex and bool(os.getenv("GOOGLE_CLOUD_PROJECT")))

    return {
        "publicBaseUrl": _detect_public_base_url(),
        "livekitSelfHostedUrl": _livekit_public_ws_url(),
        "livekitServerOnline": lk_reachable,
        "geminiConfigured": gemini_ready,
        "vertexAiEnabled": use_vertex,
        "voiceAgentName": os.getenv("VOICE_AGENT_NAME", "nexus-cafe-barista"),
        "geminiLiveModel": os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live"),
        "geminiVisionModel": os.getenv("GEMINI_VISION_MODEL", "gemini-3.5-flash-lite"),
        "supportedVoices": [
            {"id": "Puck", "name": "Puck", "description": "Warm, crisp Barista voice (Default)"},
            {"id": "Aoede", "name": "Aoede", "description": "Friendly, expressive Barista voice"},
            {"id": "Kore", "name": "Kore", "description": "Calm, gentle Barista voice"},
            {"id": "Fenrir", "name": "Fenrir", "description": "Deep, resonant Barista voice"},
        ],
    }


@router.post("/sessions")
async def start_voice_session(req: VoiceSessionRequest):
    session_id = str(uuid.uuid4())
    room_name = f"nexus-cafe-{uuid.uuid4().hex[:8]}"
    identity = f"cafe-guest-{uuid.uuid4().hex[:6]}"
    token = create_livekit_token(room_name, identity)

    agent_name = os.getenv("VOICE_AGENT_NAME", "nexus-cafe-barista")
    admin_token = create_livekit_admin_token(room_name)

    meta = {
        "sessionId": session_id,
        "voiceName": req.voiceName or "Puck",
        "customer_name": req.customer_name or "Cafe Guest",
        "isl_mode": bool(req.isl_mode),
    }
    if req.custom_gemini_api_key and req.custom_gemini_api_key.strip():
        meta["custom_gemini_api_key"] = req.custom_gemini_api_key.strip()

    dispatch_info: Dict[str, Any] = {"created": False, "error": None}
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.post(
                f"{_livekit_http_url()}/twirp/livekit.AgentDispatchService/CreateDispatch",
                headers={"Authorization": f"Bearer {admin_token}", "Content-Type": "application/json"},
                json={
                    "agent_name": agent_name,
                    "room": room_name,
                    "metadata": json.dumps(meta),
                },
            )
            resp.raise_for_status()
            dispatch_info = {"created": True, "error": None, "dispatch": resp.json()}
    except Exception as exc:
        dispatch_info = {
            "created": False,
            "error": f"Self-hosted LiveKit server unreachable at {_livekit_http_url()} ({exc}).",
        }

    return {
        "sessionId": session_id,
        "roomName": room_name,
        "livekitUrl": _livekit_public_ws_url(),
        "livekitToken": token,
        "voiceName": req.voiceName or "Puck",
        "agentDispatch": dispatch_info,
    }


class IslVisionFlatSchema(BaseModel):
    detected_type: str = Field(
        description="MUST be one of: menu_item, menu_card, fingers, thumbs_up, thumbs_down, none"
    )
    matched_menu_name: str = Field(
        description="Exact item name from OUR MENU if detected, else empty string ''"
    )
    menu_number: int = Field(
        description="1-12 index on OUR MENU if matched, else 0"
    )
    finger_count: int = Field(
        description="Exact number of raised fingers (1 to 10) when fingers are shown, else 0"
    )


class IslVisionScanRequest(BaseModel):
    image_base64: str
    current_stage: Optional[str] = "detect_item"
    pending_item: Optional[str] = ""
    basket_items: Optional[List[dict]] = []
    otp_digits: Optional[str] = ""
    custom_gemini_api_key: Optional[str] = None


def _build_genai_client(custom_key: Optional[str] = None) -> genai.Client:
    key = (custom_key or "").strip() or (os.getenv("GEMINI_API_KEY") or "").strip()
    use_vertex = os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "false").lower() == "true"
    project = (os.getenv("GOOGLE_CLOUD_PROJECT") or "").strip()
    location = (os.getenv("GOOGLE_CLOUD_REGION") or "asia-south1").strip()

    if key:
        return genai.Client(api_key=key)
    if use_vertex and project:
        return genai.Client(vertexai=True, project=project, location=location)
    raise HTTPException(
        status_code=503,
        detail="Gemini API key not configured yet.",
    )


@router.post("/isl-vision")
async def analyze_isl_cafe_frame(req: IslVisionScanRequest):
    """
    Async Multimodal Cafe ISL & Menu Card Analyzer powered by Gemini Interactions API.
    Uses flat required integer fields (0 when absent) so finger_count is NEVER dropped as null.
    """
    client = _build_genai_client(req.custom_gemini_api_key)
    vision_model = os.getenv("GEMINI_VISION_MODEL", "gemini-3.5-flash-lite").strip()

    b64_clean = (req.image_base64 or "").strip()
    if "," in b64_clean:
        b64_clean = b64_clean.split(",", 1)[1]

    stage = (req.current_stage or "detect_item").strip().lower()
    menu_text = menu_prompt_text()

    if stage == "get_quantity":
        stage_instructions = (
            f"PRIORITY TASK (STAGE = get_quantity for '{req.pending_item}'):\n"
            "Look closely at the user's hand(s) in the frame and COUNT RAISED FINGERS:\n"
            "- 1 raised index finger -> detected_type='fingers', finger_count=1\n"
            "- 2 raised fingers (peace / V sign) -> detected_type='fingers', finger_count=2\n"
            "- 3 raised fingers -> detected_type='fingers', finger_count=3\n"
            "- 4 raised fingers (thumb tucked) -> detected_type='fingers', finger_count=4\n"
            "- 5 spread fingers (open palm) -> detected_type='fingers', finger_count=5\n"
            "- Two hands raised -> sum fingers across both hands (6 to 10) -> detected_type='fingers', finger_count=N\n"
            "- Clear sideways/upward 👍 Thumbs Up (thumb up, 4 fingers curled into fist) -> detected_type='thumbs_up', finger_count=1\n"
            "- Clear 👎 Thumbs Down -> detected_type='thumbs_down', finger_count=0\n"
            "- Only if NO hand/fingers are visible in frame -> detected_type='none', finger_count=0.\n"
            "IMPORTANT: Even if the menu card is still in the background, prioritize counting the raised fingers!"
        )
    elif stage == "confirm_item":
        stage_instructions = (
            f"PRIORITY TASK (STAGE = confirm_item for '{req.pending_item}'):\n"
            "- Clear 👍 Thumbs Up -> detected_type='thumbs_up', finger_count=0\n"
            "- Clear 👎 Thumbs Down -> detected_type='thumbs_down', finger_count=0\n"
            "- User holds up 1-10 fingers to change quantity -> detected_type='fingers', finger_count=N\n"
            "- Otherwise -> detected_type='none', finger_count=0."
        )
    else:
        stage_instructions = (
            f"PRIORITY TASK (STAGE = {stage}):\n"
            "- MENU CARD POINTING: If the guest holds up the 'OUR MENU' card and points a finger/pen at a row or shows a section clearly, set detected_type='menu_item' and matched_menu_name to that EXACT item from OUR MENU.\n"
            "- WRITTEN SLIP / PHONE TEXT / FOOD ITEM: Match to OUR MENU -> detected_type='menu_item', matched_menu_name=exact item.\n"
            "- FULL MENU CARD WITHOUT POINTING AT ONE ITEM: -> detected_type='menu_card'.\n"
            "- Clear deliberate 👍 Thumbs Up (especially in confirm_basket stage to checkout) -> detected_type='thumbs_up'.\n"
            "- Clear 👎 Thumbs Down -> detected_type='thumbs_down'.\n"
            "- Person's face / background only -> detected_type='none'."
        )

    prompt = (
        "You are an accessibility vision classifier for 'NEXUS Artisan Cafe'.\n"
        f"CANONICAL 'OUR MENU' (12 ITEMS):\n{menu_text}\n\n"
        f"{stage_instructions}\n"
        "Always populate ALL 4 JSON fields: detected_type, matched_menu_name ('' if none), menu_number (0 if none), finger_count (0 if none)."
    )

    try:
        interaction = await client.aio.interactions.create(
            model=vision_model,
            store=False,
            input=[
                {"type": "text", "text": prompt},
                {
                    "type": "image",
                    "data": b64_clean,
                    "mime_type": "image/jpeg",
                },
            ],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": IslVisionFlatSchema.model_json_schema(),
            },
            generation_config={"thinking_level": "minimal"},
        )
        parsed = IslVisionFlatSchema.model_validate_json(interaction.output_text or "{}")
    except Exception as exc:
        logger.error("ISL Vision error: %s", exc)
        raise HTTPException(status_code=502, detail=f"Gemini Vision scan failed: {exc}")

    matched_obj = None
    if parsed.detected_type == "menu_item":
        matched_obj = match_menu_item(
            parsed.matched_menu_name,
            parsed.menu_number if parsed.menu_number > 0 else None,
        )

    return {
        "success": True,
        "detected_type": parsed.detected_type,
        "item_name": matched_obj["name"] if matched_obj else parsed.matched_menu_name,
        "menu_number": matched_obj["menu_number"] if matched_obj else (parsed.menu_number or None),
        "unit_price": matched_obj["price"] if matched_obj else None,
        "category": matched_obj["category"] if matched_obj else None,
        "finger_count": parsed.finger_count if parsed.finger_count > 0 else None,
        "items": [],
    }
