# -*- coding: utf-8 -*-
"""Classify HaiqiaoCRM WhatsApp contacts from chat text using existing tagging rules."""
from __future__ import annotations

import csv
import json
import re
import shutil
import sqlite3
from collections import Counter
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(r"C:\Users\y\Documents\Codex\2026-10-20\salesmartly\outputs\HaiqiaoCRM")
DATA = ROOT / ".data"
DB = DATA / "crm.sqlite"
BACKUP_DIR = DATA / "backups" / "before-auto-classify-20261113"
REPORT = DATA / "contact-classification-20261113.csv"
SUMMARY = DATA / "contact-classification-summary-20261113.json"
SHANGHAI = timezone(timedelta(hours=8))
NOW = datetime.now(SHANGHAI)

# CRM limits: max 20 tags, each <= 32 chars
INTENT = {
    "A_hot": "高意向",
    "B_warm": "中意向",
    "C_cold": "低意向",
    "D_do_not_contact": "勿扰",
}
LIFECYCLE = {
    "after_sales_or_complaint": "售后或投诉",
    "payment_or_order": "付款或订单",
    "advisor_needed": "需人工顾问",
    "budget_confirmed": "已给预算",
    "price_checking": "询价中",
    "style_matching": "看款中",
    "new_inquiry": "新咨询",
}
SIGNALS = {
    "sent_photo": "已发图片",
    "asked_price": "问过价格",
    "asked_availability": "问过库存",
    "asked_shipping": "问过物流",
    "gift_purchase": "礼品场景",
    "urgent_purchase": "紧急购买",
    "returning_vip": "复购或老客",
    "landing_page": "落地页询盘",
}
BUDGET = {
    "budget_high": "高预算",
    "budget_low": "价格敏感",
}
RISK = {
    "authenticity_question": "真伪问题",
    "payment_question": "付款问题",
    "contract_question": "合同票据",
    "complaint": "投诉风险",
}

# Compiled later. Patterns are searched against lowercase inbound text.
# Keep word-like boundaries for short Latin tokens to reduce false positives.

def rx(pattern: str, flags=re.I | re.U) -> re.Pattern:
    return re.compile(pattern, flags)


