const path = require("path");
const { createServer } = require("http");
const { parse } = require("url");
const fs = require("fs");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const { createBodyBouncer } = require("./body-bouncer");
const { stampConnection } = require("./connection-stamp");

const dir = path.join(__dirname);
const nextDir = path.join(dir, ".next");

process.env.NODE_ENV = "production";
process.chdir(dir);

const currentPort = parseInt(process.env.PORT, 10) || 3000;
const hostname = process.env.HOSTNAME || "0.0.0.0";

const wildcardHosts = new Set(["0.0.0.0", "::"]);

const selfHost = () => {
  if (wildcardHosts.has(hostname)) return "127.0.0.1";
  return hostname.includes(":") ? `[${hostname}]` : hostname;
};

process.env.__NEXT_PRIVATE_ORIGIN ||= `http://${selfHost()}:${currentPort}`;

let keepAliveTimeout = parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10);
if (
  Number.isNaN(keepAliveTimeout) ||
  !Number.isFinite(keepAliveTimeout) ||
  keepAliveTimeout < 0
) {
  keepAliveTimeout = undefined;
}

const sessionsFilePath = path.join(dir, "data", "users", "sessions.json");
const sessionDataFilePath = path.join(
  dir,
  "data",
  "users",
  "session-data.json"
);

function readSessions() {
  try {
    const content = fs.readFileSync(sessionsFilePath, "utf-8");
    return Object.assign(Object.create(null), JSON.parse(content));
  } catch {
    return {};
  }
}

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readSessionData() {
  try {
    const content = fs.readFileSync(sessionDataFilePath, "utf-8");
    return Object.assign(Object.create(null), JSON.parse(content));
  } catch {
    return {};
  }
}

const lastSeen = (meta) => {
  const active = Date.parse(meta?.lastActivity ?? "");
  return Number.isFinite(active) ? active : Date.parse(meta?.createdAt ?? "");
};

const isSessionRefused = (meta) => {
  if (meta?.loginType === "pending-mfa") return true;
  const seen = lastSeen(meta);
  return Number.isFinite(seen) && Date.now() - seen > SESSION_MAX_AGE_MS;
};

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx < 0) return;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    cookies[key] = val;
  });
  return cookies;
}

const isEnvEnabled = (value) => {
  const lower = (value || "").trim().toLowerCase();
  return !!lower && lower !== "no" && lower !== "false" && lower !== "0";
};

function sessionIdOf(req) {
  const cookies = parseCookies(req.headers.cookie);
  return isEnvEnabled(process.env.HTTPS)
    ? cookies["__Host-session"]
    : cookies["session"];
}

function authenticateWs(req) {
  const sessionId = sessionIdOf(req);

  if (!sessionId) return null;

  const sessions = readSessions();
  const username = sessions[sessionId];

  if (!username) return null;

  if (isSessionRefused(readSessionData()[sessionId])) return null;

  return username;
}

const usersFilePath = path.join(dir, "data", "users", "users.json");

const readUsers = () => {
  try {
    return JSON.parse(fs.readFileSync(usersFilePath, "utf-8"));
  } catch (error) {
    console.warn("Could not read users while checking a large request:", error);
    return [];
  }
};

const letsBodyIn = createBodyBouncer({
  hasSession: (req) => Boolean(authenticateWs(req)),
  readUsers,
});

const connectedClients = new Map();

const wss = new WebSocketServer({ noServer: true });

wss.on("connection", (ws, req) => {
  const connectionId = crypto.randomUUID();
  const username = req._wsUsername;

  connectedClients.set(ws, { connectionId, username });
  ws.send(JSON.stringify({ type: "connected", connectionId }));

  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("close", () => {
    connectedClients.delete(ws);
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) {
      connectedClients.delete(ws);
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

setInterval(() => {
  for (const [ws] of connectedClients) {
    if (ws.readyState >= 2) connectedClients.delete(ws);
  }
}, 60000);

wss.on("close", () => {
  clearInterval(heartbeat);
});

const reachesUser = (event, username) => !event.recipient || event.recipient === username;

globalThis.__jottyBroadcast = (event) => {
  const payload = JSON.stringify(event);
  wss.clients.forEach((client) => {
    if (client.readyState !== 1) return;
    if (!reachesUser(event, connectedClients.get(client)?.username)) return;
    client.send(payload);
  });
};

globalThis.__jottyHasConnectedClients = () => connectedClients.size > 0;

globalThis.__jottyStampsConnections = true;

const nextConfigStr = fs.readFileSync(
  path.join(nextDir, "required-server-files.json"),
  "utf-8"
);
const { config: nextConfig } = JSON.parse(nextConfigStr);

process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(nextConfig);

const next = require("next");
const app = next({ dev: false, dir, hostname, port: currentPort, conf: nextConfig });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer(async (req, res) => {
    stampConnection(req);
    if (!letsBodyIn(req, res)) return;
    const parsedUrl = parse(req.url, true);
    await handle(req, res, parsedUrl);
  });

  server.on("upgrade", (req, socket, head) => {
    const { pathname } = parse(req.url);
    if (pathname.startsWith("/_live/")) {
      const username = authenticateWs(req);
      if (!username || !globalThis.__jottyLiveUpgrade) {
        socket.destroy();
        return;
      }
      globalThis.__jottyLiveUpgrade(req, socket, head, username, sessionIdOf(req));
      return;
    }
    if (pathname === "/_ws") {
      const username = authenticateWs(req);
      if (!username) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      req._wsUsername = username;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  if (keepAliveTimeout) {
    server.keepAliveTimeout = keepAliveTimeout;
  }

  server.listen(currentPort, hostname, () => {
  console.log(`
   jjjj               .       .              
    jjj             .tt     .tt              
    jjj  .ooooo.  .tttttt .ttttt  yyyy    yyy
    jjj ooo' 'ooo   ttt     ttt    'yy.  .y' 
    jjj ooo   ooo   ttt     ttt     'yy..y'  
    jjj ooo   ooo   ttt .   ttt .    'yyY'   
.J. jjj 'OoooooO'   'ttt'   'ttt'     'y'    
'JJJJJ                            'y..y'     
                                  'YyY'      
  `);
    console.log(`> Ready on http://${hostname}:${currentPort}`);
  });
});
