const CONNECTION_HEADER = "x-jotty-connection";

const stampConnection = (req) => {
  req.headers[CONNECTION_HEADER] = req.socket.remoteAddress ?? "";
};

module.exports = { stampConnection, CONNECTION_HEADER };
