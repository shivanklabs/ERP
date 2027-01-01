import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type session from 'express-session';
import { WebSocketServer, WebSocket } from 'ws';
import type { SocketRegistryAdapter } from '../../../../shared/auth/backend/cacheAdapter.js';
import { User } from '../../../shivank-admin/database/models/User.js';

export type CommWsEvent =
  | { event: 'connected'; userId: string; timestamp: string }
  | { event: 'thread:created'; threadId: string; threadCode: string; subject: string; status: string; targetCell: string; timestamp: string }
  | { event: 'message:created'; threadId: string; message: Record<string, unknown>; timestamp: string }
  | { event: 'thread:status'; threadId: string; status: string; resolutionNote: string; updatedBy: string; timestamp: string }
  | {
      event: 'communicator:ping';
      pingId: string;
      fromUserId: string;
      fromName: string;
      fromRole: string;
      location: string;
      reason: string;
      urgency: 'NORMAL' | 'URGENT';
      timestamp: string;
    }
  | {
      event: 'group:created';
      groupId: string;
      groupCode: string;
      groupType?: 'STUDENT_CHAT' | 'FACULTY_OFFICIAL';
      name: string;
      timestamp: string;
    }
  | {
      event: 'group:message';
      groupId: string;
      message: Record<string, unknown>;
      timestamp: string;
    }
  | {
      event: 'broadcast:pending';
      broadcastId: string;
      broadcastCode: string;
      title: string;
      category: string;
      timestamp: string;
    }
  | {
      event: 'broadcast:published';
      broadcastId: string;
      broadcastCode: string;
      title: string;
      category: string;
      priority: string;
      timestamp: string;
    }
  | {
      event: 'broadcast:recalled';
      broadcastId: string;
      broadcastCode: string;
      reason?: string;
      timestamp: string;
    }
  | {
      event: 'message:recalled';
      threadId: string;
      messageId: string;
      timestamp: string;
    }
  | {
      event: 'group:message_recalled';
      groupId: string;
      messageId: string;
      timestamp: string;
    }
  | {
      event: 'attendance:scan';
      sessionId: string;
      presentCount: number;
      flaggedCount: number;
      enrolledCount: number;
      latestRecord: {
        studentId: string;
        rollNumber: string;
        studentName: string;
        status: string;
        flags: string[];
        distanceMeters: number | null;
      };
      timestamp: string;
    }
  | {
      event: 'attendance:locked';
      sessionId: string;
      spotCheckStudentIds: string[];
      timestamp: string;
    }
  | {
      event: 'attendance:override';
      sessionId: string;
      recordId: string;
      studentId: string;
      status: string;
      timestamp: string;
    }
  | { event: 'pong'; timestamp: string };

interface AuthedSocket extends WebSocket {
  userId: string;
  isAlive: boolean;
}

const clientsByUser = new Map<string, Set<AuthedSocket>>();
/**
 * Purpose: Adapter encapsulating process-local WebSocket client lookup so a Redis pub/sub adapter can be swapped in later without changing callers.
 */
const defaultSocketRegistry: SocketRegistryAdapter<AuthedSocket> = {
  add(userId, socket) {
    let set = clientsByUser.get(userId);
    if (!set) {
      set = new Set<AuthedSocket>();
      clientsByUser.set(userId, set);
    }
    set.add(socket);
  },
  remove(userId, socket) {
    const set = clientsByUser.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) clientsByUser.delete(userId);
  },
  getSockets(userId) {
    return clientsByUser.get(userId);
  },
  entries() {
    return clientsByUser.entries();
  },
  clear() {
    clientsByUser.clear();
  },
};
let activeSocketRegistry: SocketRegistryAdapter<AuthedSocket> = defaultSocketRegistry;
let activeWss: WebSocketServer | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;

/**
 * Purpose: Parse cookies from a raw HTTP upgrade request header.
 * Inputs: Raw Cookie header string.
 * Outputs: Record mapping cookie names to decoded string values.
 * Side Effects: None.
 */
function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

/**
 * Purpose: Unsign an express-session signed cookie using HMAC-SHA256 and constant-time comparison.
 * Inputs: Raw cookie value and SESSION_SECRET.
 * Outputs: Unsigned session ID string, or null if invalid/tampered.
 * Side Effects: None.
 */
function unsignSessionCookie(rawValue: string | undefined, secret: string): string | null {
  if (!rawValue || !rawValue.startsWith('s:')) return null;
  const payload = rawValue.slice(2);
  const dotIdx = payload.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const sid = payload.slice(0, dotIdx);
  const providedSig = payload.slice(dotIdx + 1);
  const expectedSig = createHmac('sha256', secret)
    .update(sid)
    .digest('base64')
    .replace(/=+$/, '');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return sid;
}

/**
 * Purpose: Register an authenticated WebSocket connection in the user-keyed socket map.
 * Inputs: userId string and AuthedSocket instance.
 * Outputs: None.
 * Side Effects: Mutates clientsByUser map.
 */
function registerSocket(userId: string, ws: AuthedSocket): void {
  activeSocketRegistry.add(userId, ws);
}

/**
 * Purpose: Remove a closed WebSocket connection from the user-keyed socket map to avoid memory leaks.
 * Inputs: userId string and AuthedSocket instance.
 * Outputs: None.
 * Side Effects: Mutates clientsByUser map.
 */
function unregisterSocket(userId: string, ws: AuthedSocket): void {
  activeSocketRegistry.remove(userId, ws);
}

