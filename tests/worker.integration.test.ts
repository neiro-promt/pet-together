import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BOT_TOKEN = "synthetic-test-bot-token";
const WEBHOOK_SECRET = "synthetic-test-webhook-secret";
const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function signInitData(userId: number): Promise<string> {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: `test-${userId}`,
    user: JSON.stringify({ id: userId, first_name: "Test" })
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = await crypto.subtle.importKey(
    "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const secret = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(BOT_TOKEN));
  const signingKey = await crypto.subtle.importKey(
    "raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const hash = toHex(await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString)));
  params.set("hash", hash);
  return params.toString();
}

async function api(userId: number, path: string, method = "GET", body?: unknown) {
  const initData = await signInitData(userId);
  const response = await exports.default.fetch(new Request(`https://pet-together.test${path}`, {
    method,
    headers: {
      "X-Telegram-Init-Data": initData,
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  }));
  return { response, data: await response.json() as any };
}

async function webhook(updateId: number, messageId: number, userId: number, chatId: number, text: string) {
  const response = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET
    },
    body: JSON.stringify({
      update_id: updateId,
      message: {
        message_id: messageId,
        from: { id: userId, is_bot: false },
        chat: { id: chatId, type: "supergroup" },
        text
      }
    })
  }));
  return { response, data: await response.json() as any };
}

async function createLinkedPair(userA: number, userB: number, chatId: number) {
  const created = await api(userA, "/api/pair/create", "POST", {});
  expect(created.response.status).toBe(201);
  const invite = await api(userA, "/api/pair/invite", "POST", {});
  expect(invite.response.status).toBe(201);
  const joined = await api(userB, "/api/pair/join", "POST", { token: invite.data.invite_token });
  expect(joined.response.status).toBe(200);

  expect((await api(userA, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);
  expect((await api(userB, "/api/pair/consent", "POST", { consent: true })).response.status).toBe(200);

  const firstLink = await webhook(chatId * -10 - 1, 1, userA, chatId, "/link");
  expect(firstLink.data.link_status).toBe("waiting_for_partner_confirmation");
  const secondLink = await webhook(chatId * -10 - 2, 2, userB, chatId, "/link");
  expect(secondLink.data.link_status).toBe("linked");
  return created.data.pair_id as string;
}

describe("Pet Together Worker + local D1 integration", () => {
  it("authenticates Telegram Mini App sessions and creates a pair", async () => {
    const userId = 710000001;
    const created = await api(userId, "/api/pair/create", "POST", {});
    expect(created.response.status).toBe(201);
    expect(created.data.status).toBe("forming");

    const me = await api(userId, "/api/pair/me");
    expect(me.response.status).toBe(200);
    expect(me.data.has_pair).toBe(true);
    expect(me.data.member_count).toBe(1);

    const duplicate = await api(userId, "/api/pair/create", "POST", {});
    expect(duplicate.response.status).toBe(409);
  });

  it("rejects invalid Telegram sessions and invalid webhook secrets", async () => {
    const unauthenticated = await exports.default.fetch(new Request("https://pet-together.test/api/pair/me"));
    expect(unauthenticated.status).toBe(401);

    const rejectedWebhook = await exports.default.fetch(new Request("https://pet-together.test/telegram/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: 1, message: {} })
    }));
    expect(rejectedWebhook.status).toBe(403);
  });

  it("runs invite, consent, group linking, egg confirmation, activity and hatch reveal", async () => {
    const userA = 710000101;
    const userB = 710000102;
    const chatId = -100710000101;
    const pairId = await createLinkedPair(userA, userB, chatId);

    const proposed = await api(userA, "/api/pair/egg-selection", "POST", { egg_id: "egg_04" });
    expect(proposed.response.status).toBe(201);
    const selfConfirm = await api(userA, "/api/pair/egg-selection/confirm", "POST", {
      selection_id: proposed.data.selection_id
    });
    expect(selfConfirm.response.status).toBe(403);

    const confirmed = await api(userB, "/api/pair/egg-selection/confirm", "POST", {
      selection_id: proposed.data.selection_id
    });
    expect(confirmed.response.status).toBe(200);
    expect(confirmed.data.pet_created).toBe(true);

    const beforeHatch = await api(userA, "/api/pair/pet/reveal");
    expect(beforeHatch.response.status).toBe(403);
    const progressBeforeHatch = await api(userA, "/api/pair/progress");
    expect(JSON.stringify(progressBeforeHatch.data)).not.toContain("fire_dragon");

    for (let index = 0; index < 10; index++) {
      const result = await webhook(710001000 + index, 710001000 + index, userA, chatId, `activity ${index}`);
      expect(result.response.status).toBe(200);
      expect(result.data.counted).toBe(true);
    }

    const replay = await webhook(710001009, 710001009, userA, chatId, "duplicate replay");
    expect(replay.response.status).toBe(200);
    expect(replay.data.counted).toBe(false);

    const daily = await env.DB.prepare(
      "SELECT counted_messages, points_awarded FROM daily_progress WHERE pair_id = ?"
    ).bind(pairId).first<{ counted_messages: number; points_awarded: number }>();
    expect(daily?.counted_messages).toBe(10);
    expect(daily?.points_awarded).toBe(1);

    await env.DB.prepare(
      "UPDATE pets SET total_points = 3000, stage_key = 'baby', hatched_at = ? WHERE pair_id = ?"
    ).bind(Date.now(), pairId).run();
    const revealed = await api(userA, "/api/pair/pet/reveal");
    expect(revealed.response.status).toBe(200);
    expect(revealed.data.species_key).toBe("fire_dragon");
  });
});
