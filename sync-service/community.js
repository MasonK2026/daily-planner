import { DurableObject } from 'cloudflare:workers';

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const uuid = () => crypto.randomUUID();
const now = () => Date.now();
const json = JSON.stringify;
const DAY = 86400000;
const utcDay = (time) => new Date(time).toISOString().slice(0, 10);
const nextReport = (period) => Math.floor(now() / DAY) * DAY + period;
const activeHabit = "COALESCE(json_extract(data,'$.status'),'active')='active'";
function habitPeriod(frequency) {
  check(
    ['daily', 'weekly'].includes(frequency),
    'Choose daily or weekly reports.',
  );
  return frequency === 'daily' ? DAY : 7 * DAY;
}
const profilePhoto = (value) =>
  typeof value === 'string' &&
  value.length < 100000 &&
  /^data:image\/(?:png|jpeg|webp);base64,[\w+/=]+$/.test(value)
    ? value
    : '';

// Accept the native planner schema; room payloads can come from another member's device.
function validateList(list) {
  const safeId = (id) =>
    typeof id === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(id);
  const strings = (a) =>
    Array.isArray(a) && a.length === 7 && a.every((v) => typeof v === 'string');
  check(
    list &&
      safeId(list.id) &&
      typeof list.name === 'string' &&
      list.name.length <= 1000 &&
      /^#[a-f0-9]{6}$/i.test(list.color) &&
      strings(list.dayNames) &&
      strings(list.dayDates) &&
      strings(list.dayLetters) &&
      Array.isArray(list.rows) &&
      list.rows.length <= 5000,
    'Unsupported planner data.',
  );
  const ids = new Set();
  for (const row of list.rows) {
    check(
      row &&
        safeId(row.id) &&
        !ids.has(row.id) &&
        typeof row.text === 'string' &&
        typeof row.completedText === 'string' &&
        typeof row.notes === 'string' &&
        strings(row.days) &&
        ['', 'green', 'yellow', 'orange'].includes(row.highlight),
      'Unsupported task data.',
    );
    ids.add(row.id);
  }
}

