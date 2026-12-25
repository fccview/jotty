import type { SessionStamp } from "./app/_utils/session-age";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (!globalThis.__jottyPendingMfaEvicted) {
      globalThis.__jottyPendingMfaEvicted = true;
      try {
        const { evictPendingMfa } = await import("./app/_server/actions/session/store");
        await evictPendingMfa();
      } catch (err) {
        console.error("[sessions] pending MFA eviction failed:", err);
      }
    }

    const isDev = process.env.NODE_ENV !== "production";

    if (isDev) {
      const { WebSocketServer } = await import("ws");
      const http = await import("http");
      const fs = await import("fs");
      const path = await import("path");
      const crypto = await import("crypto");
      const { DEV_WS_PORT } = await import("./app/_consts/websocket");

      const WS_PORT = parseInt(process.env.WS_PORT || String(DEV_WS_PORT), 10);

      if (globalThis.__jottyWsStarted) return;
      globalThis.__jottyWsStarted = true;
      const sessionsFilePath = path.join(
        process.cwd(),
        "data",
        "users",
        "sessions.json",
      );

      const readSessions = (): Record<string, string> => {
        try {
          const content = fs.readFileSync(sessionsFilePath, "utf-8");
          return Object.assign(Object.create(null), JSON.parse(content));
        } catch {
          return {};
        }
      };

      const sessionDataFilePath = path.join(
        process.cwd(),
        "data",
        "users",
        "session-data.json",
      );

      const readSessionMeta = (): Record<string, SessionStamp> => {
        try {
          const content = fs.readFileSync(sessionDataFilePath, "utf-8");
          return Object.assign(Object.create(null), JSON.parse(content));
        } catch {
          return {};
        }
      };

      const { isSessionRefused } = await import("./app/_utils/session-age");

      const wsUser = (sessionId?: string): string | null => {
        if (!sessionId) return null;
        const username = readSessions()[sessionId];
        if (!username) return null;
        if (isSessionRefused(readSessionMeta()[sessionId])) return null;
        return username;
      };

      const parseCookies = (
        cookieHeader: string | undefined,
      ): Record<string, string> => {
        const cookies: Record<string, string> = {};
        if (!cookieHeader) return cookies;
        cookieHeader.split(";").forEach((pair) => {
          const idx = pair.indexOf("=");
          if (idx < 0) return;
          cookies[pair.substring(0, idx).trim()] = pair
            .substring(idx + 1)
            .trim();
        });
        return cookies;
      };

      const connectedClients = new Map<
        import("ws").WebSocket,
        { connectionId: string; username: string }
      >();

      const wss = new WebSocketServer({ noServer: true });
      const devServer = http.createServer();
      devServer.on("upgrade", (req, socket, head) => {
        if (!req.url?.startsWith("/_live/")) {
          wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
          return;
        }
        const sessionId = parseCookies(req.headers.cookie)["session"];
        const username = wsUser(sessionId);
        if (!username || !globalThis.__jottyLiveUpgrade) {
          socket.destroy();
          return;
        }
        globalThis.__jottyLiveUpgrade(req, socket, head, username, sessionId);
      });
      devServer.listen(WS_PORT, "0.0.0.0");

      wss.on("connection", (ws, req) => {
        const username = wsUser(parseCookies(req.headers.cookie)["session"]);

        if (!username) {
          ws.close(1008, "Unauthorized");
          return;
        }

        const connectionId = crypto.randomUUID();
        connectedClients.set(ws, { connectionId, username });

        ws.send(JSON.stringify({ type: "connected", connectionId }));

        (ws as any).isAlive = true;
        ws.on("pong", () => {
          (ws as any).isAlive = true;
        });
        ws.on("close", () => {
          connectedClients.delete(ws);
        });
      });

      const heartbeat = setInterval(() => {
        wss.clients.forEach((ws) => {
          if (!(ws as any).isAlive) {
            connectedClients.delete(ws);
            ws.terminate();
            return;
          }
          (ws as any).isAlive = false;
          ws.ping();
        });
      }, 30000);

      setInterval(() => {
        connectedClients.forEach((_, ws) => {
          if (ws.readyState >= 2) connectedClients.delete(ws);
        });
      }, 60000);

      wss.on("close", () => clearInterval(heartbeat));

      const { reachesUser } = await import("./app/_utils/ws-audience");

      globalThis.__jottyBroadcast = (event) => {
        const payload = JSON.stringify(event);
        wss.clients.forEach((client) => {
          if (client.readyState !== 1) return;
          if (!reachesUser(event, connectedClients.get(client)?.username)) return;
          client.send(payload);
        });
      };

      globalThis.__jottyHasConnectedClients = () => connectedClients.size > 0;

      console.log(`> WebSocket dev server running on ws://0.0.0.0:${WS_PORT}`);
    }

    import("./app/_server/actions/live/room")
      .then(({ liveUpgrade, liveRecheck }) => {
        globalThis.__jottyLiveUpgrade = liveUpgrade;
        globalThis.__jottyLiveRecheck = liveRecheck;
      })
      .catch((err) => console.error("[live] runtime failed to start:", err));

    if (!globalThis.__jottyRelationsStarted) {
      globalThis.__jottyRelationsStarted = true;
      import("./app/_server/actions/relations/night-shift")
        .then(({ reconcileRelations }) => reconcileRelations())
        .then(() => import("./app/_server/actions/relations/watcher"))
        .then(({ watchRelations }) => watchRelations())
        .catch((err) => console.error("[relations] startup reconcile failed:", err));
    }

    const DAILY_INTERVAL = 24 * 60 * 60 * 1000;

    if (!globalThis.__jottyHeldNamesStarted) {
      globalThis.__jottyHeldNamesStarted = true;
      const settle = () =>
        import("./app/_server/actions/users/name-holds")
          .then(({ settleHolds }) => settleHolds())
          .catch((err) => console.error("[held names] cleanup failed:", err));
      void settle();
      setInterval(settle, DAILY_INTERVAL);
    }

    if (!globalThis.__jottyExportSweepStarted) {
      globalThis.__jottyExportSweepStarted = true;
      const sweep = () =>
        import("./app/_server/actions/export/sweeper")
          .then(({ sweepExports }) => sweepExports())
          .catch((err) => console.error("[exports] sweep failed:", err));
      void sweep();
      setInterval(sweep, DAILY_INTERVAL);
    }

    if (globalThis.__jottyReminderScanStarted) return;
    globalThis.__jottyReminderScanStarted = true;

    const REMINDER_SCAN_INTERVAL = 60_000;
    setInterval(async () => {
      if (!globalThis.__jottyHasConnectedClients?.()) return;
      try {
        const { scanReminders } = await import(
          "./app/_server/actions/reminders/scanner"
        );
        await scanReminders();
      } catch (err) {
        console.error("[reminders] scan failed:", err);
      }
    }, REMINDER_SCAN_INTERVAL);
  }
}