RULES = {
    "D_do_not_contact": [
        rx(r"\b(?:please\s+)?stop(?:\s+messaging|\s+texting|\s+contacting)?\b"),
        rx(r"\bunsubscribe\b"),
        rx(r"\bdo(?:n'?t| not)\s+(?:message|contact|write|text)\b"),
        rx(r"\bnot interested\b"),
        rx(r"别发|不要联系|没兴趣|勿扰|不要再发"),
        rx(r"\bnon mi interessa\b|\bnon (?:scrivermi|contattarmi|contattare)\b|\bsmetti(?:la)?\b"),
        rx(r"\bno me (?:interesa|escribas|contactes)\b|\bno más mensajes\b"),
        rx(r"\bne me (?:contactez|écrivez) plus\b|\bpas intéressé\b"),
        rx(r"\bnicht(?: mehr)? kontaktieren\b|\bkein interesse\b"),
        rx(r"\bpare de (?:me )?enviar\b|\bnão tenho interesse\b"),
    ],
    "A_hot": [
        rx(r"\b(?:how much|price|prices|cost|costs|quote|quotation|invoice|best price)\b"),
        rx(r"\b(?:available|availability|in stock|stock|ships?|shipping|delivery|deliver)\b"),
        rx(r"\b(?:pay|payment|ready to buy|need today|send invoice|order now|buy now)\b"),
        rx(r"价格|多少钱|报价|付款|怎么买|现货|库存|发货|物流"),
        rx(r"\b(?:prezzo|prezzi|disponibile|disponibilità|spedizione|pagamento|fattura|acquisto)\b"),
        rx(r"\b(?:precio|precios|disponible|envío|envio|pago|factura)\b"),
        rx(r"\b(?:prix|disponible|livraison|paiement|facture)\b"),
        rx(r"\b(?:preço|preco|disponível|disponivel|envio|pagamento|fatura)\b"),
        rx(r"\b(?:preis|preise|verfügbar|verfuegbar|versand|zahlung|rechnung)\b"),
    ],
    "B_warm": [
        rx(r"\b(?:catalog|catalogue|photos?|pictures?|more details|details|style|styles|color|colours?|colors?|size|sizes|interested|send me|collection)\b"),
        rx(r"目录|图片|细节|款式|颜色|尺寸|感兴趣"),
        rx(r"\b(?:catalogo|catalogo|foto|dettagli|stile|colore|colori|taglia|taglie|interessato|interessata)\b"),
        rx(r"\b(?:catálogo|catalogo|fotos?|detalles|estilo|color|talla|interesado|interesada)\b"),
        rx(r"\b(?:catalogue|photos?|détails|details|style|couleur|taille|intéressé|interessee)\b"),
        rx(r"\b(?:catálogo|catalogo|fotos?|detalhes|estilo|cor|tamanho|interessado)\b"),
        rx(r"\b(?:katalog|fotos?|details|stil|farbe|größe|groesse|interessiert)\b"),
        rx(r"i came in from|selected price|i would like more details"),
    ],
    "C_cold": [
        rx(r"\bjust looking\b|\bbrowsing\b|\bmaybe later\b|\bstill looking\b"),
        rx(r"随便看看|以后再说|再看看"),
        rx(r"\bsto solo (?:guardando|guardando|vedendo)\b|\bsolo (?:guardando|guardando)\b|\bmagari dopo\b"),
        rx(r"\bsolo estoy mirando\b|\btal vez después\b|\bjuste regard(?:er|e)\b"),
    ],
    "new_inquiry": [
        rx(r"^(?:h(?:i|ello+|ey)|good (?:morning|afternoon|evening)|ciao|buongiorno|buonasera|hola|bonjour|olá|ola|hallo|你好|您好|在吗)[\s!.?！。？🙂]*$"),
        rx(r"\binterested\b|咨询|i came in from"),
    ],
    "style_matching": [
        rx(r"\b(?:style|classic|limited|color|colour|colors|colours|size|sizes|zipper|material|leather)\b"),
        rx(r"款式|经典|限量|颜色|尺寸|拉链"),
        rx(r"\b(?:stile|colore|colori|taglia|taglie|cerniera|pelle)\b"),
        rx(r"\b(?:estilo|color|talla|cremallera)\b"),
        rx(r"\b(?:couleur|taille|fermeture)\b"),
        rx(r"\b(?:estilo|cor|tamanho)\b"),
        rx(r"\b(?:stil|farbe|größe|groesse)\b"),
        rx(r"il colore"),
    ],
    "price_checking": [
        rx(r"\b(?:how much|price|prices|cost|costs|quote|quotation|best price|selected price)\b"),
        rx(r"价格|多少钱|报价"),
        rx(r"\b(?:prezzo|prezzi|a che prezzo)\b"),
        rx(r"\b(?:precio|prix|preço|preco|preis)\b"),
    ],
    "budget_confirmed": [
        rx(r"\b(?:my budget|budget is|under \$?\d|around \$?\d)\b"),
        rx(r"预算|价位|以内|左右"),
        rx(r"\b(?:il mio budget|budget di)\b"),
    ],
    "advisor_needed": [
        rx(r"\b(?:advisor|real person|manager|human|agent|speak to (?:a )?person)\b"),
        rx(r"真人|人工|顾问|经理"),
        rx(r"\b(?:persona reale|parlare con|un responsabile)\b"),
        rx(r"you can'?t make|can you make|you make them|original clothes|定制|寄样"),
    ],
    "payment_or_order": [
        rx(r"\b(?:pay|payment|paid|invoice|proforma|\bpi\b|order|ordered|purchase|bank transfer|wire)\b"),
        rx(r"付款|发票|合同|下单|转账"),
        rx(r"\b(?:pagamento|fattura|ordine|bonifico)\b"),
        rx(r"\b(?:pago|factura|pedido|transfert|pagamento|fatura|zahlung|rechnung|bestellung)\b"),
    ],
    "after_sales_or_complaint": [
        rx(r"\b(?:complaint|problem|refund|return|broken|angry|scam|fake|terrible|worst)\b"),
        rx(r"投诉|退款|退货|问题|生气|骗子"),
        rx(r"\b(?:reclamo|rimborso|reso|rotto|problema)\b"),
        rx(r"\b(?:queja|reembolso|devolución|devolucion|problème|probleme|remboursement|retour)\b"),
    ],
    "asked_price": [
        rx(r"\b(?:how much|price|prices|cost|quote|best price|selected price|prezzo|precio|prix|preço|preco|preis)\b"),
        rx(r"价格|多少钱|报价|a che prezzo"),
    ],
    "asked_availability": [
        rx(r"\b(?:available|availability|in stock|stock|disponibile|disponible|disponível|verfügbar)\b"),
        rx(r"现货|库存|有没有"),
    ],
    "asked_shipping": [
        rx(r"\b(?:ship|shipping|delivery|deliver|arrive|spedizione|envío|envio|livraison|versand)\b"),
        rx(r"到货|发货|物流|多久到"),
    ],
    "gift_purchase": [
        rx(r"\b(?:gift|birthday|anniversary|holiday|christmas|regalo|cumpleaños|cumpleanos|cadeau|geschenk)\b"),
        rx(r"礼物|生日|纪念日|节日|圣诞"),
    ],
    "urgent_purchase": [
        rx(r"\b(?:urgent|asap|this week|need (?:it )?today|as soon as)\b"),
        rx(r"急|马上|这周|尽快"),
        rx(r"\b(?:urgente|subito|questa settimana)\b"),
    ],
    "returning_vip": [
        rx(r"\b(?:again|last order|repeat|vip|reorder|ordered before|already bought)\b"),
        rx(r"老客户|复购|上次|再次"),
        rx(r"\b(?:di nuovo|ultimo ordine|già comprato|gia comprato)\b"),
    ],
    "budget_high": [
        rx(r"\b(?:no limit|unlimited budget|luxury|premium|high budget)\b"),
        rx(r"高预算|高端|顶级|预算够"),
    ],
    "budget_low": [
        rx(r"\b(?:cheapest|lowest price|too expensive|too much|discount|cheap)\b"),
        rx(r"便宜|最低价|折扣|太贵"),
        rx(r"\b(?:troppo caro|sconto|más barato|mas barato|moins cher|rabatt)\b"),
    ],
    "authenticity_question": [
        rx(r"\b(?:authentic|authenticity|original|genuine|certificate|authorized|warranty|real or fake)\b"),
        rx(r"真伪|正品|证书|授权|保修"),
        rx(r"\b(?:originale|autentico|certificato|garanzia)\b"),
    ],
    "payment_question": [
        rx(r"\b(?:how (?:can|do) i pay|payment method|pay by|bank|card|paypal|western union|wise)\b"),
        rx(r"怎么付款|转账|信用卡|收款方式"),
        rx(r"\b(?:metodo di pagamento|bonifico|carta)\b"),
    ],
    "contract_question": [
        rx(r"\b(?:contract|invoice|proforma|\bpi\b|receipt|fattura|factura|facture|rechnung)\b"),
        rx(r"合同|发票|形式发票|收据"),
    ],
    "complaint": [
        rx(r"\b(?:complaint|angry|refund|scam|fake|terrible|worst|fraud)\b"),
        rx(r"投诉|生气|退款|差评|骗子"),
        rx(r"\b(?:reclamo|rimborso|truffa)\b"),
    ],
    "landing_page": [
        rx(r"i came in from\s*:"),
        rx(r"selected price\s*:"),
        rx(r"i would like more details"),
    ],
}


