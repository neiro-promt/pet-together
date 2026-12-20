import { DurableObject } from "cloudflare:workers";

interface RoomEnv {
  ROOM_SESSION_SECRET?: string;
  DB: D1Database;
}

interface RoomTicket {
  room_id: string;
  pet_id: string;
  pair_id: string;
  display_name: string;
  species_key: string | null;
  stage_key: string;
  total_points: number;
  exp: number;
  nonce: string;
}

interface Participant extends RoomTicket {
  joined_at: number;
  message_window_at: number;
  message_count: number;
  x: number;
  y: number;
  action: string;
}

const ACTIONS = new Set(["idle","wave","dance","sit","sleep","play","cheer"]);
const EMOTES = new Set(["hello","heart","laugh","sparkle","clap","wow","sad"]);

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function verifyTicket(ticket: string, secret: string): Promise<RoomTicket | null> {
  if (ticket.length > 3000) return null;
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify("HMAC", key, decodeBase64Url(parts[1]), new TextEncoder().encode(parts[0]));
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as RoomTicket;
    if (!claims || typeof claims.room_id !== "string" || typeof claims.pet_id !== "string" ||
        typeof claims.pair_id !== "string" || typeof claims.display_name !== "string" ||
        typeof claims.exp !== "number" || claims.exp <= Date.now() ||
        typeof claims.stage_key !== "string" || typeof claims.total_points !== "number" || claims.display_name.length > 40) return null;
    return claims;
  } catch {
    return null;
  }
}

function safeSend(socket: WebSocket, payload: unknown): void {
  try { socket.send(JSON.stringify(payload)); } catch { /* disconnected peer */ }
}

