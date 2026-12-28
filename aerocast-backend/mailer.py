"""
Contact form email, sent through Brevo's transactional email API (BREVO_API_KEY, CONTACT_FROM and
CONTACT_TO in .env). A Brevo API key can only send mail, which is safer than a Gmail app password.

send() never raises: it returns (ok, error_text). Messages are saved to the database first,
so a mail problem can't lose feedback.
"""
import html
import os
import re
from datetime import datetime
from urllib.parse import quote

import requests

API_URL = "https://api.brevo.com/v3/smtp/email"
API_KEY = os.environ.get("BREVO_API_KEY", "").strip()
FROM = os.environ.get("CONTACT_FROM", "").strip()
TO = os.environ.get("CONTACT_TO", "").strip() or FROM
TIMEOUT = 15

_state = {"last_error": None, "sent": 0}


def is_configured():
    return bool(API_KEY and FROM and TO)


def status():
    return {
        "configured": is_configured(),
        "provider": "Brevo" if is_configured() else None,
        "sent_since_start": _state["sent"],
        "last_error": _state["last_error"],
    }


def _one_line(text, limit):
    """No line breaks or control characters in header fields (subject, names)."""
    return re.sub(r"[\r\n\t\x00-\x1f\x7f]+", " ", str(text)).strip()[:limit]


TOPIC_STYLE = {  # icon, badge colour
    "General feedback": ("💬", "#7c3aed"),
    "Report a bug": ("🐞", "#dc2626"),
    "Question about the data": ("📊", "#0284c7"),
    "Feature idea": ("💡", "#d97706"),
    "Other": ("✉️", "#475569"),
}


def _html_email(name, email, topic, rating, message, message_id, subject):
    """Email-safe HTML (tables and inline styles). Everything the visitor typed is escaped."""
    e = html.escape
    icon, colour = TOPIC_STYLE.get(topic, ("✉️", "#475569"))
    first = name.split()[0] if name.split() else name
    received = datetime.now().astimezone().strftime("%d %b %Y, %H:%M %Z").strip()
    stars = (
        f'<span style="color:#f59e0b;font-size:18px;letter-spacing:2px;">{"★" * rating}</span>'
        f'<span style="color:#d1d5db;font-size:18px;letter-spacing:2px;">{"★" * (5 - rating)}</span>'
        f'<span style="color:#6b7280;font-size:13px;">&nbsp; {rating} / 5</span>'
        if rating else '<span style="color:#9ca3af;">Not given</span>'
    )
    # Keep "@" as-is: Gmail's compose window drops a To address written as "name%40gmail.com".
    reply_href = f"mailto:{quote(email, safe='@+')}?subject={quote('Re: ' + subject)}"
    body = e(message).replace("\n", "<br>")
    row = ('<tr><td style="padding:8px 0;color:#6b7280;font-size:13px;width:90px;vertical-align:top;">{}</td>'
           '<td style="padding:8px 0;color:#111827;font-size:15px;">{}</td></tr>')
    return f"""<!doctype html>
<html><body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px;">
<tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,0.08);">
    <tr><td style="background:#0f0f14;background-image:linear-gradient(135deg,#1a1033,#0b1b2b);padding:22px 28px;">
      <span style="font-size:20px;font-weight:800;letter-spacing:3px;color:#ffffff;">AERO</span><span style="font-size:20px;font-weight:400;letter-spacing:3px;color:#9ca3af;">CAST</span>
      <div style="color:#67e8f9;font-size:12px;letter-spacing:2px;text-transform:uppercase;margin-top:6px;">New message from the contact form</div>
    </td></tr>
    <tr><td style="height:4px;background:#9945ff;background-image:linear-gradient(90deg,#00ffff,#9945ff,#00a8ff);font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td style="padding:26px 28px 6px;">
      <span style="display:inline-block;background:{colour};color:#ffffff;font-size:13px;font-weight:700;padding:5px 12px;border-radius:999px;">{icon}&nbsp; {e(topic)}</span>
      <h1 style="margin:14px 0 4px;font-size:22px;color:#111827;font-weight:700;">{e(name)} wrote to you</h1>
      <div style="color:#6b7280;font-size:13px;">Received {e(received)}{f" &middot; Ref #{message_id}" if message_id is not None else ""}</div>
    </td></tr>
    <tr><td style="padding:16px 28px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;">
        {row.format("Name", e(name))}
        {row.format("Email", f'<a href="mailto:{e(email)}" style="color:#7c3aed;text-decoration:none;">{e(email)}</a>')}
        {row.format("Rating", stars)}
      </table>
    </td></tr>
    <tr><td style="padding:20px 28px 0;">
      <div style="color:#6b7280;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;margin-bottom:8px;">Message</div>
      <div style="background:#f9fafb;border-left:4px solid #9945ff;border-radius:8px;padding:16px 18px;color:#1f2937;font-size:15px;line-height:1.6;">{body}</div>
    </td></tr>
    <tr><td align="center" style="padding:26px 28px 8px;">
      <a href="{e(reply_href)}" style="display:inline-block;background:#7c3aed;background-image:linear-gradient(135deg,#9945ff,#00a8ff);color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;padding:12px 28px;border-radius:999px;">Reply to {e(first)}</a>
      <div style="color:#9ca3af;font-size:12px;margin-top:10px;">or just press Reply: it goes straight to {e(email)}</div>
    </td></tr>
    <tr><td style="padding:22px 28px;border-top:1px solid #f3f4f6;color:#9ca3af;font-size:12px;line-height:1.5;">
      Sent by the AeroCast contact form. The sender agreed that their name and email may be used to reply to this message.
      A copy is stored in the AeroCast database.
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>"""