def hit(key: str, text: str) -> bool:
    return any(p.search(text) for p in RULES[key])


def any_hit(keys: list[str], text: str) -> list[str]:
    return [k for k in keys if hit(k, text)]


def classify(inbound_text: str, inbound_media: int, inbound_count: int, outbound_count: int, last_in) -> list[str]:
    text = (inbound_text or "").strip()
    text_l = text.lower()
    tags: list[str] = []

    if not text and inbound_media == 0:
        tags.append("无客户回复")
        if outbound_count:
            tags.append("待跟进")
        else:
            tags.append("暂无会话")
        return tags[:20]

    # Intent
    if text and hit("D_do_not_contact", text_l):
        intent = "D_do_not_contact"
    elif text and hit("A_hot", text_l):
        intent = "A_hot"
    elif text and hit("B_warm", text_l):
        intent = "B_warm"
    elif text and hit("C_cold", text_l):
        intent = "C_cold"
    elif inbound_media and not text:
        intent = "B_warm"
    elif text:
        # short greeting only or unclassified language
        if hit("new_inquiry", text_l) and len(text) <= 40:
            intent = "B_warm"
        else:
            intent = "B_warm" if len(text) >= 8 else "C_cold"
    else:
        intent = "B_warm"
    tags.append(INTENT[intent])

    # Lifecycle, most advanced first
    lifecycle = None
    if text:
        for key in (
            "after_sales_or_complaint",
            "payment_or_order",
            "advisor_needed",
            "budget_confirmed",
            "price_checking",
            "style_matching",
            "new_inquiry",
        ):
            if hit(key, text_l):
                lifecycle = key
                break
    if lifecycle:
        tags.append(LIFECYCLE[lifecycle])
    elif not text and inbound_media:
        tags.append(LIFECYCLE["style_matching"])

    if inbound_media:
        tags.append(SIGNALS["sent_photo"])
    if text:
        for key in ("asked_price", "asked_availability", "asked_shipping", "gift_purchase", "urgent_purchase", "returning_vip", "landing_page"):
            if hit(key, text_l):
                tags.append(SIGNALS[key])
        for key in ("budget_high", "budget_low"):
            if hit(key, text_l):
                tags.append(BUDGET[key])
        for key in ("authenticity_question", "payment_question", "contract_question", "complaint"):
            if hit(key, text_l):
                tags.append(RISK[key])

    if intent == "D_do_not_contact" and "勿扰" not in tags:
        tags.append("勿扰")

    # keep unique, cap 20, enforce 32 chars
    out = []
    seen = set()
    for t in tags:
        t = t.strip()[:32]
        if t and t not in seen:
            seen.add(t)
            out.append(t)
        if len(out) >= 20:
            break
    return out


