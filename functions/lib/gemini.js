// Cliente mínimo de la API de Gemini (generateContent con herramientas).
// Se usa el alias "flash-latest" para no quedar pegado a un modelo que Google retire; si falla, el de respaldo.

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const MODELOS = ['gemini-flash-latest', 'gemini-2.5-flash'];
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export class ErrorIA extends Error {
  constructor(mensaje, estado) { super(mensaje); this.estado = estado ?? null; }
}

// generar({ system, contents, tools }) → { parts, modelo }
//   contents: [{ role: 'user'|'model', parts: [...] }]
//   tools: declaraciones de funciones (formato de Gemini)
export function crearGemini({ clave, modelos = MODELOS, fetchFn = fetch, pausa = esperar }) {
  if (!clave) throw new ErrorIA('Falta la clave de Gemini (GEMINI_API_KEY).');
  return {
    async generar({ system, contents, tools }) {
      const cuerpo = JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        tools: tools?.length ? [{ functionDeclarations: tools }] : undefined,
        toolConfig: tools?.length ? { functionCallingConfig: { mode: 'AUTO' } } : undefined,
      });
      let ultimo = null;
      for (const modelo of modelos) {
        for (let intento = 0; intento < 3; intento++) {
          let r, j;
          try {
            r = await fetchFn(`${BASE}/${modelo}:generateContent`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
              body: cuerpo,
              signal: AbortSignal.timeout(45000),
            });
            j = await r.json().catch(() => ({}));
          } catch (e) {
            ultimo = new ErrorIA(`No se pudo conectar con Gemini: ${e.message}`);
            await pausa(1500 * (intento + 1));
            continue;
          }
          if (r.ok) {
            const cand = j.candidates?.[0];
            const parts = cand?.content?.parts;
            if (parts?.length) return { parts, modelo };
            ultimo = new ErrorIA(`Gemini no respondió nada (${cand?.finishReason || j.promptFeedback?.blockReason || 'sin motivo'})`, 200);
            if (intento === 0) continue; // a veces sale vacío una vez: se reintenta
            break;
          }
          ultimo = new ErrorIA(`Gemini ${r.status}: ${j.error?.message || 'error'}`, r.status);
          if (r.status === 429 || r.status >= 500) { await pausa(2000 * (intento + 1)); continue; }
          break; // 400/403/404: probar con el otro modelo
        }
      }
      throw ultimo || new ErrorIA('Gemini no respondió');
    },
  };
}

// Del turno del modelo: texto (sin "pensamientos") y llamadas a herramientas.
export function leerTurno(parts) {
  const texto = (parts || []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
  const llamadas = (parts || []).filter((p) => p.functionCall).map((p) => p.functionCall);
  return { texto, llamadas };
}
