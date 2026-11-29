"""
Canonical Cafe Menu Registry ('OUR MENU') & Fuzzy Item Matcher
--------------------------------------------------------------
Matches natural voice queries AND ISL camera menu detections strictly
against the 12 items on the physical 'OUR MENU' card.
"""

from difflib import SequenceMatcher
import re
from typing import Any, Dict, List, Optional

CAFE_MERCHANT_NAME = "NEXUS Artisan Cafe"
CAFE_MERCHANT_ADDRESS = "Counter 01 · Express Brew Bar"
CAFE_MERCHANT_GSTIN = "33AABCN9988E1Z4"
CAFE_GST_RATE = 5.0

OUR_MENU: List[Dict[str, Any]] = [
    # HOT BREW
    {
        "menu_number": 1,
        "sku": "CAFE-HB-01",
        "name": "Cappuccino",
        "category": "HOT BREW",
        "veg": True,
        "price": 180.0,
        "aliases": ["cappuccino", "cappucino", "capuccino", "hot cappuccino", "frothy coffee"],
    },
    {
        "menu_number": 2,
        "sku": "CAFE-HB-02",
        "name": "Signature Filter Coffee",
        "category": "HOT BREW",
        "veg": True,
        "price": 140.0,
        "aliases": ["signature filter coffee", "filter coffee", "south indian coffee", "degree coffee", "filter kaapi", "kaapi"],
    },
    {
        "menu_number": 3,
        "sku": "CAFE-HB-03",
        "name": "Americano/Espresso",
        "category": "HOT BREW",
        "veg": True,
        "price": 160.0,
        "aliases": ["americano/espresso", "americano", "espresso", "black coffee", "double shot", "espresso shot", "hot americano"],
    },
    {
        "menu_number": 4,
        "sku": "CAFE-HB-04",
        "name": "Masala Chai latte",
        "category": "HOT BREW",
        "veg": True,
        "price": 150.0,
        "aliases": ["masala chai latte", "masala chai", "chai latte", "chai", "spiced tea", "masala tea", "tea latte"],
    },
    # COLD BREW
    {
        "menu_number": 5,
        "sku": "CAFE-CB-05",
        "name": "Classic cold coffee",
        "category": "COLD BREW",
        "veg": True,
        "price": 200.0,
        "aliases": ["classic cold coffee", "cold coffee", "iced coffee", "chilled coffee"],
    },
    {
        "menu_number": 6,
        "sku": "CAFE-CB-06",
        "name": "Classic cold brew",
        "category": "COLD BREW",
        "veg": True,
        "price": 210.0,
        "aliases": ["classic cold brew", "cold brew", "iced cold brew", "black cold brew"],
    },
    {
        "menu_number": 7,
        "sku": "CAFE-CB-07",
        "name": "Strawberry Iced Tea",
        "category": "COLD BREW",
        "veg": True,
        "price": 190.0,
        "aliases": ["strawberry iced tea", "iced tea", "strawberry tea", "berry iced tea", "cold tea"],
    },
    # SANDWICH
    {
        "menu_number": 8,
        "sku": "CAFE-SW-08",
        "name": "Mushroom and Cheese Croissant",
        "category": "SANDWICH",
        "veg": True,
        "price": 260.0,
        "aliases": ["mushroom and cheese croissant", "mushroom croissant", "cheese croissant", "croissant", "mushroom sandwich"],
    },
    {
        "menu_number": 9,
        "sku": "CAFE-SW-09",
        "name": "Tandoori chicken sandwich (Non-Veg)",
        "category": "SANDWICH",
        "veg": False,
        "price": 280.0,
        "aliases": ["tandoori chicken sandwich (non-veg)", "tandoori chicken sandwich", "chicken sandwich", "tandoori sandwich", "non veg sandwich"],
    },
    # PANCAKE
    {
        "menu_number": 10,
        "sku": "CAFE-PC-10",
        "name": "Classic pancake",
        "category": "PANCAKE",
        "veg": True,
        "price": 220.0,
        "aliases": ["classic pancake", "pancake", "pancakes", "maple pancake", "stack of pancakes"],
    },
    # SHAREABLE BITES
    {
        "menu_number": 11,
        "sku": "CAFE-SB-11",
        "name": "Chilli cheese garlic toast (Veg)",
        "category": "SHAREABLE BITES",
        "veg": True,
        "price": 190.0,
        "aliases": ["chilli cheese garlic toast (veg)", "chilli cheese garlic toast", "chilli cheese toast", "garlic toast", "cheese garlic toast", "chili cheese toast"],
    },
    {
        "menu_number": 12,
        "sku": "CAFE-SB-12",
        "name": "Chicken And Cheese toasties",
        "category": "SHAREABLE BITES",
        "veg": False,
        "price": 240.0,
        "aliases": ["chicken and cheese toasties", "chicken cheese toasties", "chicken toasties", "chicken toastie", "toasties", "cheese toasties"],
    },
]


def _normalize(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())
    cleaned = re.sub(r"\b(veg|non|cups?|plates?|pieces?|orders?|of|please)\b", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def match_menu_item(query: str, menu_number: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """
    Deterministically resolves a spoken, typed, or camera-detected menu item
    to one of the 12 canonical 'OUR MENU' items.
    """
    if menu_number is not None:
        for item in OUR_MENU:
            if item["menu_number"] == int(menu_number):
                return item

    raw = (query or "").strip()
    if not raw:
        return None

    # Allow '#2' or 'item 2' or '2'
    num_match = re.fullmatch(r"#?(?:item\s*)?(\d{1,2})", raw.lower())
    if num_match:
        idx = int(num_match.group(1))
        for item in OUR_MENU:
            if item["menu_number"] == idx:
                return item

    norm_q = _normalize(raw)
    if not norm_q:
        return None

    # 1. Exact SKU or normalized name / alias match
    for item in OUR_MENU:
        if raw.upper() == item["sku"]:
            return item
        candidates = [_normalize(item["name"])] + [_normalize(a) for a in item["aliases"]]
        if norm_q in candidates:
            return item

    # 2. Substring / token overlap scoring + fuzzy similarity
    best_item: Optional[Dict[str, Any]] = None
    best_score = 0.0
    q_tokens = set(norm_q.split())

    for item in OUR_MENU:
        candidates = [_normalize(item["name"])] + [_normalize(a) for a in item["aliases"]]
        for cand in candidates:
            if not cand:
                continue
            if cand in norm_q or norm_q in cand:
                # Prefer longer, more specific alias matches (e.g. 'cold coffee' over 'coffee')
                specificity = min(len(cand), len(norm_q)) / max(len(cand), len(norm_q))
                score = 0.84 + 0.16 * specificity
            else:
                cand_tokens = set(cand.split())
                overlap = len(q_tokens & cand_tokens) / max(1, len(q_tokens | cand_tokens))
                seq = SequenceMatcher(None, norm_q, cand).ratio()
                score = max(seq, overlap * 0.92)
            if score > best_score:
                best_score = score
                best_item = item

    if best_score >= 0.52:
        return best_item
    return None


def menu_prompt_text() -> str:
    """Compact menu text injected into Voice & Vision prompts."""
    lines: List[str] = []
    cur_cat = ""
    for it in OUR_MENU:
        if it["category"] != cur_cat:
            cur_cat = it["category"]
            lines.append(f"\n[{cur_cat}]")
        lines.append(f"  #{it['menu_number']}. {it['name']} — ₹{int(it['price'])}")
    return "\n".join(lines).strip()