def mask_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) >= 8:
        return digits[:3] + "****" + digits[-4:]
    return "****" if phone else ""


def backup():
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    for name in ("crm.sqlite", "crm.sqlite-wal", "crm.sqlite-shm"):
        src = DATA / name
        if src.exists():
            shutil.copy2(src, BACKUP_DIR / name)
    return str(BACKUP_DIR)


def main():
    backup_path = backup()
    con = sqlite3.connect(str(DB))
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    notes_n = cur.execute(
        "SELECT COUNT(*) FROM contacts WHERE notes IS NOT NULL AND trim(notes) != ''"
    ).fetchone()[0]

    rows = cur.execute(
        """
        SELECT c.id, c.name, c.phone, c.tags, m.direction, m.type, m.body, m.created_at
        FROM contacts c
        LEFT JOIN conversations cv ON cv.contact_id = c.id
        LEFT JOIN messages m ON m.conversation_id = cv.id
        """
    ).fetchall()

    contacts = {}
    for r in rows:
        cid = r["id"]
        rec = contacts.setdefault(
            cid,
            {
                "id": cid,
                "name": r["name"],
                "phone": r["phone"] or "",
                "inbound_parts": [],
                "inbound_media": 0,
                "inbound_count": 0,
                "outbound_count": 0,
                "last_in": None,
            },
        )
        if r["type"] is None:
            continue
        typ = r["type"]
        direction = r["direction"]
        body = r["body"] or ""
        if typ == "chat" and body.strip():
            if direction == "in":
                rec["inbound_parts"].append(body)
                rec["inbound_count"] += 1
                rec["last_in"] = r["created_at"]
            else:
                rec["outbound_count"] += 1
        elif typ in ("image", "video", "album"):
            if direction == "in":
                rec["inbound_media"] += 1
                rec["inbound_count"] += 1
                rec["last_in"] = r["created_at"] or rec["last_in"]
            else:
                rec["outbound_count"] += 1

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    intent_counter = Counter()
    other_counter = Counter()
    report_rows = []
    updates = []

    for rec in contacts.values():
        text = "\n".join(rec["inbound_parts"])
        tags = classify(
            text,
            rec["inbound_media"],
            rec["inbound_count"],
            rec["outbound_count"],
            rec["last_in"],
        )
        updates.append((json.dumps(tags, ensure_ascii=False), now_iso, rec["id"]))
        intent = next((t for t in tags if t in INTENT.values()), "")
        intent_counter[intent or "未标记意向"] += 1
        for t in tags:
            if t not in INTENT.values():
                other_counter[t] += 1
        report_rows.append(
            {
                "name": rec["name"],
                "phone_masked": mask_phone(rec["phone"]),
                "tags": "，".join(tags),
                "inbound_texts": rec["inbound_count"],
                "inbound_media": rec["inbound_media"],
                "outbound_msgs": rec["outbound_count"],
            }
        )

    cur.executemany(
        "UPDATE contacts SET tags = ?, updated_at = ? WHERE id = ?",
        updates,
    )
    con.commit()
    cur.execute("PRAGMA wal_checkpoint(FULL)")
    con.close()

    with REPORT.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["name", "phone_masked", "tags", "inbound_texts", "inbound_media", "outbound_msgs"],
        )
        writer.writeheader()
        writer.writerows(sorted(report_rows, key=lambda r: (r["tags"], r["name"] or "")))

    summary = {
        "backup": backup_path,
        "report": str(REPORT),
        "classified_at": NOW.strftime("%Y-%m-%d %H:%M") + " Asia/Shanghai",
        "contact_count": len(updates),
        "notes_nonempty_untouched": notes_n,
        "intent": dict(intent_counter),
        "other_tags": dict(other_counter),
    }
    SUMMARY.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
