// Kids Tracker calendar feed: Supabase Edge Function. Serves /functions/v1/feed/<link>.ics as text/calendar.
// Deploy with JWT checking off (calendar apps cannot send one; the link's hash is the only auth):
//   supabase functions deploy feed --no-verify-jwt        (supabase/config.toml also says so)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set by Supabase for every function. Never put them in the repo.
import { handle } from "./handler.js";

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Response | Promise<Response>): void };

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error("rpc failed");      // no body in the message: nothing from the database is logged
  return await r.json();
}

Deno.serve((req) => handle(req, { rpc, now: () => Date.now(), log: (o: unknown) => console.log(JSON.stringify(o)) }));
