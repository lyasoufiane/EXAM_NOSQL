export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

interface ApiRequestOptions extends RequestInit {
  retries?: number;
  timeoutMs?: number;
}

const TRANSIENT_STATUS_CODES = new Set([502, 503, 504]);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export async function apiRequest<T>(
  url: string,
  options: ApiRequestOptions = {}
): Promise<ApiResponse<T>> {
  const { retries = 2, timeoutMs = 15000, headers, ...fetchInit } = options;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timerId = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...fetchInit,
        headers,
        signal: controller.signal,
      });
      window.clearTimeout(timerId);

      const rawText = await response.text();
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }

      if (!response.ok) {
        if (TRANSIENT_STATUS_CODES.has(response.status) && attempt < retries) {
          await delay(350 * (attempt + 1));
          continue;
        }

        const serverError =
          parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
            ? parsed.error
            : `Erreur serveur (HTTP ${response.status}). Veuillez réessayer.`;

        return {
          ok: false,
          status: response.status,
          data: (parsed as T | null) ?? null,
          error: serverError,
        };
      }

      if (parsed === null && rawText.trim().length > 0) {
        if (attempt < retries) {
          await delay(350 * (attempt + 1));
          continue;
        }
        return {
          ok: false,
          status: response.status,
          data: null,
          error: 'Réponse invalide reçue du serveur d’examen.',
        };
      }

      return {
        ok: true,
        status: response.status,
        data: parsed as T,
        error: null,
      };
    } catch (err) {
      window.clearTimeout(timerId);
      const isAbort = err instanceof DOMException && err.name === 'AbortError';

      if (attempt < retries) {
        await delay(350 * (attempt + 1));
        continue;
      }

      return {
        ok: false,
        status: 0,
        data: null,
        error: isAbort
          ? 'Délai d’attente dépassé lors de la connexion au serveur d’examen.'
          : 'Impossible de joindre le serveur d’examen. Vérifiez votre connexion et réessayez.',
      };
    }
  }

  return {
    ok: false,
    status: 0,
    data: null,
    error: 'Impossible de joindre le serveur d’examen.',
  };
}
