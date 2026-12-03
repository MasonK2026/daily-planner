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
  let passwordSupport;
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
    $('passwordForm').hidden = !!account?.username || passwordSupport === false;
    $('passwordOptions').hidden = $('passwordForm').hidden;
    $('phoneForm').hidden = !!account;
    $('passwordLogin').hidden = !!account;
    $('passwordRegister').textContent = account ? 'Add username to this account' : 'Create account';
    $('guestAccount').hidden = !!account;
    $('memberAccount').hidden = !account;
    $('syncConflict').hidden = !conflict;
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(sync, 800); }
  window.plannerAccounts = {
    session: () => account?.key || '',
    async enter(key) { const online=await api('GET',key);persist({...online,key,dirty:false});refreshPlanner();status('Signed in.'); },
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

  $('accountBtn').onclick = async () => {
    $('accountDialog').showModal();
    if (!endpoint || passwordSupport === true) return;
    try {
      const response = await fetch(endpoint + '/auth', {cache:'no-store'});
      if (response.ok) passwordSupport = true;
      else if (response.status === 404) {
        passwordSupport = false;
        if (!account) {
          $('guestAccount').querySelector('details').open = true;
          status('Use your account key. Username sign-in will be available after the sync service update.');
        }
      }
      $('passwordForm').hidden = !!account?.username || passwordSupport === false;
    } catch { /* Existing accounts can keep working offline. */ }
  };
  $('accountDialog').onclose = () => {
    $('shownKey').hidden = true;
    $('shownKey').value = $('accountKey').value = $('password').value = '';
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
  $('passwordForm').onsubmit = event => {
    event.preventDefault();
    const mode = event.submitter?.id === 'passwordRegister' || account ? 'register' : 'login';
    action(async () => {
      if (!endpoint) throw new Error('Configure the sync service to enable account sign-in.');
      const username = $('username').value.trim().toLowerCase();
      const password = $('password').value;
      const supported = await fetch(endpoint + '/auth', {cache:'no-store'});
      if (!supported.ok) throw new Error('Username sign-in needs a sync service update. Account keys are still available.');
      let key = account?.key;
      if (mode === 'register' && !key) {
        const data = JSON.parse(localStorage.getItem(guestKey));
        const created = await api('POST', null, {revision:0, data});
        key = created.key;
      }
      const response = await fetch(endpoint + '/auth', {method:'POST', cache:'no-store',
        headers:{'Content-Type':'application/json', ...(key && {Authorization:'Bearer ' + key})},
        body:JSON.stringify({mode, username, password})});
      if (!response.ok) throw new Error(({401:'Username or password was incorrect.',409:'That username is already registered.',
        429:'Too many attempts. Try again in five minutes.'})[response.status] || 'Could not complete account request.');
      const result = await response.json();
      key = result.key || key;
      if (account && account.key === key) persist({...account,username});
      else persist({...await api('GET',key),key,username,dirty:false});
      $('password').value = '';
      refreshPlanner();
      status('Signed in as ' + username + '.');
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
    if (!confirm(account.username ? 'Sign out on this device?' : 'Sign out on this device? You need your saved account key to sign back in.')) return;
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
