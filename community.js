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
    page = 'inbox',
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
    if (!key) throw Error('Sign in from Profile to use this feature.');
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
  function avatar(person, symbol) {
    const node = el(
      'span',
      symbol || (person?.name || '?').trim().slice(0, 1).toUpperCase(),
      'contact-avatar',
    );
    if (person?.photo) {
      const img = el('img');
      img.alt = '';
      img.src = person.photo;
      node.replaceChildren(img);
    }
    return node;
  }
  function conversationName(r) {
    if (r.kind !== 'dm') return r.name || 'Shared conversation';
    return (
      home.people.find((p) => r.id.split('.').includes(p.id))?.name ||
      'Direct message'
    );
  }
  function launchMessenger() {
    $('accountDialog').close();
    if (!$('socialDialog').open) $('socialDialog').show();
    document.body.classList.add('messenger-open');
  }
  function contactRow(title, subtitle, person, onClick, meta = '') {
    const b = button('', onClick);
    b.className = 'contact-row';
    const words = el('span', null, 'contact-copy');
    words.append(el('strong', title), el('small', subtitle));
    b.append(
      avatar(person || { name: title }),
      words,
      el('small', meta, 'contact-meta'),
    );
    return b;
  }
  function profileContacts() {
    const box = $('profileNetwork');
    box.replaceChildren();
    if (!home) {
      box.append(
        el(
          'p',
          session
            ? 'Loading friends…'
            : 'Sign in to add friends and start conversations.',
        ),
      );
      return;
    }
    for (const p of friends())
      box.append(
        contactRow(p.name, 'Direct message', p, async () => {
          launchMessenger();
          await openChat(await call('dm', { peer: p.id }), p.name);
        }),
      );
    for (const r of home.rooms.filter((r) => r.accepted && r.kind !== 'dm'))
      box.append(
        contactRow(
          conversationName(r),
          r.kind === 'list' ? 'List conversation' : 'Group chat',
          null,
          () => {
            launchMessenger();
            return openChat(r.id, conversationName(r));
          },
        ),
      );
    if (!box.children.length)
      box.append(el('p', 'Share your profile link to connect with a friend.'));
    box.append(
      button('Copy profile link', async () => {
        try {
          $('profileFeedback').textContent = await shareLink();
        } catch (e) {
          $('profileFeedback').textContent = e.message;
        }
      }),
    );
    const note = el('p');
    note.id = 'profileFeedback';
    note.setAttribute('role', 'status');
    box.append(note);
  }
  function panelTitle(habits = false) {
    $('messengerHeading').textContent = habits ? 'Shared habits' : 'Messages';
  }
  function composeConversation() {
    panelTitle();
    if (!home) {
      status('Sign in from Profile to start a conversation.');
      return;
    }
    chat = '';
    content.replaceChildren();
    const g = group('New conversation');
    g.id = 'conversationEditor';
    const query = el('input');
    query.type = 'search';
    query.placeholder = 'Find friends';
    query.setAttribute('aria-label', 'Find friends');
    const name = el('input');
    name.placeholder = 'Group name';
    name.maxLength = 80;
    name.hidden = true;
    const selected = new Set(),
      list = el('div', null, 'recipient-list');
    const groupNotice = el(
      'p',
      'Group creation will be available after the sync service is updated.',
    );
    const next = button('Start chat', async () => {
      let room, title;
      if (selected.size === 1) {
        const peer = [...selected][0];
        room = await call('dm', { peer });
        title = friends().find((p) => p.id === peer).name;
      } else {
        title = name.value.trim();
        if (!title) throw Error('Enter a group name.');
        room = await call('group', { name: title, peers: [...selected] });
      }
      await refreshHome();
      await openChat(room, title);
    });
    function update() {
      list.replaceChildren();
      for (const p of friends().filter((p) =>
        p.name.toLowerCase().includes(query.value.toLowerCase()),
      )) {
        const label = el('label', null, 'recipient-row'),
          check = el('input');
        check.type = 'checkbox';
        check.checked = selected.has(p.id);
        check.onchange = () => {
          if (check.checked) selected.add(p.id);
          else selected.delete(p.id);
          update();
        };
        label.append(avatar(p), el('strong', p.name), check);
        list.append(label);
      }
      name.hidden = selected.size < 2;
      groupNotice.hidden = selected.size < 2 || home.groups === true;
      next.disabled = !selected.size || !groupNotice.hidden;
      next.textContent = selected.size > 1 ? 'Create group' : 'Start chat';
    }
    query.oninput = update;
    g.append(query, list, name, groupNotice, next);
    update();
    if (!friends().length)
      g.append(el('p', 'Add friends with a profile link first.'));
    query.focus();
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
      planner.reflectView();
      if ($('accountDialog').open) profileContacts();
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
  function originalListId(list) {
    return (list.sharedRoom && base(list.sharedRoom)?.data?.id) || list.id;
  }
  window.addEventListener('domino-habit', (e) => {
    if (!home) return;
    for (const h of home.habits.filter(
      (h) =>
        h.data.row === e.detail &&
        h.data.status !== 'invited' &&
        (!h.data.list || h.data.list === originalListId(planner.list())) &&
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
    await refreshHome();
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
    if (
      !document.hidden &&
      home?.today &&
      home.today !== new Date().toISOString().slice(0, 10) &&
      page === 'habits' &&
      !chat &&
      $('socialDialog').open &&
      !$('habitEditor')
    ) {
      refreshHome()
        .then(() => {
          if (page === 'habits' && !chat && !$('habitEditor')) draw();
        })
        .catch((e) => status(e.message));
    }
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
          if (
            $('socialDialog').open &&
            !chat &&
            !$('habitEditor') &&
            !$('conversationEditor') &&
            !$('messageSearch')?.matches(':focus')
          )
            draw();
        })
        .catch((e) => status(e.message));
      return;
    }
    if (m.sender !== idOf() && ['message', 'reaction'].includes(m.type))
      ui.sound(m.type === 'message' ? 'receive' : 'reaction');
    if (chat !== m.room || !$('socialDialog').open) {
      if (
        m.type === 'message' &&
        $('socialDialog').open &&
        !chat &&
        page === 'inbox'
      )
        refreshHome()
          .then(draw)
          .catch((e) => status(e.message));
      return;
    }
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
    const openActions = new Set(
      [...thread.querySelectorAll('.bubble-actions[open]')].map(
        (menu) => menu.dataset.message,
      ),
    );
    thread.replaceChildren();
    const all = [
      ...new Map(
        [...older, ...lastChat.messages].map((m) => [m.id, m]),
      ).values(),
    ];
    for (const m of all) {
      const box = el('article', null, 'chat-message'),
        sender = memberCache.get(m.sender)?.name || 'Friend';
      const mine = m.sender === idOf();
      box.classList.toggle('outgoing', mine);
      const head = el('div', null, 'message-byline');
      head.append(
        avatar(memberCache.get(m.sender)),
        el('strong', mine ? 'You' : sender),
        el(
          'time',
          new Date(m.at).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit',
          }),
        ),
      );
      head.title = new Date(m.at).toLocaleString();
      box.append(head);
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
      const actions = el('details', null, 'bubble-actions'),
        summary = el('summary', '···');
      actions.dataset.message = m.id;
      actions.open = openActions.has(m.id);
      summary.setAttribute('aria-label', 'Message actions');
      actions.append(summary, line);
      box.append(actions);
      for (const [emoji, users] of Object.entries(m.reactions || {}))
        if (users.length) {
          const reaction = button(emoji + ' ' + users.length, async () => {
            await call('react', { room: chat, msg: m.id, emoji });
            ui.sound('react');
            await refreshChat();
          });
          reaction.className = 'reaction-chip';
          box.append(reaction);
        }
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
    launchMessenger();
    panelTitle();
    $('socialDialog').classList.add('in-thread');
    status('');
    chat = room;
    reply = '';
    older = [];
    lastChat = null;
    content.replaceChildren();
    const g = group(title),
      thread = el('div', null, 'messages');
    thread.id = 'thread';
    const head = g.querySelector('h3');
    head.className = 'conversation-title';
    const back = button('‹', () => {
      page = 'inbox';
      draw();
    });
    back.setAttribute('aria-label', 'Back to inbox');
    head.prepend(back, avatar({ name: title }));
    g.classList.add('conversation');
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
    form.className = 'messenger-compose';
    input.rows = 1;
    input.setAttribute('aria-label', 'Message');
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    };
    gif.hidden = true;
    gif.setAttribute('aria-label', 'GIF link');
    const attach = button('GIF', () => {
      gif.hidden = !gif.hidden;
      if (!gif.hidden) gif.focus();
    });
    attach.className = 'gif-toggle';
    form.append(gif, attach, input, send);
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
  const DAY = 86400000;
  const reportLabel = (period) => (period === DAY ? 'Daily' : 'Weekly');
  function habitField(caption, control) {
    const label = el('label', null, 'habit-field');
    label.append(el('span', caption), control);
    return label;
  }
  function habitEditor() {
    const list = planner.list();
    content.replaceChildren();
    const editor = group('New shared habit');
    editor.id = 'habitEditor';
    const source = choice(
      [
        ['', 'Create a new habit'],
        ...list.rows
          .filter((r) => r.habit)
          .map((r) => [r.id, r.text || r.completedText || 'Untitled habit']),
      ],
      'Planner habit',
    );
    const title = el('input');
    title.placeholder = 'e.g. Take a walk after lunch';
    title.maxLength = 150;
    source.onchange = () => {
      if (source.value) title.value = source.selectedOptions[0].text;
    };
    const peer = friendSelect();
    const mode = choice(
      [
        ['together', 'Practice together'],
        ['report', 'Send progress reports'],
      ],
      'Sharing mode',
    );
    const frequency = choice(
      [
        ['daily', 'Every day'],
        ['weekly', 'Every week'],
      ],
      'Report frequency',
    );
    const cadence = habitField('Report frequency', frequency);
    const description = el('p', null, 'habit-help');
    function updateMode() {
      cadence.hidden = mode.value !== 'report';
      description.textContent =
        mode.value === 'report'
          ? 'You check in. Your partner gets a summary in your direct messages.'
          : 'Each of you checks in separately. Both of you can see the week fill in.';
    }
    mode.onchange = updateMode;
    updateMode();
    const submit = button(
      home.habitsVersion >= 2 ? 'Send invitation' : 'Share habit',
      async () => {
        if (!title.value.trim()) {
          title.focus();
          throw Error('Give your habit a name.');
        }
        if (!peer.value) throw Error('Add a friend to share this habit.');
        await call('habit', {
          title: title.value.trim(),
          row: source.value,
          list: originalListId(list),
          peer: peer.value,
          mode: mode.value,
          period: frequency.value,
        });
        await refreshHome();
        if ($('habitEditor') === editor) {
          draw();
          status(
            home.habitsVersion >= 2
              ? 'Habit invitation sent.'
              : 'Habit shared.',
          );
        }
      },
    );
    submit.classList.add('btn-primary');
    editor.append(
      habitField('Planner habit', source),
      habitField('Habit name', title),
      habitField('Partner', peer),
      habitField('Sharing mode', mode),
      description,
      cadence,
      submit,
      button('Cancel', draw),
    );
    if (!friends().length) {
      submit.disabled = true;
      editor.append(
        button('Find friends', () => {
          page = 'people';
          draw();
        }),
      );
    }
    title.focus();
  }
  function weekGrid(habit, participants) {
    const table = el('table', null, 'habit-week');
    table.append(el('caption', 'Last 7 days · UTC'));
    const head = table.createTHead().insertRow();
    head.append(el('th', 'Person'));
    const dates = [];
    const today = Date.parse(home.today + 'T00:00:00Z');
    for (let offset = 6; offset >= 0; offset--) {
      const date = new Date(today - offset * DAY),
        key = date.toISOString().slice(0, 10);
      dates.push(key);
      const th = el(
        'th',
        date.toLocaleDateString(undefined, {
          weekday: 'narrow',
          timeZone: 'UTC',
        }),
      );
      th.scope = 'col';
      th.title = key;
      if (!offset) th.className = 'today';
      head.append(th);
    }
    const body = table.createTBody();
    for (const person of participants) {
      const tr = body.insertRow(),
        name = person.id === idOf() ? 'You' : person.name;
      const label = el('th', name);
      label.scope = 'row';
      label.title = name;
      tr.append(label);
      const done = new Set(
        habit.checks.filter((c) => c.user === person.id).map((c) => c.day),
      );
      for (const date of dates) {
        const cell = tr.insertCell(),
          mark = el(
            'span',
            done.has(date) ? '✓' : '·',
            done.has(date) ? 'done' : '',
          );
        mark.setAttribute(
          'aria-label',
          date + (done.has(date) ? ', checked in' : ', no check-in'),
        );
        mark.title = mark.getAttribute('aria-label');
        cell.append(mark);
      }
    }
    return table;
  }
  async function changeHabit(op, h, args) {
    await call(op, { habit: h.id, ...args });
    await refreshHome();
    if (page === 'habits' && !chat && !$('habitEditor')) draw();
  }
  function habitCard(h) {
    const owner = h.owner === idOf(),
      together = h.mode === 'together',
      pending = h.data.status === 'invited';
    const partner = home.people.find(
      (p) => p.id === (owner ? h.peer : h.owner),
    ) || { id: owner ? h.peer : h.owner, name: 'Partner' };
    const card = el('article', null, 'habit-card');
    const header = el('header'),
      info = el('div');
    info.append(
      el(
        'small',
        together ? 'Practice together' : reportLabel(h.period) + ' report',
      ),
      el('h4', h.data.title),
    );
    header.append(info, avatar(partner));
    card.append(header);
    card.append(
      el(
        'p',
        pending
          ? (owner ? 'Invitation sent to ' : 'Invitation from ') + partner.name
          : (together ? 'With ' : owner ? 'Reporting to ' : 'Reports from ') +
              partner.name,
        'habit-partner',
      ),
    );
    const actions = el('div', null, 'habit-actions');
    const action = (text, op) => button(text, () => changeHabit(op, h));
    if (pending && !owner) {
      const accept = action('Accept invitation', 'habitAccept');
      accept.classList.add('btn-primary');
      actions.append(accept, action('Decline', 'habitDecline'));
    } else if (!pending) {
      if (home.habitsVersion >= 2 && (owner || together))
        card.append(weekGrid(h, together ? [home.me, partner] : [home.me]));
      if (owner || together) {
        const checked = h.checks?.some(
          (c) => c.user === idOf() && c.day === home.today,
        );
        const toggle = action(
          checked ? 'Undo today’s check-in' : 'Check in today',
          checked ? 'uncheck' : 'check',
        );
        toggle.classList.add(checked ? 'habit-checked' : 'btn-primary');
        actions.append(toggle);
      }
      if (!together && h.due) {
        const when = new Date(h.due).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'UTC',
        });
        card.append(el('p', 'Next report · ' + when + ' UTC', 'habit-help'));
      }
      actions.append(
        button('Message partner', () => openChat(h.room, partner.name)),
      );
    }
    card.append(actions);
    if (home.habitsVersion >= 2 && (owner || !pending)) {
      const menu = el('details', null, 'habit-manage');
      menu.append(
        el('summary', pending ? 'Invitation options' : 'Manage habit'),
      );
      if (!pending && owner && !together) {
        const frequency = choice(
          [
            ['daily', 'Daily'],
            ['weekly', 'Weekly'],
          ],
          'Report cadence',
        );
        frequency.value = h.period === DAY ? 'daily' : 'weekly';
        menu.append(
          habitField('Report cadence', frequency),
          button('Save cadence', () =>
            changeHabit('habitCadence', h, { period: frequency.value }),
          ),
        );
      }
      const confirm = el('div', null, 'habit-confirm');
      confirm.hidden = true;
      const end = button(
        pending ? 'Cancel invitation' : 'End shared habit',
        () => {
          confirm.hidden = false;
        },
      );
      confirm.append(
        el(
          'p',
          pending
            ? 'Withdraw this invitation?'
            : 'End this habit for both people? Your planner task stays in place.',
        ),
        action(pending ? 'Withdraw invitation' : 'End for both', 'habitStop'),
        button('Keep habit', () => {
          confirm.hidden = true;
        }),
      );
      menu.append(end, confirm);
      card.append(menu);
    }
    return card;
  }
  function drawHabits() {
    const box = group('Your habits');
    box.classList.add('habit-board');
    const create = button('＋ New habit', habitEditor);
    create.classList.add('btn-primary');
    box.append(create);
    const invites = home.habits.filter((h) => h.data.status === 'invited');
    const active = home.habits.filter((h) => h.data.status !== 'invited');
    for (const [heading, items] of [
      ['Invitations', invites],
      ['Active habits', active],
    ]) {
      if (items.length)
        box.append(
          el('h4', heading + ' · ' + items.length, 'habit-section'),
          ...items.map(habitCard),
        );
    }
    if (!home.habits.length) {
      box.append(
        el(
          'p',
          'Start a habit with a friend, or send them regular progress reports.',
          'empty-inbox',
        ),
      );
    }
    if (!(home.habitsVersion >= 2))
      box.append(
        el(
          'p',
          'Invitation controls and the seven-day history become available when the sync service is updated.',
          'habit-help',
        ),
      );
  }
  function draw() {
    if (!home) return;
    chat = '';
    content.replaceChildren();
    status('');
    panelTitle(page === 'habits');
    $('socialDialog').dataset.page = page;
    $('socialDialog').classList.remove('in-thread');
    for (const tab of ['inbox', 'people', 'rooms', 'habits'])
      $(tab + 'Tab').setAttribute('aria-pressed', String(page === tab));
    if (page === 'inbox') {
      const box = group('Conversations'),
        query = el('input');
      query.id = 'messageSearch';
      query.type = 'search';
      query.placeholder = 'Search conversations';
      query.setAttribute('aria-label', query.placeholder);
      const list = el('div', null, 'inbox-list');
      box.append(query, list);
      function show() {
        list.replaceChildren();
        for (const r of home.rooms
          .filter((r) => r.accepted)
          .sort((a, b) => (b.at || 0) - (a.at || 0))) {
          const title = conversationName(r);
          if (!title.toLowerCase().includes(query.value.toLowerCase()))
            continue;
          const person =
            r.kind === 'dm'
              ? friends().find((p) => r.id.split('.').includes(p.id))
              : null;
          const row = contactRow(
            title,
            r.preview ||
              { dm: 'Direct message', list: 'List chat', group: 'Group chat' }[
                r.kind
              ],
            person,
            () => openChat(r.id, title),
            r.at
              ? new Date(r.at).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })
              : '',
          );
          row.classList.toggle('unread', !!r.unread);
          list.append(row);
        }
        if (!list.children.length)
          list.append(
            el(
              'p',
              query.value
                ? 'No matching conversations.'
                : 'Your conversations will appear here.',
              'empty-inbox',
            ),
            button('New conversation', composeConversation),
          );
      }
      query.oninput = show;
      show();
    } else if (page === 'people') {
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
            data.roomView = planner.view(list);
            room = await call('share', { data });
            remember(room, { data, rev: 0 });
            list.roomView = data.roomView;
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
      drawHabits();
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
      return 'Copy this profile link: ' + url.href;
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
  async function openPanel(section = 'inbox') {
    launchMessenger();
    panelTitle(section === 'habits');
    $('socialDialog').dataset.page = section;
    page = section;
    chat = '';
    $('socialDialog').classList.remove('in-thread');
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
          button('Open Profile', () => {
            $('socialDialog').close();
            $('accountBtn').click();
          }),
        );
    }
  }
  $('communityBtn').onclick = () => openPanel();
  $('navHabits').onclick = () => openPanel('habits');
  $('closeMessenger').onclick = () => $('socialDialog').close();
  $('socialDialog').addEventListener('close', () => {
    chat = '';
    chatSeq++;
    document.body.classList.remove('messenger-open');
  });
  $('newChat').onclick = () => {
    $('socialDialog').classList.remove('in-thread');
    composeConversation();
  };
  $('profileCompose').onclick = async () => {
    await openPanel();
    if (home) composeConversation();
  };
  $('profileInbox').onclick = () => $('communityBtn').click();
  $('accountBtn').addEventListener('click', async () => {
    profileContacts();
    if (session) {
      try {
        await refreshHome();
        profileContacts();
      } catch (e) {
        $('profileNetwork').append(el('p', e.message));
      }
    }
  });
  for (const tab of ['inbox', 'people', 'rooms', 'habits'])
    $(tab + 'Tab').onclick = () => {
      page = tab;
      draw();
    };
  function profileRoute() {
    const match = location.hash.match(/^#profile=([\w-]+)$/);
    if (match && root) viewProfile(match[1]);
  }
  window.addEventListener('hashchange', profileRoute);
  window.dominoSocial = {
    publish,
    async openLists() {
      await openPanel('rooms');
    },
    owns: (room) =>
      !!home && home.rooms.some((r) => r.id === room && r.owner === home.me.id),
  };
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
