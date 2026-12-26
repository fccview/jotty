const crypto = require("crypto");

const STRANGER_BODY_LIMIT = 5 * 1024 * 1024;
const API_KEY_HEADER = "x-api-key";

const digest = (value) => crypto.createHash("sha256").update(value).digest();

const knowsKey = (users, key) => {
  if (!key || !Array.isArray(users)) return false;
  const asked = digest(key);
  return users.some((user) => user.apiKey && crypto.timingSafeEqual(digest(user.apiKey), asked));
};

const createBodyBouncer = ({ hasSession, readUsers, limit = STRANGER_BODY_LIMIT }) => {
  const isStranger = (req) => !hasSession(req) && !knowsKey(readUsers(), req.headers[API_KEY_HEADER]);

  const refuse = (req, res) => {
    if (res.headersSent) {
      req.destroy();
      return;
    }
    res.writeHead(413, { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify({ error: "Request body too large" }), () => req.destroy());
  };

  return (req, res) => {
    if (Number(req.headers["content-length"]) > limit) {
      if (!isStranger(req)) return true;
      refuse(req, res);
      return false;
    }

    if (!req.headers["transfer-encoding"]) return true;

    const push = req.push.bind(req);
    let size = 0;
    let verdict;

    req.push = (chunk, encoding) => {
      size += chunk?.length ?? 0;
      if (size <= limit || verdict === false) return push(chunk, encoding);
      if (verdict) return false;
      verdict = isStranger(req);
      if (!verdict) return push(chunk, encoding);
      refuse(req, res);
      return false;
    };
    return true;
  };
};

module.exports = { createBodyBouncer };
