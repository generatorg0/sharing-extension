const WebSocket = require("ws");
const { v4: uuidv4 } = require("uuid");

const wss = new WebSocket.Server({ port: 8080 }, () => {
  console.log("WS server listening on 8080");
});

// rooms: roomId -> Set of ws
const rooms = new Map();

wss.on("connection", function connection(ws) {
  ws.id = uuidv4();
  ws.on("message", function incoming(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e) {
      return;
    }

    if (msg.type === "join" && msg.room) {
      ws.room = msg.room;
      if (!rooms.has(ws.room)) rooms.set(ws.room, new Set());
      rooms.get(ws.room).add(ws);
      console.log("joined", ws.id, "room", ws.room);
      return;
    }

    if (msg.type === "clipboard_push" && msg.room) {
      // attach an id and broadcast to room
      const payload = Object.assign({}, msg, { id: uuidv4() });
      const set = rooms.get(msg.room);
      if (set) {
        for (const client of set) {
          if (client.readyState === WebSocket.OPEN) {
            try {
              client.send(JSON.stringify(payload));
            } catch (e) {}
          }
        }
      }
      return;
    }
  });

  ws.on("close", () => {
    if (ws.room && rooms.has(ws.room)) {
      rooms.get(ws.room).delete(ws);
      if (rooms.get(ws.room).size === 0) rooms.delete(ws.room);
    }
  });
});
