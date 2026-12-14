/**
 * Helper unico per le chiamate API del frontend.
 *
 * Motivo: se una rotta /api risponde con HTML (fallback della piattaforma) o con
 * body vuoto, `response.json()` lancia "Unexpected end of JSON input" senza
 * spiegare cosa è successo. Qui leggiamo sempre il testo e, quando non è JSON,
 * restituiamo un errore parlante senza mai inventare dati (prezzi, importi, esiti).
 */
export interface ApiPayload {
  ok?: boolean;
  message?: string;
  error?: string;
  [key: string]: unknown;
}

export async function readJsonOrThrow<T = ApiPayload>(
  response: Response,
  fallbackMessage: string
): Promise<T> {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    raw = '';
  }

  let payload: ApiPayload | null = null;
  if (raw && raw.trim()) {
    try {
      payload = JSON.parse(raw) as ApiPayload;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      (payload && (payload.message || payload.error)) ||
      `${fallbackMessage} (HTTP ${response.status})`;
    throw new Error(String(message));
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error(
      `${fallbackMessage}: il server ha restituito una risposta non valida. Riprova tra poco o contattaci.`
    );
  }

  return payload as T;
}
