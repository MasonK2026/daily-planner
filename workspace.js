(() => {
  const $ = (id) => document.getElementById(id);
  const icons = {
    habits:
      'M3 12a9 9 0 0 1 15-7l2 2 M20 3v4h-4 M21 12a9 9 0 0 1-15 7l-2-2 M4 21v-4h4 M9 12l2 2 4-4',
    planner: 'M4 4h16v16H4z M4 9h16 M9 9v11',
    messages: 'M21 12a8 8 0 0 1-8 8H4l1.5-4A8 8 0 1 1 21 12z M8 11h8 M8 14h5',
    profile: 'M4 21c0-4 3-7 8-7s8 3 8 7 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
    settings:
      'M4 7h6m5 0h5M4 17h11m4 0h1 M14 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
    lists: 'M8 5h12M8 12h12M8 19h12 M4 5h.01M4 12h.01M4 19h.01',
    marks: 'M3 6h18M6 12h12M10 18h4',
    history: 'M4 7a9 9 0 1 1-1 8M3 3v5h5M12 7v6l3 2',
    sheet: 'M6 3h9l4 4v14H6z M15 3v5h4M9 13h6M9 17h6',
    tools: 'M3 4h18v16H3z M9 4v16',
    share:
      'M8 13l8-5m-8 5 8 4 M7 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M20 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M20 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  };
  function icon(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      path = document.createElementNS(svg.namespaceURI, 'path');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24',
      width: '18',
      height: '18',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.7,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': true,
    }))
      svg.setAttribute(k, v);
    path.setAttribute('d', icons[key]);
    svg.append(path);
    return svg;
  }
  for (const [id, key] of Object.entries({
    messengerGlyph: 'messages',
    navPlanner: 'planner',
    navHabits: 'habits',
    navMessages: 'messages',
    navProfile: 'profile',
    shelfSettings: 'settings',
    preferencesBtn: 'settings',
    communityBtn: 'messages',
    accountBtn: 'profile',
    mobileTools: 'tools',
    shareListTop: 'share',
  }))
    $(id).prepend(icon(key));
  document
    .querySelectorAll('#shelfGroups summary')
    .forEach((s, i) =>
      s.prepend(icon(['lists', 'marks', 'history', 'sheet'][i])),
    );
  for (const b of document.querySelectorAll('[data-list-view]'))
    b.onclick = () =>
      dominoPlanner.setView({ taskOnly: b.dataset.listView === 'tasks' });
  $('shareListTop').onclick = () => window.dominoSocial.openLists();
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      !document.querySelector('dialog:modal,.modal-backdrop:not([hidden])') &&
      $('socialDialog').open
    )
      $('socialDialog').close();
  });
  const stats = document.createElement('details'),
    caption = document.createElement('summary');
  caption.textContent = 'List statistics';
  stats.append(caption, $('statsBar'));
  $('shelfGroups').append(stats);
})();
