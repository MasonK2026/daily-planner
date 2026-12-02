(() => {
  'use strict';
  const endpoint = window.PLANNER_SYNC_URL?.replace(/\/$/, '');
  const slot = 'weekly-planner-account:' + location.pathname.replace(/index\.html$/, '');
  const $ = id => document.getElementById(id);
  const read = () => JSON.parse(localStorage.getItem(slot) || 'null');
  let account = read();
  let timer;
  let busy = false;
  let conflict;
  const guestKey = 'interactive_todo_planner_v1';

  function persist(next) {
    localStorage.setItem(slot, JSON.stringify(next));
    account = next;
  }
  function refreshPlanner() { window.dispatchEvent(new Event('planner-account-update')); }
  function status(message) {
    $('accountStatus').textContent = message;
    $('accountBtn').textContent = account ? (account.dirty ? 'Account · pending' : 'Account · synced') : 'Account';
    if (conflict) $('accountBtn').textContent = 'Resolve sync';
    $('guestAccount').hidden = !!account;
    $('memberAccount').hidden = !account;
    $('syncConflict').hidden = !conflict;
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(sync, 800); }
  window.plannerAccounts = {
    load(key) { return account ? JSON.stringify(account.data) : localStorage.getItem(key); },
    save(key, data) {
      if (!account) { localStorage.setItem(key, JSON.stringify(data)); return; }
      persist({...account, data: structuredClone(data), dirty: true});
      status('Saved on this device. Waiting to sync.');
      schedule();
    }
  };

  async function api(method, key, body) {
    const response = await fetch(endpoint + '/planner', {
      method, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000),
      headers: {...(key && {Authorization: 'Bearer ' + key}), ...(body && {'Content-Type':'application/json'})},
      ...(body && {body: JSON.stringify(body)})
    });
    if (!response.ok) {
      const error = new Error(({401:'Account key was not recognized.', 409:'Both devices have changes.',
        413:'Planner exceeds the sync size limit. Export a backup before reducing its size.'})[response.status] ||
        'Sync service unavailable. Your planner is saved on this device.');
      error.status = response.status;
      throw error;
    }
    return response.json();
  }
  function editing() {
    return document.activeElement?.matches('input:not(#shownKey), textarea, [contenteditable=true]') ||
      document.querySelector('.modal-backdrop:not([hidden])');
  }
  async function sync() {
    if (!account || busy || conflict || !endpoint || document.hidden) return;
    busy = true;
    const sent = account;
    try {
      if (sent.dirty) {
        const result = await api('PUT', sent.key, {revision:sent.revision, data:sent.data});
        if (account?.key !== sent.key) return;
        persist({...account, revision:result.revision, dirty: account !== sent});
      } else {
        const online = await api('GET', sent.key);
        if (account !== sent || editing()) return;
        if (online.revision !== sent.revision) {
          persist({...account, ...online});
          refreshPlanner();
        }
      }
      status(account.dirty ? 'New edits are waiting to sync.' : 'Planner synced.');
    } catch (error) {
      if (account?.key !== sent.key) return;
      if (error.status === 409) {
        conflict = true;
        status('Open Account to resolve competing edits.');
      } else status(error.status ? error.message : 'Connection unavailable. Sync will retry automatically.');
    } finally { busy = false; }
  }

  function backup(data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'planner-before-sync-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function action(fn) {
    if (busy) { status('Sync is in progress. Try again in a moment.'); return; }
    busy = true;
    try { await fn(); }
    catch (error) { status(error.message); }
    finally { busy = false; }
  }

  $('accountBtn').onclick = () => $('accountDialog').showModal();
  $('accountDialog').onclose = () => {
    $('shownKey').hidden = true;
    $('shownKey').value = $('accountKey').value = '';
    $('revealKey').textContent = 'Show account key';
  };
  $('createAccount').onclick = () => action(async () => {
    const data = JSON.parse(localStorage.getItem(guestKey));
    const result = await api('POST', null, {revision:0, data});
    persist({...result, data, dirty:false});
    refreshPlanner();
    status('Account created. Save your private key before signing out.');
    $('revealKey').click();
  });
  $('loginForm').onsubmit = event => {
    event.preventDefault();
    action(async () => {
      const key = $('accountKey').value.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Enter the full 64-character account key.');
      const online = await api('GET', key);
      persist({...online, key, dirty:false});
      $('accountKey').value = '';
      refreshPlanner();
      status('Signed in. Planner synced.');
    });
  };
  $('revealKey').onclick = () => {
    const field = $('shownKey');
    field.hidden = !field.hidden;
    field.value = field.hidden ? '' : account.key;
    $('revealKey').textContent = field.hidden ? 'Show account key' : 'Hide account key';
    if (!field.hidden) field.select();
  };
  $('logout').onclick = () => action(async () => {
    if (account.dirty) throw new Error('Sync pending changes before signing out.');
    if (!confirm('Sign out on this device? You need your saved account key to sign back in.')) return;
    localStorage.removeItem(slot);
    account = null;
    conflict = false;
    $('accountDialog').close();
    refreshPlanner();
    status('Signed out. Showing the device-only planner.');
  });
  for (const id of ['useLocal','useRemote']) {
    $(id).onclick = () => action(async () => {
      const online = await api('GET', account.key);
      if (id === 'useLocal') {
        backup(online.data);
        const result = await api('PUT', account.key, {revision:online.revision, data:account.data});
        persist({...account, revision:result.revision, dirty:false});
      } else {
        backup(account.data);
        persist({...account, ...online, dirty:false});
        refreshPlanner();
      }
      conflict = false;
      status('Conflict resolved. Planner synced.');
    });
  }
  window.addEventListener('storage', event => {
    if (event.key !== slot) return;
    account = read();
    conflict = false;
    $('accountDialog').close();
    refreshPlanner();
    status(account ? 'Account updated in another tab.' : 'Signed out.');
  });
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  setInterval(sync, 12000);
  status(endpoint ? (account ? 'Checking sync…' : 'Sign in to sync across devices.') :
    'Account sync needs a deployed sync service. Your device-only planner is available.');
  $('createAccount').disabled = $('loginForm').querySelector('button').disabled = !endpoint;
  schedule();
})();
