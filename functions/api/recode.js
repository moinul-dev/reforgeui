// Cloudflare Pages Function — same logic as worker.js, served at /api/recode
// on the Pages domain so the frontend needs no separate Worker URL.
// Secret: GEMINI_API_KEY in Pages project Settings > Variables and Secrets.
import { handleRecode } from "../../worker.js";
export const onRequest = ({ request, env }) => handleRecode(request, env);