def send(name, email, topic, rating, message, message_id=None):
    if not is_configured():
        _state["last_error"] = "email not configured (set BREVO_API_KEY and CONTACT_FROM in .env)"
        return False, _state["last_error"]

    name, email, topic = _one_line(name, 80), _one_line(email, 254), _one_line(topic, 40)
    stars = f"{'★' * rating}{'☆' * (5 - rating)} ({rating}/5)" if rating else "not given"
    text = (
        f"New message from the AeroCast contact form\n"
        f"{'=' * 44}\n\n"
        f"Name:    {name}\n"
        f"Email:   {email}\n"
        f"Topic:   {topic}\n"
        f"Rating:  {stars}\n"
        f"Ref:     #{message_id if message_id is not None else '-'}\n\n"
        f"Message:\n{'-' * 8}\n{message}\n\n"
        f"{'-' * 44}\n"
        f"Reply to this email to answer {name} directly.\n"
    )
    icon = TOPIC_STYLE.get(topic, ("✉️", ""))[0]
    subject = f"{icon} [AeroCast] {topic} from {name}: {_one_line(message, 50)}"
    payload = {
        "sender": {"name": "AeroCast contact form", "email": FROM},
        "to": [{"email": TO}],
        "replyTo": {"email": email, "name": name},
        "subject": subject,
        "htmlContent": _html_email(name, email, topic, rating, message, message_id, subject),
        "textContent": text,  # plain-text version for mail apps that don't show HTML
        "tags": ["aerocast-contact"],
    }

    try:
        res = requests.post(
            API_URL,
            json=payload,
            headers={"api-key": API_KEY, "accept": "application/json", "content-type": "application/json"},
            timeout=TIMEOUT,
        )
    except requests.RequestException as exc:
        _state["last_error"] = f"could not reach Brevo ({type(exc).__name__})"
        return False, _state["last_error"]

    if res.status_code in (200, 201, 202):
        _state["sent"] += 1
        _state["last_error"] = None
        return True, None

    try:
        detail = res.json().get("message") or res.json().get("code") or ""
    except ValueError:
        detail = ""
    if "ip address" in str(detail).lower():
        _state["last_error"] = ("Brevo blocked this server's IP address: allow it in Brevo under Security -> "
                                "Authorised IPs, or turn that blocking off")
        return False, _state["last_error"]
    hint = {
        401: "API key rejected: check BREVO_API_KEY",
        400: "Brevo refused the email: is CONTACT_FROM a verified sender in Brevo?",
        402: "Brevo account has no sending credits left",
        429: "Brevo rate limit reached",
    }.get(res.status_code, "Brevo error")
    _state["last_error"] = f"{hint} (HTTP {res.status_code}{': ' + str(detail)[:120] if detail else ''})"
    return False, _state["last_error"]