/**
 * Purpose: Safely push a structured JSON event only to the explicitly authorized recipient user IDs.
 * Inputs: Array of recipient userId strings and CommWsEvent payload.
 * Outputs: Count of sockets the event was delivered to.
 * Side Effects: Sends WebSocket frames over open connections.
 */
export function emitToUsers(userIds: string[], payload: CommWsEvent): number {
  const serialized = JSON.stringify(payload);
  const unique = new Set(userIds);
  let delivered = 0;
  for (const userId of unique) {
    const sockets = clientsByUser.get(userId);
    if (!sockets) continue;
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(serialized);
        delivered += 1;
      }
    }
  }
  return delivered;
}

/**
 * Purpose: Force-close all active WebSocket connections belonging to a user (e.g. on logout, password reset, or account deactivation).
 * Inputs: userId string and optional close reason message.
 * Outputs: Number of open sockets terminated.
 * Side Effects: Closes matching sockets with code 4001 and removes them from the socket registry.
 */
export function disconnectUserSockets(userId: string, reason = 'Session revoked'): number {
  const sockets = activeSocketRegistry.getSockets(userId);
  if (!sockets || sockets.size === 0) return 0;
  let closed = 0;
  for (const socket of Array.from(sockets)) {
    activeSocketRegistry.remove(userId, socket);
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close(4001, reason.slice(0, 120));
      closed += 1;
    }
  }
  return closed;
}

/**
 * Purpose: Report count of live connected users and sockets for diagnostics.
 * Inputs: None.
 * Outputs: Object with connectedUsers and connectedSockets counts.
 * Side Effects: None.
 */
export function getWsStats(): { connectedUsers: number; connectedSockets: number } {
  let connectedSockets = 0;
  for (const set of clientsByUser.values()) {
    connectedSockets += set.size;
  }
  return { connectedUsers: clientsByUser.size, connectedSockets };
}

/**
 * Purpose: Attach a low-latency, session-authenticated WebSocket server on /api/comm/ws to the shared HTTP server.
 * Inputs: HttpServer instance, express-session store, SESSION_SECRET, and allowed CORS origins.
 * Outputs: WebSocketServer instance.
 * Side Effects: Registers upgrade listener, heartbeat interval, and socket lifecycle handlers.
 */
export function attachCommunicationWs(options: {
  server: HttpServer;
  store: session.Store;
  sessionSecret: string;
  allowedOrigins: string[];
}): WebSocketServer {
  const { server, store, sessionSecret, allowedOrigins } = options;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
    perMessageDeflate: false, // Disabled to keep CPU overhead minimal and prevent latency spikes on high message throughput.
  });
  activeWss = wss;

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath !== '/api/comm/ws') return;

    const origin = req.headers.origin?.replace(/\/+$/, '');
    if (origin && !allowedOrigins.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = unsignSessionCookie(cookies['college_erp.sid'], sessionSecret);
    if (!sid) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    store.get(sid, async (err, sess) => {
      try {
        const userId = sess && typeof sess === 'object' && 'userId' in sess ? String(sess.userId ?? '') : '';
        if (err || !userId) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        const activeUser = await User.findOne({ _id: userId, status: 'active', deletedAt: null })
          .select('_id mustChangePassword')
          .lean();
        if (!activeUser || activeUser.mustChangePassword) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          const authed = ws as AuthedSocket;
          authed.userId = String(activeUser._id);
          authed.isAlive = true;
          wss.emit('connection', authed, req);
        });
      } catch {
        socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
        socket.destroy();
      }
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    const authed = ws as AuthedSocket;
    registerSocket(authed.userId, authed);

    authed.send(
      JSON.stringify({
        event: 'connected',
        userId: authed.userId,
        timestamp: new Date().toISOString(),
      } satisfies CommWsEvent),
    );

    authed.on('pong', () => {
      authed.isAlive = true;
    });

    authed.on('message', (data) => {
      // Only lightweight keep-alive pings are accepted over WS; all mutations go through CSRF-protected REST.
      try {
        const parsed = JSON.parse(String(data)) as { type?: string };
        if (parsed.type === 'ping' && authed.readyState === WebSocket.OPEN) {
          authed.isAlive = true;
          authed.send(
            JSON.stringify({ event: 'pong', timestamp: new Date().toISOString() } satisfies CommWsEvent),
          );
        }
      } catch {
        // Ignore malformed client frames.
      }
    });

    authed.on('close', () => {
      unregisterSocket(authed.userId, authed);
    });

    authed.on('error', () => {
      unregisterSocket(authed.userId, authed);
    });
  });

  heartbeatTimer = setInterval(() => {
    for (const sockets of clientsByUser.values()) {
      for (const authed of sockets) {
        if (!authed.isAlive) {
          unregisterSocket(authed.userId, authed);
          authed.terminate();
          continue;
        }
        authed.isAlive = false;
        authed.ping();
      }
    }
  }, 25_000);
  heartbeatTimer.unref?.();

  return wss;
}

/**
 * Purpose: Gracefully close active WebSocket server and clear heartbeat timer on shutdown.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Clears interval timer, terminates sockets, and empties client map.
 */
export function closeCommunicationWs(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  for (const sockets of clientsByUser.values()) {
    for (const socket of sockets) {
      socket.terminate();
    }
  }
  clientsByUser.clear();
  activeWss?.close();
  activeWss = null;
}
