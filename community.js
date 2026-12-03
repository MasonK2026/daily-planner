(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    planner = dominoPlanner,
    ui = dominoUI,
    el = ui.el;
  const root = (window.PLANNER_SYNC_URL || '').replace(/\/$/, '');
  let home,
    socket,
    session = '',
    page = 'people',
    chat = '',
    reply = '',
    connectJob,
    generation = 0;
  let timers = new Map(),
    queue = new Map(),
    applying = false,
    latestHome = 0,
    chatSeq = 0;
  const snapshots = new Map(),
    cursorTimers = new Map();
  const content = $('socialContent'),
    status = (msg) => ($('socialStatus').textContent = msg);
  const idOf = () => home?.me.id;
  const config = async () => {
    if (!root) throw Error('Configure the sync Worker to use online features.');
    const r = await fetch(root + '/capabilities', { cache: 'no-store' });
    if (!r.ok)
      throw Error(
        'Online sharing needs the domino Worker update. Your local planner is available.',
      );
    return r.json();
  };
  async function call(op, args = {}) {
    const key = plannerAccounts.session();
    if (!key) throw Error('Sign in from Account to use this feature.');
    const r = await fetch(root + '/social', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
      },
      body: JSON.stringify({ op, ...args }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      const error = await r.json().catch(() => ({}));
      throw Error(
        error.error ||
          (r.status === 404
            ? 'Deploy the updated sync Worker to enable sharing.'
            : 'Request failed. Please try again.'),
      );
    }
    return r.json();
  }
  function button(text, fn) {
    const b = el('button', text, 'btn');
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        status(e.message);
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  function group(name) {
    const g = el('section', null, 'social-group');
    g.append(el('h3', name));
    content.append(g);
    return g;
  }
  function choice(items, label) {
    const s = el('select');
    s.setAttribute('aria-label', label);
    for (const [val, name] of items) s.add(new Option(name, val));
    return s;
  }
  const friends = () => home.people.filter((p) => p.state === 'friends');
  const friendSelect = () =>
    choice(
      friends().map((p) => [p.id, p.name]),
      'Friend',
    );
  async function refreshHome() {
    const gen = generation,
      seq = ++latestHome,
      v = await call('home');
    if (gen === generation && seq === latestHome) {
      home = v;
      for (const p of v.colleagues || []) memberCache.set(p.id, p);
    }
  }
  async function publish() {
    const p = await call('profile', { data: ui.localProfile() });
    if (home) home.me = p;
    planner.settings().published = true;
    planner.save();
    return p;
  }
  function baselineKey(room) {
    return 'domino-room:' + idOf() + ':' + room;
  }
  function base(room) {
    if (!snapshots.has(room)) {
      const raw = localStorage.getItem(baselineKey(room));
      if (raw) snapshots.set(room, JSON.parse(raw));
    }
    return snapshots.get(room);
  }
  function remember(room, snapshot) {
    localStorage.setItem(baselineKey(room), JSON.stringify(snapshot));
    snapshots.set(room, snapshot);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // A three-way merge replays local field edits over the latest accepted remote revision.
  function merge(previous, local, remote) {
    if (same(local, previous)) return structuredClone(remote);
    if (same(remote, previous) || same(local, remote))
      return structuredClone(local);
    if (
      Array.isArray(local) &&
      Array.isArray(previous) &&
      Array.isArray(remote)
    ) {
      if (
        local.every((v) => v?.id) &&
        previous.every((v) => v?.id) &&
        remote.every((v) => v?.id)
      ) {
        const lookup = (a) => new Map(a.map((v) => [v.id, v])),
          l = lookup(local),
          r = lookup(remote),
          p = lookup(previous);
        const ids = (a) => a.map((v) => v.id);
        const order = same(ids(local), ids(previous))
          ? ids(remote)
          : [...new Set([...ids(local), ...ids(remote)])];
        return order
          .filter(
            (id) => (l.has(id) || !p.has(id)) && (r.has(id) || !p.has(id)),
          )
          .map((id) => {
            if (!l.has(id)) return r.get(id);
            if (!r.has(id)) return l.get(id);
            return merge(p.get(id), l.get(id), r.get(id));
          });
      }
      if (local.length === previous.length && remote.length === local.length)
        return local.map((v, i) => merge(previous[i], v, remote[i]));
    }
    if (
      previous &&
      local &&
      remote &&
      [previous, local, remote].every(
        (v) => typeof v === 'object' && !Array.isArray(v),
      )
    ) {
      const out = { ...remote };
      for (const k of new Set([
        ...Object.keys(previous),
        ...Object.keys(local),
      ])) {
        if (
          ['__proto__', 'constructor', 'prototype'].includes(k) ||
          same(previous[k], local[k])
        )
          continue;
        if (!(k in local)) delete out[k];
        else out[k] = merge(previous[k], local[k], remote[k]);
      }
      return out;
    }
    return structuredClone(local);
  }
  const localRoom = (room) =>
    planner.lists().find((l) => l.sharedRoom === room);
  function wire(list, id) {
    const data = structuredClone(list);
    delete data.sharedRoom;
    if (id) data.id = id;
    return data;
  }
  function install(room, data, activate) {
    applying = true;
    try {
      planner.applyList(room, data, activate);
    } finally {
      applying = false;
    }
  }
  async function syncRoom(room, pull, activate = false) {
    const gen = generation;
    const prior = queue.get(room) || Promise.resolve();
    const run = prior
      .catch(() => {})
      .then(async () => {
        if (gen !== generation || !idOf()) return;
        let old = base(room),
          list = localRoom(room);
        if (pull || !old) {
          const online = await call('list', { room });
          if (gen !== generation) return;
          if (!old && list && !same(wire(list, online.data.id), online.data)) {
            // A new device can recover the shared revision from the server.
            if (!activate) activate = planner.list().sharedRoom === room;
          }
          const merged =
            old && list
              ? merge(old.data, wire(list, online.data.id), online.data)
              : online.data;
          remember(room, online);
          old = online;
          if (!list || !same(merged, wire(list, online.data.id)) || activate)
            install(room, merged, activate);
        }
        for (let attempt = 0; attempt < 4; attempt++) {
          list = localRoom(room);
          if (!list) return;
          const sent = wire(list, old.data.id);
          if (same(sent, old.data)) return;
          const res = await call('edit', { room, rev: old.rev, data: sent });
          if (gen !== generation) return;
          if (!res.data) {
            remember(room, { data: sent, rev: res.rev });
            return;
          }
          const merged = merge(
            old.data,
            wire(localRoom(room), old.data.id),
            res.data,
          );
          remember(room, res);
          old = res;
          install(room, merged, false);
        }
        throw Error('Another edit is arriving. Your edit is queued for retry.');
      });
    queue.set(room, run);
    try {
      await run;
    } finally {
      if (queue.get(room) === run) queue.delete(room);
    }
  }
  let profileTimer;
  let publishedFields = '';
  function publishChanges() {
    if (!home || !planner.settings().published) return;
    const data = ui.localProfile(),
      fields = JSON.stringify(data);
    if (fields === publishedFields) return;
    clearTimeout(profileTimer);
    const gen = generation;
    profileTimer = setTimeout(async () => {
      if (gen !== generation) return;
      try {
        await call('profile', { data });
        publishedFields = fields;
      } catch (e) {
        status(e.message);
      }
    }, 600);
  }
  window.addEventListener('domino-save', publishChanges);
  window.addEventListener('domino-habit', (e) => {
    if (!home) return;
    for (const h of home.habits.filter(
      (h) =>
        h.data.row === e.detail &&
        (h.owner === idOf() || h.mode === 'together'),
    )) {
      call('check', { habit: h.id }).catch((err) => status(err.message));
    }
  });
  function scheduleEdits() {
    if (applying || !home) return;
    for (const l of planner.lists()) {
      const room = l.sharedRoom;
      if (!room || !home.rooms.some((r) => r.id === room && r.accepted))
        continue;
      const saved = base(room);
      if (saved && same(wire(l, saved.data.id), saved.data)) continue;
      clearTimeout(timers.get(room));
      timers.set(
        room,
        setTimeout(
          () => syncRoom(room, false).catch((e) => status(e.message)),
          250,
        ),
      );
    }
  }
  window.addEventListener('domino-save', scheduleEdits);
  async function openRoom(r) {
    await syncRoom(r, true, true);
    $('socialDialog').close();
  }
  async function connect() {
    if (connectJob) return connectJob;
    const gen = generation;
    connectJob = (async () => {
      await refreshHome();
      if (gen !== generation) return;
      const ticket = await call('ticket');
      if (gen !== generation) return;
      const ws = new WebSocket(
        root.replace(/^http/, 'ws') +
          '/live?ticket=' +
          encodeURIComponent(ticket),
      );
      socket = ws;
      ws.onopen = () => {
        for (const l of planner.lists())
          if (l.sharedRoom)
            syncRoom(l.sharedRoom, true).catch((e) => status(e.message));
      };
      ws.onmessage = (e) => {
        try {
          eventFromServer(JSON.parse(e.data));
        } catch (err) {
          status(err.message);
        }
      };
      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
          setTimeout(() => {
            if (gen === generation && plannerAccounts.session())
              connect().catch((e) => status(e.message));
          }, 1800);
        }
      };
    })();
    try {
      await connectJob;
    } finally {
      connectJob = null;
    }
  }
  function reset() {
    const key = plannerAccounts.session();
    if (key === session) return;
    session = key;
    generation++;
    const ws = socket;
    socket = null;
    ws?.close();
    home = null;
    connectJob = null;
    snapshots.clear();
    queue.clear();
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    chat = '';
    reply = '';
    content.replaceChildren();
    $('liveCursors').replaceChildren();
    $('socialDialog').close();
    if (key) connect().catch((e) => status(e.message));
  }
  window.addEventListener('planner-account-update', reset);
  window.addEventListener('online', () => {
    if (session && !socket) connect().catch((e) => status(e.message));
  });
  setInterval(() => {
    if (!document.hidden && socket?.readyState === 1) scheduleEdits();
  }, 8000);
  function broadcast(type, room, extra = {}) {
    if (socket?.readyState === 1)
      socket.send(JSON.stringify({ type, room, ...extra }));
  }
  let lastPointer = 0;
  function pointer(e, action) {
    const list = planner.list();
    if (
      !list.sharedRoom ||
      !home ||
      !socket ||
      (Date.now() - lastPointer < 65 && action === 'moving')
    )
      return;
    const sheet = $('activePlannerSheet'),
      box = sheet.getBoundingClientRect();
    if (!sheet.contains(e.target)) return;
    lastPointer = Date.now();
    const row = e.target.closest('tr[data-row-id]');
    const rect = row?.getBoundingClientRect() || box;
    broadcast('cursor', list.sharedRoom, {
      row: row?.dataset.rowId,
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - rect.top) / rect.height,
      action,
    });
  }
  document.addEventListener('pointermove', (e) =>
    pointer(e, e.buttons ? 'dragging' : 'moving'),
  );
  document.addEventListener('pointerdown', (e) => pointer(e, 'selecting'));
  function showCursor(m) {
    if (planner.list().sharedRoom !== m.room) return;
    const p = home.people.find((p) => p.id === m.sender) ||
      memberCache.get(m.sender) || { name: 'Collaborator' };
    const box = $('activePlannerSheet').getBoundingClientRect(),
      row =
        m.row &&
        document.querySelector('tr[data-row-id="' + CSS.escape(m.row) + '"]');
    const rect = row?.getBoundingClientRect?.() || box;
    let tag = document.getElementById('cursor-' + m.sender);
    if (!tag) {
      tag = el('span', null, 'remote-cursor');
      tag.id = 'cursor-' + m.sender;
      $('liveCursors').append(tag);
    }
    tag.replaceChildren();
    if (p.photo) {
      const img = el('img');
      img.src = p.photo;
      tag.append(img);
    }
    tag.append(
      document.createTextNode(
        '➤ ' + p.name + (m.action === 'moving' ? '' : ' · ' + m.action),
      ),
    );
    tag.style.setProperty(
      '--cursor',
      'hsl(' + (parseInt(m.sender.slice(0, 4), 16) % 360) + ' 60% 35%)',
    );
    tag.style.left = box.left + box.width * m.x + 'px';
    tag.style.top = rect.top + rect.height * m.y + 'px';
    clearTimeout(cursorTimers.get(m.sender));
    cursorTimers.set(
      m.sender,
      setTimeout(() => tag.remove(), 1600),
    );
  }
  let typingTimer;
  function eventFromServer(m) {
    if (!home) return;
    if (m.type === 'cursor') {
      showCursor(m);
      return;
    }
    if (m.type === 'edit' && localRoom(m.room)) {
      syncRoom(m.room, true).catch((e) => status(e.message));
      return;
    }
    if (m.type === 'home') {
      refreshHome()
        .then(() => {
          if ($('socialDialog').open && !chat) draw();
        })
        .catch((e) => status(e.message));
      return;
    }
    if (m.sender !== idOf() && ['message', 'reaction'].includes(m.type))
      ui.sound(m.type === 'message' ? 'receive' : 'reaction');
    if (chat !== m.room || !$('socialDialog').open) return;
    if (m.type === 'typing') {
      const label = $('typingNote');
      if (!label) return;
      label.textContent =
        (memberCache.get(m.sender)?.name || 'Someone') + ' is typing…';
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => (label.textContent = ''), 1600);
      return;
    }
    if (['message', 'reaction', 'seen'].includes(m.type))
      refreshChat().catch((e) => status(e.message));
  }
  const memberCache = new Map();
  let lastChat,
    older = [],
    typingAt = 0;
  async function refreshChat() {
    const room = chat,
      seq = ++chatSeq,
      v = await call('chat', { room });
    if (room !== chat || seq !== chatSeq || !$('thread')) return;
    for (const p of v.members) memberCache.set(p.id, p);
    lastChat = v;
    renderMessages();
    if ($('socialDialog').open && !document.hidden)
      await call('seen', { room });
  }
  function renderMessages() {
    const thread = $('thread');
    if (!thread || !lastChat) return;
    const bottom =
      thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
    thread.replaceChildren();
    const all = [
      ...new Map(
        [...older, ...lastChat.messages].map((m) => [m.id, m]),
      ).values(),
    ];
    for (const m of all) {
      const box = el('article', null, 'chat-message'),
        sender = memberCache.get(m.sender)?.name || 'Friend';
      box.append(
        el('strong', sender + ' '),
        el('small', new Date(m.at).toLocaleString()),
      );
      if (m.reply)
        box.append(
          el(
            'blockquote',
            '↳ ' +
              (all.find((a) => a.id === m.reply)?.text || 'Earlier message'),
          ),
        );
      if (m.text) box.append(el('p', m.text));
      if (m.gif) {
        const img = el('img');
        img.src = m.gif;
        img.referrerPolicy = 'no-referrer';
        img.loading = 'lazy';
        img.alt = 'Shared GIF';
        box.append(img);
      }
      if (m.invite)
        box.append(
          button('Join list', async () => {
            await call('join', { room: m.invite });
            await openRoom(m.invite);
          }),
        );
      const line = el('div', null, 'social-line');
      line.append(
        button('Reply', () => {
          reply = m.id;
          $('replyNote').textContent =
            'Replying to ' + sender + ' · click to cancel';
          $('messageText').focus();
        }),
      );
      for (const emoji of ['♥', '👍', '🎉', '👀']) {
        const n = m.reactions?.[emoji]?.length || 0;
        line.append(
          button(emoji + (n ? ' ' + n : ''), async () => {
            await call('react', { room: chat, msg: m.id, emoji });
            ui.sound('react');
            await refreshChat();
          }),
        );
      }
      box.append(line);
      const seen = lastChat.members
        .filter((p) => p.id !== m.sender && p.seen >= m.at)
        .map((p) => p.name);
      if (m.sender === idOf() && seen.length)
        box.append(el('small', 'Read by ' + seen.join(', ')));
      thread.append(box);
    }
    if (bottom) thread.scrollTop = thread.scrollHeight;
  }
  async function openChat(room, title) {
    chat = room;
    reply = '';
    older = [];
    lastChat = null;
    content.replaceChildren();
    const g = group(title),
      thread = el('div', null, 'messages');
    thread.id = 'thread';
    const typing = el('small');
    typing.id = 'typingNote';
    const replyNote = button('', () => {
      reply = '';
      replyNote.textContent = '';
    });
    replyNote.id = 'replyNote';
    const form = el('form'),
      input = el('textarea');
    input.id = 'messageText';
    input.placeholder = 'Write a message';
    input.maxLength = 4000;
    input.oninput = () => {
      if (Date.now() - typingAt > 600) {
        broadcast('typing', room);
        typingAt = Date.now();
      }
    };
    const gif = el('input');
    gif.type = 'url';
    gif.placeholder = 'GIF URL (optional)';
    const send = el('button', 'Send', 'btn');
    send.type = 'submit';
    form.onsubmit = async (e) => {
      e.preventDefault();
      send.disabled = true;
      try {
        await call('post', { room, text: input.value, gif: gif.value, reply });
        input.value = gif.value = reply = replyNote.textContent = '';
        ui.sound('send');
        await refreshChat();
      } catch (err) {
        status(err.message);
      } finally {
        send.disabled = false;
      }
    };
    form.append(input, gif, send);
    g.append(
      button('Earlier messages', async () => {
        const first = older[0] || lastChat?.messages[0];
        if (!first) return;
        const result = await call('chat', { room, before: first.at });
        older = [...result.messages, ...older];
        renderMessages();
      }),
      thread,
      typing,
      replyNote,
      form,
    );
    await refreshChat();
  }
  function draw() {
    if (!home) return;
    chat = '';
    content.replaceChildren();
    status('');
    if (page === 'people') {
      const g = group('Friends');
      g.append(
        button('Copy my profile link', async () => status(await shareLink())),
      );
      if (!home.people.length)
        g.append(el('p', 'Send your profile link to add your first friend.'));
      for (const p of home.people) {
        const line = el('div', null, 'social-line');
        line.append(button(p.name, () => viewProfile(p.id)));
        if (p.state === 'friends')
          line.append(
            button('Message', async () =>
              openChat(await call('dm', { peer: p.id }), p.name),
            ),
          );
        else if (p.state === 'requested')
          line.append(
            button('Accept request', async () => {
              await call('friend', { peer: p.id });
              await refreshHome();
              draw();
            }),
          );
        else line.append(el('small', 'Request sent'));
        g.append(line);
      }
    } else if (page === 'rooms') {
      const g = group('Collaborate on this list'),
        list = planner.list();
      g.append(el('p', list.name));
      const peers = friendSelect();
      g.append(
        peers,
        button('Invite friend', async () => {
          if (!peers.value) throw Error('Add a friend first.');
          let room = list.sharedRoom;
          if (!room) {
            const data = wire(list);
            room = await call('share', { data });
            remember(room, { data, rev: 0 });
            list.sharedRoom = room;
            planner.save();
          }
          await call('invite', { room, peer: peers.value });
          await refreshHome();
          draw();
          status('Invitation sent.');
        }),
      );
      const mine = group('Shared lists');
      for (const r of home.rooms.filter((r) => r.kind === 'list')) {
        const line = el('div', null, 'social-line');
        line.append(
          el('strong', r.name),
          button(r.accepted ? 'Open list' : 'Accept invitation', async () => {
            await call('join', { room: r.id });
            await openRoom(r.id);
          }),
        );
        if (r.accepted)
          line.append(button('List chat', () => openChat(r.id, r.name)));
        mine.append(line);
      }
    } else {
      const g = group('Share a habit'),
        list = planner.list();
      const habit = choice(
        list.rows
          .filter((r) => r.habit)
          .map((r) => [r.id, r.text || r.completedText || 'Habit']),
        'Habit',
      );
      const peer = friendSelect(),
        mode = choice(
          [
            ['together', 'Practice together'],
            ['report', 'Send progress reports'],
          ],
          'Sharing mode',
        ),
        period = choice(
          [
            ['daily', 'Daily report'],
            ['weekly', 'Weekly report'],
          ],
          'Report frequency',
        );
      g.append(
        habit,
        peer,
        mode,
        period,
        button('Share habit', async () => {
          if (!peer.value || !habit.value)
            throw Error('Choose a marked habit and a friend first.');
          await call('habit', {
            row: habit.value,
            title: habit.selectedOptions[0].text,
            peer: peer.value,
            mode: mode.value,
            period: period.value,
          });
          await refreshHome();
          draw();
        }),
      );
      for (const h of home.habits) {
        const line = el('div', null, 'social-line');
        line.append(
          el(
            'span',
            h.data.title +
              ' · ' +
              (h.mode === 'report'
                ? (h.period === 86400000 ? 'daily' : 'weekly') + ' report'
                : 'together'),
          ),
        );
        if (h.mode === 'together' || h.owner === idOf())
          line.append(
            button('Check in today', async () => {
              await call('check', { habit: h.id });
              status('Check-in saved.');
            }),
          );
        g.append(line);
      }
    }
  }
  async function shareLink() {
    const p = await publish();
    const url = new URL(location.href);
    url.hash = 'profile=' + p.id;
    try {
      await navigator.clipboard.writeText(url.href);
      return 'Profile link copied.';
    } catch {
      prompt('Copy your profile link', url.href);
      return 'Profile published.';
    }
  }
  $('shareProfile').onclick = async () => {
    try {
      $('profileStatus').textContent = await shareLink();
    } catch (e) {
      $('profileStatus').textContent = e.message;
    }
  };
  async function viewProfile(id) {
    if (!root) {
      status('Configure the sync Worker to open profile links.');
      return;
    }
    const url = new URL(root + '/profile');
    url.searchParams.set('id', id);
    if (!$('publicProfile').open) $('publicProfile').showModal();
    $('publicCard').replaceChildren();
    $('befriend').hidden = true;
    $('publicStatus').textContent = 'Loading profile…';
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw Error('Profile unavailable.');
      const p = await r.json();
      $('publicCard').append(ui.card(p));
      $('publicStatus').textContent = '';
      $('befriend').hidden = id === idOf();
      $('befriend').onclick = async () => {
        try {
          await call('friend', { peer: id });
          $('publicStatus').textContent = 'Friend request updated.';
        } catch (e) {
          $('publicStatus').textContent = e.message;
        }
      };
    } catch (e) {
      $('publicStatus').textContent = e.message;
    }
  }
  $('communityBtn').onclick = async () => {
    $('socialDialog').showModal();
    content.replaceChildren();
    status('Loading…');
    try {
      if (!home) await connect();
      else await refreshHome();
      draw();
    } catch (e) {
      status(e.message);
      if (!plannerAccounts.session())
        content.append(
          button('Open Account', () => {
            $('socialDialog').close();
            $('accountBtn').click();
          }),
        );
    }
  };
  for (const tab of ['people', 'rooms', 'habits'])
    $(tab + 'Tab').onclick = () => {
      page = tab;
      draw();
    };
  function profileRoute() {
    const match = location.hash.match(/^#profile=([\w-]+)$/);
    if (match && root) viewProfile(match[1]);
  }
  window.addEventListener('hashchange', profileRoute);
  window.dominoSocial = { publish };
  profileRoute();
  reset();

  let verifier, confirmation, phoneSdk;
  $('accountBtn').addEventListener('click', async () => {
    const form = $('phoneForm');
    form.hidden = !!plannerAccounts.session();
    if (form.hidden) return;
    try {
      const caps = await config();
      window.dominoFirebase = caps.firebase;
      $('phoneSubmit').disabled = !caps.firebase;
      $('phoneHint').textContent = caps.firebase
        ? 'Your carrier’s message rates may apply.'
        : 'SMS is awaiting site-owner setup. Use another sign-in option below.';
    } catch {
      $('phoneSubmit').disabled = true;
      $('phoneHint').textContent = 'SMS requires the updated sync service.';
    }
  });
  $('phoneForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('phoneSubmit');
    btn.disabled = true;
    try {
      if (!confirmation) {
        if (!/^\+[1-9]\d{7,14}$/.test($('phoneNumber').value.trim()))
          throw Error('Enter a number with its country code.');
        const sdk = 'https://www.gstatic.com/firebasejs/11.10.0/';
        const [app, auth] = await Promise.all([
          import(sdk + 'firebase-app.js'),
          import(sdk + 'firebase-auth.js'),
        ]);
        phoneSdk = auth;
        const client = auth.getAuth(
          app.getApps()[0] || app.initializeApp(window.dominoFirebase),
        );
        await auth.setPersistence(client, auth.inMemoryPersistence);
        verifier ||= new auth.RecaptchaVerifier(client, 'recaptcha', {
          size: 'normal',
        });
        confirmation = await auth.signInWithPhoneNumber(
          client,
          $('phoneNumber').value.trim(),
          verifier,
        );
        $('codeLabel').hidden = false;
        btn.textContent = 'Verify code';
        $('smsCode').focus();
      } else {
        const credential = await confirmation.confirm(
          $('smsCode').value.trim(),
        );
        const data = JSON.parse(
          localStorage.getItem('interactive_todo_planner_v1'),
        );
        const response = await fetch(root + '/phone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: await credential.user.getIdToken(),
            data,
          }),
        });
        if (!response.ok) throw Error('Phone sign-in could not be completed.');
        await plannerAccounts.enter((await response.json()).key);
        await phoneSdk.signOut(credential.user.auth);
        confirmation = null;
        $('smsCode').value = '';
        $('codeLabel').hidden = true;
        btn.textContent = 'Send code';
        $('phoneForm').hidden = true;
      }
    } catch (e) {
      $('accountStatus').textContent = e.message;
      if (!confirmation) {
        verifier?.clear();
        verifier = null;
      }
    } finally {
      btn.disabled = false;
    }
  };
})();
