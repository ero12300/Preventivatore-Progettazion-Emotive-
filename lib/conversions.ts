const STORAGE_KEY = "emotive_attr_v1";
const SESSION_KEY = "emotive_sid_v1";

export type Attribution = {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
};

function emptyAttr(): Attribution {
  return { utm_source: "", utm_medium: "", utm_campaign: "", utm_content: "" };
}

export function readAttribution(): Attribution {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyAttr();
    const parsed = JSON.parse(raw) as Partial<Attribution>;
    return {
      utm_source: String(parsed.utm_source || "").slice(0, 80),
      utm_medium: String(parsed.utm_medium || "").slice(0, 80),
      utm_campaign: String(parsed.utm_campaign || "").slice(0, 80),
      utm_content: String(parsed.utm_content || "").slice(0, 80),
    };
  } catch {
    return emptyAttr();
  }
}

export function captureAttribution(): Attribution {
  const params = new URLSearchParams(window.location.search || "");
  const next: Attribution = {
    utm_source: (params.get("utm_source") || "").slice(0, 80),
    utm_medium: (params.get("utm_medium") || "").slice(0, 80),
    utm_campaign: (params.get("utm_campaign") || "").slice(0, 80),
    utm_content: (params.get("utm_content") || "").slice(0, 80),
  };
  if (next.utm_source || next.utm_content || next.utm_campaign) {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  }
  return readAttribution();
}

function sessionId(): string {
  let sid = sessionStorage.getItem(SESSION_KEY);
  if (!sid) {
    sid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_KEY, sid);
  }
  return sid;
}

export async function trackConversion(
  type: "visit" | "quote_started" | "quote_completed" | "lead_acquired",
  extra: { format_name?: string; format_id?: string } = {}
): Promise<void> {
  const attr = readAttribution();
  const eventId = `${type}:${sessionId()}:${attr.utm_content || "none"}:${extra.format_id || extra.format_name || "none"}`;
  try {
    await fetch("/api/conversions/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        event_id: eventId.slice(0, 180),
        session_id: sessionId(),
        utm_source: attr.utm_source,
        utm_medium: attr.utm_medium,
        utm_campaign: attr.utm_campaign,
        utm_content: attr.utm_content,
        format_name: extra.format_name || "",
        format_id: extra.format_id || "",
      }),
    });
  } catch {
    // Il funnel non deve bloccarsi se l'evento first-party non e' registrabile.
  }
}