export class Community extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, identity TEXT UNIQUE, data TEXT);
      CREATE TABLE IF NOT EXISTS friends(sender TEXT, recipient TEXT, accepted INTEGER, PRIMARY KEY(sender,recipient));
      CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, kind TEXT, owner TEXT, data TEXT, rev INTEGER);
      CREATE TABLE IF NOT EXISTS members(room TEXT, user TEXT, accepted INTEGER, seen INTEGER DEFAULT 0, PRIMARY KEY(room,user));
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, room TEXT, sender TEXT, at INTEGER, data TEXT);
      CREATE INDEX IF NOT EXISTS conversation ON messages(room,at);
      CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,user TEXT,expires INTEGER);
      CREATE TABLE IF NOT EXISTS habits(id TEXT PRIMARY KEY, owner TEXT,peer TEXT,room TEXT,mode TEXT,period INTEGER,due INTEGER,data TEXT);
      CREATE TABLE IF NOT EXISTS checks(habit TEXT,user TEXT,day TEXT, PRIMARY KEY(habit,user,day));`);
  }
  all(sql, ...args) {
    return this.db.exec(sql, ...args).toArray();
  }
  one(sql, ...args) {
    return this.all(sql, ...args)[0];
  }
  profile(id) {
    const row = this.one('SELECT data FROM people WHERE id=?', id);
    return row ? { id, ...JSON.parse(row.data) } : null;
  }
  identity(hash) {
    const existing = this.one('SELECT id FROM people WHERE identity=?', hash);
    if (existing) return existing.id;
    const id = uuid();
    this.db.exec(
      'INSERT INTO people VALUES(?,?,?)',
      id,
      hash,
      json({
        name: 'Planner friend',
        joined: now(),
        bio: '',
        photo: '',
        xp: null,
      }),
    );
    return id;
  }
  notify(users, data) {
    for (const id of new Set(users))
      for (const ws of this.ctx.getWebSockets(id)) {
        try {
          ws.send(json(data));
        } catch {}
      }
  }
  audience(room) {
    return this.all(
      'SELECT user FROM members WHERE room=? AND accepted=1',
      room,
    ).map((r) => r.user);
  }
  friends(a, b) {
    return this.one(
      'SELECT 1 FROM friends WHERE accepted=1 AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?))',
      a,
      b,
      b,
      a,
    );
  }
  membership(id, room) {
    check(
      this.audience(room).includes(id),
      'Join this conversation first.',
      403,
    );
  }
  dm(a, b) {
    const room = [a, b].sort().join('.');
    this.db.exec(
      "INSERT OR IGNORE INTO rooms VALUES(?,'dm',?,'{}',0)",
      room,
      a,
    );
    for (const user of [a, b])
      this.db.exec(
        'INSERT OR IGNORE INTO members(room,user,accepted) VALUES(?,?,1)',
        room,
        user,
      );
    return room;
  }
  message(room, sender, data) {
    const id = uuid();
    this.db.exec(
      'INSERT INTO messages VALUES(?,?,?,?,?)',
      id,
      room,
      sender,
      now(),
      json(data),
    );
    this.notify(this.audience(room), { type: 'message', room, sender });
    return id;
  }
  command(hash, b) {
    try {
      return {
        ok: true,
        value: this.ctx.storage.transactionSync(() =>
          this.run(this.identity(hash), b),
        ),
      };
    } catch (e) {
      return {
        ok: false,
        status: e.status || 400,
        error: e.status ? e.message : 'Invalid request.',
      };
    }
  }
  run(id, b) {
    const room = String(b.room || ''),
      peer = String(b.peer || ''),
      data = b.data;
    switch (b.op) {
      case 'home': {
        const people = this.all(
          'SELECT * FROM friends WHERE sender=? OR recipient=?',
          id,
          id,
        ).map((r) => ({
          ...this.profile(r.sender === id ? r.recipient : r.sender),
          state: r.accepted
            ? 'friends'
            : r.sender === id
              ? 'sent'
              : 'requested',
        }));
        const rooms = this.all(
          "SELECT r.id,r.kind,r.owner,m.accepted,json_extract(r.data,'$.name') name FROM rooms r JOIN members m ON m.room=r.id WHERE m.user=?",
          id,
        );
        const colleagues = this.all(
          'SELECT DISTINCT b.user FROM members a JOIN members b ON a.room=b.room WHERE a.user=? AND a.accepted=1 AND b.accepted=1',
          id,
        ).map((r) => this.profile(r.user));
        return {
          me: this.profile(id),
          people,
          rooms: rooms.map((room) => {
            const last = this.one(
              'SELECT sender,at,data FROM messages WHERE room=? ORDER BY at DESC,rowid DESC LIMIT 1',
              room.id,
            );
            if (!last || !room.accepted) return room;
            const seen = this.one(
              'SELECT seen FROM members WHERE room=? AND user=?',
              room.id,
              id,
            ).seen;
            return {
              ...room,
              at: last.at,
              unread: last.sender !== id && last.at > seen,
              preview: JSON.parse(last.data).text || 'GIF',
            };
          }),
          colleagues,
          groups: true,
          habitsVersion: 2,
          today: utcDay(now()),
          habits: this.all(
            "SELECT * FROM habits WHERE (owner=? OR peer=?) AND COALESCE(json_extract(data,'$.status'),'active')!='ended' ORDER BY rowid DESC",
            id,
            id,
          ).map((h) => ({
            ...h,
            data: JSON.parse(h.data),
            checks:
              h.mode === 'report' && id === h.peer
                ? []
                : this.all(
                    'SELECT user,day FROM checks WHERE habit=? AND day>=? ORDER BY day',
                    h.id,
                    utcDay(now() - 6 * DAY),
                  ),
          })),
        };
      }
      case 'profile': {
        const old = this.profile(id);
        check(
          typeof data.name === 'string' &&
            data.name.trim() &&
            data.name.length <= 60,
          'Enter a name of up to 60 characters.',
        );
        check(
          typeof data.bio === 'string' &&
            data.bio.length <= 8000 &&
            data.bio.trim().split(/\s+/).length <= 250,
          'Use up to 250 words.',
        );
        const p = {
          name: data.name.trim(),
          joined: old.joined,
          bio: data.bio,
          photo: profilePhoto(data.photo),
          xp: Number.isSafeInteger(data.xp) ? Math.max(0, data.xp) : null,
        };
        this.db.exec('UPDATE people SET data=? WHERE id=?', json(p), id);
        return this.profile(id);
      }
      case 'friend': {
        check(peer !== id && this.profile(peer), 'Profile not found.');
        const invite = this.one(
          'SELECT * FROM friends WHERE sender=? AND recipient=?',
          peer,
          id,
        );
        if (invite)
          this.db.exec(
            'UPDATE friends SET accepted=1 WHERE sender=? AND recipient=?',
            peer,
            id,
          );
        else
          this.db.exec('INSERT OR IGNORE INTO friends VALUES(?,?,0)', id, peer);
        this.notify([peer], { type: 'home' });
        return true;
      }
      case 'group': {
        const name = String(b.name || '').trim(),
          peers = Array.from(new Set(b.peers || []));
        check(
          name && name.length <= 80 && peers.length >= 2 && peers.length <= 30,
          'Name the group and choose 2–30 friends.',
        );
        check(
          peers.every((p) => typeof p === 'string' && this.friends(id, p)),
          'Group members must be your friends.',
          403,
        );
        const rid = uuid();
        this.db.exec(
          "INSERT INTO rooms VALUES(?,'group',?,?,0)",
          rid,
          id,
          json({ name }),
        );
        for (const member of [id, ...peers])
          this.db.exec(
            'INSERT INTO members(room,user,accepted) VALUES(?,?,1)',
            rid,
            member,
          );
        this.notify(peers, { type: 'home' });
        return rid;
      }
      case 'dm':
        check(this.friends(id, peer), 'Become friends first.', 403);
        return this.dm(id, peer);
      case 'share': {
        validateList(data);
        const rid = uuid();
        this.db.exec(
          "INSERT INTO rooms VALUES(?,'list',?,?,0)",
          rid,
          id,
          json(data),
        );
        this.db.exec(
          'INSERT INTO members(room,user,accepted) VALUES(?,?,1)',
          rid,
          id,
        );
        return rid;
      }
      case 'invite': {
        this.membership(id, room);
        check(
          this.friends(id, peer) &&
            this.one("SELECT id FROM rooms WHERE id=? AND kind='list'", room),
          'Choose a friend and a list.',
        );
        this.db.exec(
          'INSERT OR IGNORE INTO members(room,user,accepted) VALUES(?,?,0)',
          room,
          peer,
        );
        this.message(this.dm(id, peer), id, {
          text: 'Invitation to collaborate',
          invite: room,
          reactions: {},
        });
        this.notify([peer], { type: 'home' });
        return true;
      }
      case 'join': {
        check(
          this.one(
            'SELECT user FROM members WHERE user=? AND room=?',
            id,
            room,
          ),
          'Invitation required.',
          403,
        );
        this.db.exec(
          'UPDATE members SET accepted=1 WHERE room=? AND user=?',
          room,
          id,
        );
        return true;
      }
      case 'list':
      case 'edit': {
        this.membership(id, room);
        const record = this.one(
          "SELECT data,rev,owner FROM rooms WHERE id=? AND kind='list'",
          room,
        );
        check(record, 'List unavailable.', 404);
        if (b.op === 'edit' && record.rev === b.rev) {
          const current = JSON.parse(record.data);
          if (data.roomView === undefined) data.roomView = current.roomView;
          if (data.roomView !== undefined) {
            check(
              typeof data.roomView?.taskOnly === 'boolean' &&
                ['comfortable', 'compact'].includes(data.roomView.spacing),
              'Invalid list view.',
            );
            const previous = current.roomView || {
              taskOnly: false,
              spacing: 'comfortable',
            };
            check(
              record.owner === id ||
                (data.roomView.taskOnly === previous.taskOnly &&
                  data.roomView.spacing === previous.spacing),
              'Only the list owner can change its layout.',
              403,
            );
          }
          validateList(data);
          check(data.id === JSON.parse(record.data).id, 'Invalid list.');
          this.db.exec(
            'UPDATE rooms SET data=?,rev=rev+1 WHERE id=?',
            json(data),
            room,
          );
          this.notify(this.audience(room), { type: 'edit', room, sender: id });
          return { rev: record.rev + 1 };
        }
        return { data: JSON.parse(record.data), rev: record.rev };
      }
      case 'chat': {
        this.membership(id, room);
        const members = this.all(
          'SELECT user,seen FROM members WHERE room=? AND accepted=1',
          room,
        ).map((r) => ({ ...this.profile(r.user), seen: r.seen }));
        const messages = this.all(
          'SELECT * FROM messages WHERE room=? AND at<? ORDER BY at DESC,rowid DESC LIMIT 100',
          room,
          b.before || Number.MAX_SAFE_INTEGER,
        )
          .reverse()
          .map((r) => ({ ...r, ...JSON.parse(r.data), data: undefined }));
        return { members, messages };
      }
      case 'seen': {
        this.membership(id, room);
        const latest =
          this.one('SELECT MAX(at) at FROM messages WHERE room=?', room)?.at ||
          0;
        if (
          this.one('SELECT seen FROM members WHERE room=? AND user=?', room, id)
            .seen < latest
        ) {
          this.db.exec(
            'UPDATE members SET seen=? WHERE room=? AND user=?',
            latest,
            room,
            id,
          );
          this.notify(this.audience(room), { type: 'seen', room, sender: id });
        }
        return true;
      }
      case 'post': {
        this.membership(id, room);
        const text = String(b.text || '').trim(),
          gif = String(b.gif || '');
        check(
          (text || gif) &&
            text.length <= 4000 &&
            (!gif || (/^https:\/\/[^\s]+$/i.test(gif) && gif.length <= 2000)),
          'Use a message or HTTPS GIF link.',
        );
        if (b.reply)
          check(
            this.one(
              'SELECT id FROM messages WHERE room=? AND id=?',
              room,
              b.reply,
            ),
            'Reply unavailable.',
          );
        return this.message(room, id, {
          text,
          gif,
          reply: b.reply || '',
          reactions: {},
        });
      }
      case 'react': {
        this.membership(id, room);
        const m = this.one(
          'SELECT data FROM messages WHERE room=? AND id=?',
          room,
          b.msg,
        );
        check(
          m && ['♥', '👍', '🎉', '👀'].includes(b.emoji),
          'Unknown reaction.',
        );
        const msg = JSON.parse(m.data);
        const users = new Set(msg.reactions[b.emoji] || []);
        if (users.has(id)) users.delete(id);
        else users.add(id);
        msg.reactions[b.emoji] = [...users];
        this.db.exec('UPDATE messages SET data=? WHERE id=?', json(msg), b.msg);
        this.notify(this.audience(room), {
          type: 'reaction',
          room,
          sender: id,
        });
        return true;
      }
      case 'habit': {
        check(this.friends(id, peer), 'Choose a friend first.', 403);
        check(['together', 'report'].includes(b.mode), 'Choose how to share.');
        const title = String(b.title || '').trim();
        check(
          title && title.length <= 150,
          'Use a habit name of 1–150 characters.',
        );
        const hid = uuid(),
          dm = this.dm(id, peer);
        const period = habitPeriod(b.period || 'daily');
        const details = {
          title,
          row: String(b.row || '').slice(0, 120),
          list: String(b.list || '').slice(0, 120),
          status: 'invited',
        };
        this.db.exec(
          'INSERT INTO habits VALUES(?,?,?,?,?,?,?,?)',
          hid,
          id,
          peer,
          dm,
          b.mode,
          period,
          0,
          json(details),
        );
        this.message(dm, id, {
          text:
            'Habit invitation · ' + title + '. Open Shared habits to respond.',
          reactions: {},
        });
        this.notify([id, peer], { type: 'home' });
        return hid;
      }
      case 'habitAccept':
      case 'habitDecline':
      case 'habitStop':
      case 'habitCadence':
      case 'check':
      case 'uncheck': {
        const h = this.one(
          'SELECT * FROM habits WHERE id=?',
          String(b.habit || ''),
        );
        check(h && [h.owner, h.peer].includes(id), 'Habit unavailable.', 403);
        const details = JSON.parse(h.data),
          status = details.status || 'active';
        check(status !== 'ended', 'This habit has ended.', 409);
        if (b.op === 'habitAccept' || b.op === 'habitDecline') {
          check(
            id === h.peer && status === 'invited',
            'Invitation unavailable.',
            403,
          );
          const accepted = b.op === 'habitAccept';
          details.status = accepted ? 'active' : 'ended';
          this.db.exec(
            'UPDATE habits SET data=?,due=? WHERE id=?',
            json(details),
            nextReport(h.period),
            h.id,
          );
          this.message(h.room, id, {
            text:
              (accepted ? 'Joined habit · ' : 'Declined habit · ') +
              details.title,
            reactions: {},
          });
        } else if (b.op === 'habitStop') {
          check(
            status === 'active' || id === h.owner,
            'Invitation unavailable.',
            403,
          );
          details.status = 'ended';
          this.db.exec(
            'UPDATE habits SET data=? WHERE id=?',
            json(details),
            h.id,
          );
          this.message(h.room, id, {
            text:
              (status === 'invited'
                ? 'Canceled invitation · '
                : 'Ended shared habit · ') + details.title,
            reactions: {},
          });
        } else {
          check(status === 'active', 'Accept the invitation first.', 409);
          if (b.op === 'habitCadence') {
            check(
              id === h.owner && h.mode === 'report',
              'Only the habit owner sets reports.',
              403,
            );
            const period = habitPeriod(b.period);
            if (period !== h.period)
              this.db.exec(
                'UPDATE habits SET period=?,due=? WHERE id=?',
                period,
                nextReport(period),
                h.id,
              );
          } else {
            check(
              h.mode === 'together' || id === h.owner,
              'Only the habit owner checks in for a progress report.',
              403,
            );
            const today = utcDay(now());
            if (b.op === 'check')
              this.db.exec(
                'INSERT OR IGNORE INTO checks VALUES(?,?,?)',
                h.id,
                id,
                today,
              );
            else
              this.db.exec(
                'DELETE FROM checks WHERE habit=? AND user=? AND day=?',
                h.id,
                id,
                today,
              );
          }
        }
        this.notify([h.owner, h.peer], { type: 'home' });
        return true;
      }
      case 'ticket': {
        const ticket = uuid();
        this.db.exec('DELETE FROM tickets WHERE expires<?', now());
        this.db.exec(
          'INSERT INTO tickets VALUES(?,?,?)',
          ticket,
          id,
          now() + 30000,
        );
        return ticket;
      }
      default:
        check(false, 'Unknown operation.');
    }
  }
  async schedule() {
    const due = this.one(
      `SELECT MIN(due) due FROM habits WHERE mode='report' AND ${activeHabit}`,
    )?.due;
    if (due) await this.ctx.storage.setAlarm(due);
    else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    this.ctx.storage.transactionSync(() => {
      for (const h of this.all(
        `SELECT * FROM habits WHERE mode='report' AND due<=? AND ${activeHabit}`,
        now(),
      )) {
        const end = utcDay(h.due),
          start = utcDay(h.due - h.period);
        const n = this.one(
          'SELECT COUNT(*) n FROM checks WHERE habit=? AND user=? AND day>=? AND day<?',
          h.id,
          h.owner,
          start,
          end,
        ).n;
        this.message(h.room, h.owner, {
          text:
            JSON.parse(h.data).title +
            ' · ' +
            n +
            (n === 1 ? ' check-in' : ' check-ins') +
            ' · ' +
            start +
            (h.period > DAY ? ' to ' + utcDay(h.due - DAY) : '') +
            ' (UTC).',
          reactions: {},
        });
        this.db.exec(
          'UPDATE habits SET due=? WHERE id=?',
          Math.floor(h.due / DAY) * DAY + h.period,
          h.id,
        );
      }
    });
    await this.schedule();
  }
  fetch(req) {
    const token = new URL(req.url).searchParams.get('ticket') || '';
    const ticket = this.one(
      'SELECT user FROM tickets WHERE id=? AND expires>?',
      token,
      now(),
    );
    if (!ticket) return new Response(null, { status: 401 });
    this.db.exec('DELETE FROM tickets WHERE id=?', token);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [ticket.user]);
    server.serializeAttachment({ id: ticket.user });
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 1024) return;
    let b;
    try {
      b = JSON.parse(raw);
    } catch {
      return;
    }
    if (
      !b ||
      !['cursor', 'typing'].includes(b.type) ||
      typeof b.room !== 'string'
    )
      return;
    const id = ws.deserializeAttachment().id,
      members = this.audience(b.room);
    if (!members.includes(id)) return;
    this.notify(
      members.filter((user) => user !== id),
      {
        type: b.type,
        room: b.room,
        sender: id,
        x: Number(b.x) || 0,
        y: Number(b.y) || 0,
        row: String(b.row || '').slice(0, 100),
        action: String(b.action || '').slice(0, 32),
      },
    );
  }
}
