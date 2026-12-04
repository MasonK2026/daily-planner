(() => {
  const $ = (id) => document.getElementById(id);
  const planner = window.dominoPlanner;
  const prefs = () => planner.settings();
  const themes = {
    mono: ['#222226', '#f2f1f4'],
    violet: ['#6543af', '#cbb7ff'],
    jade: ['#176047', '#87dfb8'],
    blue: ['#215ca8', '#99caff'],
    rose: ['#a12d58', '#ffafd0'],
    amber: ['#805017', '#ffd29c'],
  };
  const fonts = {
    rounded: 'Domino, system-ui',
    sans: 'system-ui, sans-serif',
    serif: 'Georgia, serif',
    mono: 'ui-monospace, monospace',
  };
  const ranks =
    'Paper Wood Clay Stone Coal Copper Iron Bronze Silver Gold Platinum Titanium Pearl Topaz Sapphire Emerald Ruby Diamond Obsidian Mythic'.split(
      ' ',
    );
  const materials = [
    '#ccc8bb',
    '#ac7441',
    '#c67c64',
    '#919997',
    '#515661',
    '#bc734b',
    '#788492',
    '#ae8858',
    '#b2bfca',
    '#e5b43d',
    '#beccce',
    '#8296ac',
    '#dcccd9',
    '#e7a13e',
    '#417bd9',
    '#38ac7f',
    '#cf466a',
    '#8dd2eb',
    '#5a486e',
    '#bb71d5',
  ];
  const icons = [
    '▤',
    '▧',
    '◒',
    '⬟',
    '◆',
    '⬢',
    '⚒',
    '◈',
    '✦',
    '★',
    '⬡',
    '⬢',
    '●',
    '◇',
    '⬥',
    '❖',
    '♦',
    '♢',
    '◈',
    '✷',
  ];
  const system = matchMedia('(prefers-color-scheme: dark)');
  function theme() {
    const s = prefs(),
      root = document.documentElement;
    if (!s.joined) {
      s.joined = Date.now();
      planner.save();
    }
    const dark =
      s.colorMode === 'dark' || (s.colorMode === 'system' && system.matches);
    root.dataset.mode = dark ? 'dark' : 'light';
    root.dataset.motion = s.motion === false ? 'off' : 'on';
    const palette = themes[s.accent] || themes.mono;
    root.style.setProperty('--accent', palette[dark ? 1 : 0]);
    root.style.setProperty(
      '--blackout',
      s.accent && s.accent !== 'mono'
        ? 'color-mix(in srgb,' + palette[0] + ' 32%, #08080a)'
        : '#151518',
    );
    root.style.setProperty('--face', fonts[s.uiFont] || fonts.rounded);
    document.querySelector('meta[name=theme-color]').content = dark
      ? '#19191c'
      : '#ffffff';
  }
  let audio;
  function sound(kind) {
    if (prefs().sound === false || !navigator.userActivation?.hasBeenActive)
      return;
    try {
      audio ||= new AudioContext();
      audio.resume().catch(() => {});
      const notes = {
        complete: [520, 760],
        rank: [520, 660, 830],
        send: [470, 620],
        receive: [620, 470],
        react: [700, 870],
        reaction: [870, 700],
      }[kind] || [500];
      notes.forEach((freq, i) => {
        const t = audio.currentTime + i * 0.065,
          o = audio.createOscillator(),
          g = audio.createGain();
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.045, t + 0.009);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
        o.connect(g).connect(audio.destination);
        o.start(t);
        o.stop(t + 0.14);
      });
    } catch {}
  }
  const localProfile = () => {
    const s = prefs();
    if (!s.joined) {
      s.joined = Date.now();
      planner.save();
    }
    return {
      name: s.name || 'Planner friend',
      photo: s.photo || '',
      bio: s.bio || '',
      joined: s.joined,
      xp: s.game === false ? null : 5 * (s.awards || []).length,
    };
  };
  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function card(profile) {
    const box = el('article', null, 'profile-card'),
      top = el('div', null, 'card-top');
    const avatar = el('span', profile.name.slice(0, 1).toUpperCase(), 'avatar');
    if (/^data:image\/(png|jpeg|webp);base64,/.test(profile.photo || '')) {
      const img = el('img');
      img.src = profile.photo;
      img.alt = '';
      avatar.replaceChildren(img);
    }
    top.append(avatar, el('h3', profile.name));
    box.append(top);
    if (profile.joined)
      box.append(
        el(
          'p',
          'Joined ' +
            new Date(profile.joined).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            }),
        ),
      );
    if (profile.bio) box.append(el('p', profile.bio));
    if (Number.isFinite(profile.xp)) {
      const level = Math.min(19, Math.floor(profile.xp / 50)),
        badge = el('span', icons[level], 'material-badge');
      badge.style.setProperty('--material', materials[level]);
      const band = el('div', null, 'rank-band');
      band.append(
        badge,
        el('strong', ranks[level]),
        el('small', profile.xp + ' XP'),
      );
      box.append(band);
      if (level < 19) {
        const meter = el('progress');
        meter.max = 50;
        meter.value = profile.xp % 50;
        meter.setAttribute('aria-label', 'Progress to ' + ranks[level + 1]);
        box.append(meter);
      }
    }
    return box;
  }
  window.dominoReward = (list, row) => {
    const s = prefs();
    sound('complete');
    const id = list + '/' + row;
    if (s.game === false || (s.awards || []).includes(id)) return;
    (s.awards ||= []).push(id);
    const level = Math.min(19, Math.floor(s.awards.length / 10));
    if (s.awards.length % 10 === 0 && s.awards.length <= 190) {
      const badge = el(
        'div',
        '✦ ' + ranks[level] + ' · ' + s.awards.length * 5 + ' XP',
        'rank-toast',
      );
      document.body.append(badge);
      sound('rank');
      setTimeout(() => badge.remove(), 2600);
    }
  };
  function pane(name) {
    document
      .querySelectorAll('.settings-pane')
      .forEach((n) => (n.hidden = n.id !== name + 'Pane'));
    document
      .querySelectorAll('[data-pane]')
      .forEach((n) =>
        n.setAttribute('aria-pressed', String(n.dataset.pane === name)),
      );
    if (name === 'profile') {
      const p = localProfile();
      $('myCard').replaceChildren(card(p));
      $('displayName').value = p.name;
      $('bio').value = p.bio;
    }
  }
  for (const b of document.querySelectorAll('[data-pane]'))
    b.onclick = () => pane(b.dataset.pane);
  $('preferencesBtn').addEventListener('click', () => {
    const s = prefs();
    for (const [id, def] of Object.entries({
      colorMode: 'light',
      accent: 'mono',
      uiFont: 'rounded',
    }))
      $(id).value = s[id] || def;
    for (const id of ['motion', 'game', 'sound'])
      $(id).checked = s[id] !== false;
    pane('appearance');
  });
  for (const id of ['motion', 'game', 'sound', 'colorMode', 'accent', 'uiFont'])
    $(id).onchange = () => {
      prefs()[id] = $(id).type === 'checkbox' ? $(id).checked : $(id).value;
      planner.save();
      theme();
    };
  $('editProfile').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('displayName').value.trim(),
      bio = $('bio').value.trim();
    if (!name || bio.split(/\s+/).length > 250) {
      $('profileStatus').textContent =
        'Enter a name and a bio of up to 250 words.';
      return;
    }
    try {
      const file = $('photoFile').files[0];
      if (file) {
        const bmp = await createImageBitmap(file);
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const side = Math.min(bmp.width, bmp.height);
        c.getContext('2d').drawImage(
          bmp,
          (bmp.width - side) / 2,
          (bmp.height - side) / 2,
          side,
          side,
          0,
          0,
          128,
          128,
        );
        prefs().photo = c.toDataURL('image/jpeg', 0.84);
        bmp.close();
        $('photoFile').value = '';
      }
      Object.assign(prefs(), { name, bio });
      planner.save();
      pane('profile');
      $('profileStatus').textContent = 'Profile saved.';
      if (prefs().published && plannerAccounts.session())
        await window.dominoSocial.publish();
    } catch (e) {
      $('profileStatus').textContent = e.message;
    }
  };
  const creator = window.DOMINO_CREATOR;
  $('creatorCard').append(
    card({ ...creator, name: creator.name || 'domino creator' }),
  );
  if (creator.photo && /^https:\/\//.test(creator.photo)) {
    const img=el('img');img.alt='';img.src=creator.photo;
    $('creatorCard').querySelector('.avatar').replaceChildren(img);
  }
  for (const [key, label] of [
    ['email', 'Email'],
    ['cashApp', 'Cash App'],
    ['koFi', 'Ko-fi'],
  ]) {
    if (!creator[key]) continue;
    const link = el('a', label);
    link.href = key === 'email' ? 'mailto:' + creator[key] : creator[key];
    $('creatorCard').append(link);
  }
  $('profileEdit').onclick=()=>{
    $('accountDialog').close();
    $('preferencesBtn').click();
    pane('profile');
  };
  function renderOwnCard(){ $('profileOverview').replaceChildren(card(localProfile())); }
  $('accountBtn').addEventListener('click',renderOwnCard);
  window.addEventListener('planner-account-update',()=>{if($('accountDialog').open)renderOwnCard();});
  $('toolsClose').onclick = () => $('mobileTools').click();
  system.addEventListener('change', theme);
  window.addEventListener('domino-render', theme);
  window.addEventListener('planner-account-update', theme);
  window.dominoUI = { card, localProfile, sound, el };
  theme();
})();
