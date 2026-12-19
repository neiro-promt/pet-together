interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  APP_ENV?: string;
  PLUS_MONTHLY_STARS?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: ArrayBuffer | string, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? new TextEncoder().encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
}

async function verifyTelegramInitData(initData: string, botToken: string): Promise<{ id: string } | null> {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!receivedHash || !Number.isFinite(authDate)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 60 || now - authDate > 86400) return null;

  params.delete("hash");
  params.delete("signature");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = await hmac("WebAppData", botToken);
  const calculatedHash = hex(await hmac(secretKey, dataCheckString));
  if (calculatedHash.length !== receivedHash.length) return null;
  const a = new TextEncoder().encode(calculatedHash);
  const b = new TextEncoder().encode(receivedHash);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  if (mismatch !== 0) return null;

  try {
    const user = JSON.parse(params.get("user") || "null");
    if (!user || (typeof user.id !== "number" && typeof user.id !== "string")) return null;
    return { id: String(user.id) };
  } catch {
    return null;
  }
}

async function authenticate(request: Request, env: Env) {
  const initData = request.headers.get("X-Telegram-Init-Data") || "";
  return verifyTelegramInitData(initData, env.TELEGRAM_BOT_TOKEN);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "https://web.telegram.org",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, x-telegram-init-data",
          "vary": "Origin"
        }
      });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "pet-together-api", environment: env.APP_ENV || "unknown" });
    }

    if (url.pathname.startsWith("/api/")) {
      const user = await authenticate(request, env);
      if (!user) return json({ error: "unauthorized", message: "Telegram session is missing, invalid, or expired." }, 401);

      if (url.pathname === "/api/eggs" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT egg_id, display_name, description, visual_asset_key, sort_order FROM egg_catalog_public WHERE is_available = 1 ORDER BY sort_order"
        ).all();
        return json({ eggs: result.results });
      }

      if (url.pathname === "/api/shop" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT item_id, category, rarity, title, description, price_stars, plus_only FROM shop_catalog WHERE is_available = 1 ORDER BY category, price_stars"
        ).all();
        return json({ items: result.results });
      }

      if (url.pathname === "/api/config" && request.method === "GET") {
        return json({
          progression: {
            firstPetTarget: 54000,
            freeDailyMessageCap: 1000,
            plusDailyMessageCap: 1500,
            freeDailyPointCap: 100,
            plusDailyPointCap: 150,
            pointsPerMessages: 10,
            hatchAt: 3000
          },
          plus: {
            monthlyStars: Number(env.PLUS_MONTHLY_STARS || "150"),
            scope: "pair",
            benefits: [
              "up to 150 progress points per active day",
              "exclusive accessories and room themes",
              "extra quests and extended statistics",
              "one monthly cosmetic gift"
            ]
          }
        });
      }
    }

    return json({ error: "not_found" }, 404);
  }
};
