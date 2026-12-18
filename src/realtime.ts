import { INestApplication, HttpException } from "@nestjs/common";
import { Server } from "socket.io";
import { isUUID } from "class-validator";
import { Trades } from "./trades";
import { MemberGuard } from "./accounts";

export function attachChat(app: INestApplication) {
  const trades = app.get(Trades),
    auth = app.get(MemberGuard);
  const io = new Server(app.getHttpServer(), { maxHttpBufferSize: 16384 });
  const room = (id: string) => "member:" + id;
  const chat = (id: string) => "trade:" + id;
  io.use(async (socket, next) => {
    try {
      const { sub, exp } = await auth.verify(socket.handshake.auth.token);
      socket.data = { id: sub, expires: exp * 1000 };
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });
  const badge = async (id: string) => {
    io.to(room(id)).emit("unread", await trades.unread(id));
  };
  trades.on("change", ({ trade, message, notice }) => {
    if (message) io.to(chat(trade.id)).emit("message", message);
    else
      io.to(room(trade.sender)).to(room(trade.recipient)).emit("trade", trade);
    io.to(room(notice.member)).emit("notification", notice);
    void badge(notice.member).catch(() => {});
  });
  trades.on("read", (notice) => {
    io.to(room(notice.member)).emit("notification", notice);
    void badge(notice.member).catch(() => {});
  });
  auth.onDeactivate = (id) => io.in(room(id)).disconnectSockets(true);
  io.on("connection", (socket) => {
    const user = socket.data.id;
    const expiry = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, socket.data.expires - Date.now()),
    );
    socket.once("disconnect", () => clearTimeout(expiry));
    socket.join(room(user));
    void trades
      .unread(user)
      .then((count) => socket.emit("unread", count))
      .catch(() => socket.disconnect(true));
    for (const event of ["join", "send"]) {
      socket.on(event, async (payload, ack) => {
        if (typeof ack !== "function") return;
        try {
          await auth.verify(socket.handshake.auth.token);
          if (!isUUID(payload?.tradeId)) return ack({ error: 400 });
          const id = payload.tradeId.toLowerCase();
          if (event === "send")
            return ack({ message: await trades.send(id, user, payload.body) });
          const trade = await trades.find(id, user);
          if (trade.status !== "accepted") return ack({ error: 409 });
          await socket.join(chat(trade.id));
          ack({
            trade,
            history: await trades.history(id, user, payload.after),
          });
        } catch (error) {
          ack({
            error: error instanceof HttpException ? error.getStatus() : 500,
          });
        }
      });
    }
  });
  return io;
}
