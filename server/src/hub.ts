import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { ballPages } from './db/balls.js';
import { lastSeq } from './db/matches.js';
import type { Pool } from './db/pool.js';
import { HttpError, parseSince } from './http/errors.js';
import type { BallMessage, ChatMessage, LeaderboardMessage } from './protocol.js';

const HEARTBEAT_MS = 30_000;
/** A fan this far behind is cut off. They reconnect and catch up from the database. */
const MAX_BUFFERED_BYTES = 1_000_000;

/** Chat and leaderboards skip a fan this far behind, so balls get through first. */
const MAX_BUFFERED_FOR_EXTRAS = 64_000;

/** A ball turned into text once, however many fans it goes to. */
interface Outgoing {
  seq: number;
  text: string;
}

interface Fan {
  socket: WebSocket;
  /** The last seq sent. Nothing at or below it is ever sent again. */
  sent: number;
  /** Live balls held back while missed ones are replayed. Null once the fan is live. */
  held: Outgoing[] | null;
  alive: boolean;
}

interface Room {
  fans: Set<Fan>;
  /** The last seq sent to the room. Null until its first ball. */
  published: number | null;
  /** Work on the room's balls, one at a time so they stay in order. */
  work: Promise<void>;
}

/**
 * Sends every ball of a match to every fan watching it.
 *
 * The promise to each fan is: seq goes up by one each time, with no gaps and no
 * repeats, from the `since` they connected with. A ball can be bowled while a fan
 * is still being sent the ones they missed, so a fan joins the room first, live
 * balls are held for them, the missed ones are read and sent, and then the held
 * ones follow, leaving out any that the replay already covered.
 */
export class Hub {
  readonly #pool: Pool;
  readonly #rooms = new Map<string, Room>();
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  readonly #heartbeat: NodeJS.Timeout;

  constructor(pool: Pool) {
    this.#pool = pool;
    this.#heartbeat = setInterval(() => this.#dropDeadFans(), HEARTBEAT_MS);
    this.#heartbeat.unref();
  }

  /** Accepts WebSockets at /ws?matchId=<id>&since=<seq>. */
  attach(server: Server): void {
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy());
      this.#accept(req, socket, head).catch((err: unknown) => {
        const status = err instanceof HttpError ? err.status : 500;
        if (status === 500) console.error('could not accept a fan:', err);
        const body = JSON.stringify({ error: err instanceof HttpError ? err.message : 'something went wrong' });
        socket.end(
          `HTTP/1.1 ${status} ${status === 500 ? 'Internal Server Error' : 'Rejected'}\r\nConnection: close\r\n` +
            `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        );
      });
    });
  }

  async #accept(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = URL.parse(req.url ?? '', 'http://localhost');
    if (url?.pathname !== '/ws') throw new HttpError(404, 'WebSockets are at /ws');
    const matchId = url.searchParams.get('matchId');
    if (!matchId) throw new HttpError(400, 'matchId is required');
    const since = parseSince(url.searchParams.get('since'));
    const last = await lastSeq(this.#pool, matchId);
    if (last === null) throw new HttpError(404, 'no such match');
    this.#wss.handleUpgrade(req, socket, head, (ws) => {
      // A `since` from the future would otherwise hide every ball until then.
      void this.#join(ws, matchId, since === undefined ? undefined : Math.min(since, last));
    });
  }

  async #join(socket: WebSocket, matchId: string, since: number | undefined): Promise<void> {
    const fan: Fan = { socket, sent: since ?? 0, held: since === undefined ? null : [], alive: true };
    const room = this.#room(matchId);
    room.fans.add(fan);
    socket.on('pong', () => (fan.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => room.fans.delete(fan));
    if (since === undefined) return;

    try {
      for await (const page of ballPages(this.#pool, matchId, since)) {
        if (socket.readyState !== WebSocket.OPEN) return;
        let flushed: Promise<void> | undefined;
        for (const ball of page) flushed = send(fan, outgoing(ball));
        await flushed; // Read the next page only when this one has left.
      }
      const held = fan.held!;
      fan.held = null;
      for (const ball of held) this.#deliver(fan, ball);
    } catch (err) {
      console.error('replay failed:', err);
      socket.close(1011, 'replay failed, reconnect');
    }
  }

  /** Sends a stored ball to everyone watching. Safe to call twice, or out of order. */
  publish(ball: BallMessage): Promise<void> {
    const room = this.#room(ball.matchId);
    room.work = room.work.then(async () => {
      if (room.published !== null && ball.seq <= room.published) return;
      // Balls can be stored without reaching us, for example if the database
      // connection drops just after a commit. Fetch them so nobody sees a gap.
      if (room.published !== null && ball.seq > room.published + 1) {
        for await (const page of ballPages(this.#pool, ball.matchId, room.published)) {
          for (const missed of page) if (missed.seq < ball.seq) this.#broadcast(room, missed);
        }
      }
      this.#broadcast(room, ball);
    }).catch((err: unknown) => {
      // `published` has not moved, so the next ball tries again.
      console.error(`could not publish seq ${ball.seq}:`, err);
    });
    return room.work;
  }

  /**
   * Sends chat or a leaderboard to everyone watching now. Unlike balls these are
   * not replayed: a client fetches the current state over REST when it connects.
   */
  sendExtra(message: ChatMessage | LeaderboardMessage): void {
    const text = JSON.stringify(message);
    for (const { socket } of this.#rooms.get(message.matchId)?.fans ?? []) {
      if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED_FOR_EXTRAS) socket.send(text);
    }
  }

  #broadcast(room: Room, ball: BallMessage): void {
    const message = outgoing(ball);
    for (const fan of room.fans) this.#deliver(fan, message);
    room.published = ball.seq;
  }

  #deliver(fan: Fan, ball: Outgoing): void {
    if (fan.held) {
      fan.held.push(ball);
    } else if (ball.seq > fan.sent && fan.socket.readyState === WebSocket.OPEN) {
      if (fan.socket.bufferedAmount > MAX_BUFFERED_BYTES) fan.socket.terminate();
      else void send(fan, ball);
    }
  }

  #room(matchId: string): Room {
    let room = this.#rooms.get(matchId);
    if (!room) {
      room = { fans: new Set(), published: null, work: Promise.resolve() };
      this.#rooms.set(matchId, room);
    }
    return room;
  }

  #dropDeadFans(): void {
    for (const { fans } of this.#rooms.values()) {
      for (const fan of fans) {
        if (!fan.alive) {
          fan.socket.terminate();
          continue;
        }
        fan.alive = false;
        fan.socket.ping();
      }
    }
  }

  /** Tells fans to reconnect, which they do with their last seq. */
  close(): void {
    clearInterval(this.#heartbeat);
    for (const { fans } of this.#rooms.values()) {
      for (const { socket } of fans) {
        socket.close(1001, 'server restarting');
        setTimeout(() => socket.terminate(), 1_000).unref();
      }
    }
  }
}

function outgoing(ball: BallMessage): Outgoing {
  return { seq: ball.seq, text: JSON.stringify(ball) };
}

/** Resolves when the message has been handed to the network, or the socket has closed. */
function send(fan: Fan, ball: Outgoing): Promise<void> {
  fan.sent = ball.seq;
  return new Promise((resolve) => fan.socket.send(ball.text, () => resolve()));
}