export class SocialRoomSession extends DurableObject<RoomEnv> {
  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if ((url.pathname === "/moderate/kick" || url.pathname === "/moderate/close") && request.method === "POST") {
      const expected = this.env.ROOM_SESSION_SECRET || "";
      const supplied = request.headers.get("x-room-session-secret") || "";
      if (expected.length < 32 || supplied !== expected) return new Response("Unauthorized", { status: 401 });
      let body: any = {};
      try { body = await request.json(); } catch { return new Response("Invalid JSON", { status: 400 }); }
      const roomId = url.searchParams.get("room_id") || "";
      if (!roomId || roomId.length > 100) return new Response("Invalid room", { status: 400 });
      if (url.pathname === "/moderate/kick" && (typeof body?.pet_id !== "string" || body.pet_id.length > 64)) return new Response("Invalid pet", { status: 400 });
      for (const socket of this.ctx.getWebSockets("room:" + roomId)) {
        const participant = socket.deserializeAttachment() as Participant | null;
        if (url.pathname === "/moderate/close" || participant?.pet_id === body.pet_id) {
          safeSend(socket, { type: "error", error: url.pathname === "/moderate/close" ? "room_closed" : "removed_by_room_host" });
          try { socket.close(4403, url.pathname === "/moderate/close" ? "room closed" : "removed by room host"); } catch { /* already closed */ }
        }
      }
      return new Response(null, { status: 204 });
    }
    if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket upgrade required", { status: 426 });
    }
    const secret = this.env.ROOM_SESSION_SECRET || "";
    if (secret.length < 32) return new Response("Realtime room service is not configured", { status: 503 });
    const claims = await verifyTicket(new URL(request.url).searchParams.get("ticket") || "", secret);
    if (!claims) return new Response("Invalid or expired room ticket", { status: 401 });

    // A signed ticket is short-lived, but membership or room status can change
    // between ticket issuance and the WebSocket upgrade. Re-check the live
    // authorization state before accepting the socket or broadcasting presence.
    const liveMembership = await this.env.DB.prepare(
      "SELECT 1 AS ok FROM social_room_members m JOIN social_rooms r ON r.id = m.room_id WHERE m.room_id = ? AND m.pet_id = ? AND m.pair_id = ? AND r.status = 'open' AND r.is_locked = 0"
    ).bind(claims.room_id,claims.pet_id,claims.pair_id).first();
    if (!liveMembership) return new Response("Room membership is no longer active", { status: 403 });

    const roomTag = "room:" + claims.room_id;
    const samePetSockets = this.ctx.getWebSockets(roomTag)
      .filter(socket => (socket.deserializeAttachment() as Participant | null)?.pet_id === claims.pet_id);
    if (samePetSockets.length >= 2) return new Response("Pet already has the maximum room connections", { status: 429 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const participant: Participant = {
      ...claims,
      joined_at: Date.now(),
      message_window_at: Date.now(),
      message_count: 0,
      x: 50,
      y: 78,
      action: "idle"
    };
    this.ctx.acceptWebSocket(server, [roomTag]);
    server.serializeAttachment(participant);

    await this.ctx.storage.setAlarm(Date.now() + 30000);
    const participants = (await this.activeRoomSockets(claims.room_id))
      .map(socket => socket.deserializeAttachment() as Participant)
      .filter(item => item && item.pet_id !== claims.pet_id);
    safeSend(server, { type: "snapshot", room_id: claims.room_id, participants: [...participants, participant].map(this.publicParticipant) });
    await this.broadcast(claims.room_id, {
      type: "presence", event: "joined", participant: this.publicParticipant(participant)
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const participant = socket.deserializeAttachment() as Participant | null;
    if (!participant) {
      safeSend(socket, { type: "error", error: "session_missing" });
      socket.close(4401, "session missing");
      return;
    }
    const membership = await this.env.DB.prepare(
      "SELECT 1 AS ok FROM social_room_members m JOIN social_rooms r ON r.id = m.room_id WHERE m.room_id = ? AND m.pet_id = ? AND r.status = 'open'"
    ).bind(participant.room_id,participant.pet_id).first();
    if (!membership) {
      safeSend(socket, { type: "error", error: "room_membership_revoked" });
      try { socket.close(4403,"room membership revoked"); } catch { /* already closed */ }
      return;
    }
    const now = Date.now();
    if (now - participant.message_window_at >= 5000) {
      participant.message_window_at = now;
      participant.message_count = 0;
    }
    participant.message_count += 1;
    socket.serializeAttachment(participant);
    const globalRateKey = "rate:" + participant.pet_id;
    const globalRate = await this.ctx.storage.get<{window_at:number;count:number}>(globalRateKey);
    const currentGlobalRate = !globalRate || now-globalRate.window_at>=5000
      ? {window_at:now,count:1}
      : {window_at:globalRate.window_at,count:globalRate.count+1};
    await this.ctx.storage.put(globalRateKey,currentGlobalRate);
    if (currentGlobalRate.count > 12 || participant.message_count > 12) {
      safeSend(socket, { type: "error", error: "rate_limited" });
      return;
    }

    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    const byteLength = typeof message === "string" ? new TextEncoder().encode(message).byteLength : message.byteLength;
    if (byteLength > 1024) {
      safeSend(socket, { type: "error", error: "message_too_large" });
      return;
    }
    let body: any;
    try { body = JSON.parse(raw); } catch {
      safeSend(socket, { type: "error", error: "invalid_message" });
      return;
    }

    if (body?.type !== "ping") {
      const muted = await this.env.DB.prepare("SELECT 1 AS muted FROM social_room_mutes WHERE room_id = ? AND muted_pet_id = ? AND expires_at > ?")
        .bind(participant.room_id,participant.pet_id,now).first();
      if (muted) {
        safeSend(socket, { type: "error", error: "room_muted" });
        return;
      }
    }

    let event: Record<string, unknown> | null = null;
    if (body?.type === "move") {
      const x = Number(body.x);
      const y = Number(body.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 5 || x > 95 || y < 45 || y > 88) {
        safeSend(socket, { type: "error", error: "invalid_position" });
        return;
      }
      participant.x = Math.round(x);
      participant.y = Math.round(y);
      participant.action = "idle";
      event = { type: "move", pet_id: participant.pet_id, x: participant.x, y: participant.y, action: participant.action };
    } else if (body?.type === "action" && typeof body.action === "string" && ACTIONS.has(body.action)) {
      participant.action = body.action;
      event = { type: "action", pet_id: participant.pet_id, action: participant.action };
    } else if (body?.type === "emote" && typeof body.emote === "string" && EMOTES.has(body.emote)) {
      event = { type: "emote", pet_id: participant.pet_id, emote: body.emote };
    } else if (body?.type === "ping") {
      safeSend(socket, { type: "pong", at: now });
      return;
    } else {
      safeSend(socket, { type: "error", error: "unsupported_event" });
      return;
    }

    socket.serializeAttachment(participant);
    await this.broadcast(participant.room_id, event);
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    const participant = socket.deserializeAttachment() as Participant | null;
    if (participant) {
      const samePetStillConnected = this.ctx.getWebSockets("room:" + participant.room_id)
        .some(peer => peer !== socket && (peer.deserializeAttachment() as Participant | null)?.pet_id === participant.pet_id);
      if (!samePetStillConnected) {
        await this.broadcast(participant.room_id, {
          type: "presence", event: "left", pet_id: participant.pet_id
        }, socket);
      }
    }
    if (code >= 1000 && code < 5000 && ![1004,1005,1006,1015].includes(code)) {
      try { socket.close(code, reason); } catch { /* already closed */ }
    } else {
      try { socket.close(); } catch { /* already closed */ }
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    try { socket.close(1011, "socket error"); } catch { /* already closed */ }
  }

  private publicParticipant(participant: Participant): Record<string, unknown> {
    return {
      pet_id: participant.pet_id,
      display_name: participant.display_name,
      species_key: participant.species_key,
      stage_key: participant.stage_key,
      total_points: participant.total_points,
      x: participant.x,
      y: participant.y,
      action: participant.action
    };
  }

  // Re-check live D1 membership before every broadcast. This prevents a pet
  // removed by a block, room leave, or room closure from receiving later events.
  private async activeRoomSockets(roomId: string): Promise<WebSocket[]> {
    const sockets = this.ctx.getWebSockets("room:" + roomId);
    const attached = sockets.map(socket => ({
      socket,
      participant: socket.deserializeAttachment() as Participant | null
    })).filter(entry => entry.participant && entry.participant.room_id === roomId);
    if (!attached.length) return [];

    const petIds = [...new Set(attached.map(entry => entry.participant!.pet_id))];
    const placeholders = petIds.map(() => "?").join(",");
    const activeRows = await this.env.DB.prepare(
      `SELECT m.pet_id FROM social_room_members m
       JOIN social_rooms r ON r.id = m.room_id
       WHERE m.room_id = ? AND r.status = 'open' AND m.pet_id IN (${placeholders})`
    ).bind(roomId, ...petIds).all<{pet_id:string}>();
    const active = new Set(activeRows.results.map(row => row.pet_id));
    const valid: WebSocket[] = [];
    for (const entry of attached) {
      if (active.has(entry.participant!.pet_id)) {
        valid.push(entry.socket);
      } else {
        safeSend(entry.socket, { type: "error", error: "room_membership_revoked" });
        try { entry.socket.close(4403, "room membership revoked"); } catch { /* already closed */ }
      }
    }
    return valid;
  }

  // A quiet room still needs to revoke stale sockets. The alarm wakes the
  // hibernating Durable Object periodically without pinning it in memory.
  async alarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    const participant = sockets.length
      ? sockets[0].deserializeAttachment() as Participant | null
      : null;
    if (!participant?.room_id) return;
    await this.activeRoomSockets(participant.room_id);
    if (this.ctx.getWebSockets("room:" + participant.room_id).length) {
      await this.ctx.storage.setAlarm(Date.now() + 30000);
    }
  }

  private async broadcast(roomId: string, payload: unknown, except?: WebSocket): Promise<void> {
    const sockets = await this.activeRoomSockets(roomId);
    for (const socket of sockets) {
      if (socket === except) continue;
      safeSend(socket, payload);
    }
  }
}
