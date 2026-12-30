// Cloudflare Pages Function — Pro plan API at /api/pro (same logic as worker.js).
// Secrets/bindings: GEMINI_API_KEY, ADMIN_KEY, PAY_* env vars, RA_KV binding.
import { handlePro } from "../../worker.js";
export const onRequest = ({ request, env }) => handlePro(request, env);
