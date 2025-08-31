/* SDSL Hosted Superadmin Auth + API helper */
(function(global){
  const LS_KEY = 'sdsl_auth_token';
  function getToken(){ try { return localStorage.getItem(LS_KEY) || ''; } catch { return ''; } }
  function setToken(t){ if (t) localStorage.setItem(LS_KEY, t); }
  function clearToken(){ localStorage.removeItem(LS_KEY); }

  // If token is passed via URL (?sdsl_token=...), persist it immediately and clean the URL
  try{
    const usp = new URLSearchParams((location && location.search) || '');
    const urlToken = (usp.get('sdsl_token') || '').trim();
    if (urlToken && !getToken()){
      setToken(urlToken);
      try{ broadcastToken(urlToken); }catch{}
      // remove sdsl_token from address bar without reload
      try{
        const u = new URL(location.href);
        u.searchParams.delete('sdsl_token');
        history.replaceState({}, '', u.toString());
      }catch{}
    }

  // On load, if a token already exists (e.g., from a prior session), notify background so popup UI updates
  try{
    const existing = getToken();
    if (existing){
      broadcastToken(existing);
    }
  }catch{}

  // Also persist GAS base and current school sub to chrome.storage.sync for popup/background
  try{
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync){
      // Sync GAS base so popup validates token against the same backend
      try{ if (global.SDSL_CFG && global.SDSL_CFG.GAS_BASE) chrome.storage.sync.set({ sdsl_gas_base: String(global.SDSL_CFG.GAS_BASE) }); }catch{}
      // Sync current school sub from URL ?sub= or last_sub for popup UI
      try{
        const usp0 = new URLSearchParams((location && location.search) || '');
        let sub0 = (usp0.get('sub') || '').trim().toLowerCase();
        if (!sub0){ try{ sub0 = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
        if (sub0){ chrome.storage.sync.set({ sdsl_school: { sub: sub0 } }); }
      }catch{}
    }
  }catch{}
  }catch{}

  // Notify any listeners (e.g., extension content script) that a token is available
  function broadcastToken(t){
    try{
      const msg = { type: 'SDSL_TOKEN', token: String(t||'') };
      // to same-window listeners
      try{ window.postMessage(msg, '*'); }catch{}
      // to opener (if login was in a popup)
      try{ if (window.opener) window.opener.postMessage(msg, '*'); }catch{}
      // to extension background (only works on extension pages, not localhost)
      try{ if (chrome && chrome.runtime && chrome.runtime.sendMessage){ chrome.runtime.sendMessage({ type:'sdsl_set_token', token: String(t||'') }, ()=>{ void (chrome.runtime && chrome.runtime.lastError); }); } }catch{}
    }catch{}
  }

  // Bootstrap: if token exists in chrome.storage.sync (set by content script on dev/hosted site), mirror into localStorage once
  try{
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync){
      chrome.storage.sync.get(['sdsl_auth_token'], (o)=>{
        try{
          const t = o && o['sdsl_auth_token'];
          const cur = getToken();
          if (t && !cur){ setToken(t); }
        }catch{}
      });
      // Live sync: react to token changes broadcast from background
      try{
        chrome.runtime.onMessage.addListener((msg)=>{
          try{
            if (!msg || !msg.type) return;
            if (msg.type === 'sdsl_token_updated' && msg.token){ setToken(String(msg.token)); }
            if (msg.type === 'sdsl_token_cleared'){ clearToken(); }
          }catch{}
        });
      }catch{}
    }
  }catch{}

  // If a token already exists on page load (e.g., auto sign-in), broadcast it so the extension can capture it
  try{ const existing = getToken(); if (existing) broadcastToken(existing); }catch{}

  async function apiFetch(pathOrUrl, init){
    const base = (global.SDSL_CFG && global.SDSL_CFG.GAS_BASE) || '';
    const url = /^https?:/i.test(pathOrUrl) ? pathOrUrl : (base + pathOrUrl);
    const headers = Object.assign({}, (init && init.headers) || {}, {
      'Authorization': 'Bearer ' + getToken()
    });
    const opts = Object.assign({ method:'GET', headers, mode:'cors', redirect:'follow' }, init || {});
    try{
      const res = await fetch(url, opts);
      try{ console.debug('[SDSLAuth] apiFetch', { url, status: res.status }); }catch{}
      return res;
    }catch(e){
      try{ console.warn('[SDSLAuth] apiFetch error', { url, error: String(e) }); }catch{}
      throw e;
    }
  }

  async function requireAuth(loginPath){
    const lp = loginPath || (global.SDSL_CFG && global.SDSL_CFG.LOGIN_PATH) || '/ai/login.html';
    if (global.SDSL_CFG && global.SDSL_CFG.DEV_SKIP_AUTH) { return null; }
    // In local dev, do not enforce redirects at all
    try{
      const host0 = (location && location.hostname) || '';
      const isLocal0 = (host0 === 'localhost' || host0 === '127.0.0.1');
      if (isLocal0) return null;
    }catch{}
    let t = getToken();
    if (!t){
      // Give Google auto sign-in a moment to populate
      await new Promise(r=> setTimeout(r, 800));
      t = getToken();
      if (!t){
        // If this page is superadmin, request admin login explicitly
        try{
          const isSuperadminPage = (location && /\/superadmin\.html(\b|$)/.test(location.pathname));
          const u = new URL(lp, location.origin);
          // Propagate sub (from current URL or storage) and ext=1 so login knows context
          try{
            const params = new URLSearchParams((location && location.search) || '');
            let sub = (params.get('sub') || '').trim().toLowerCase();
            if (!sub){ try{ sub = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
            if (!sub){ try{ const s = JSON.parse(localStorage.getItem('sdsl_school')||'null'); if (s && s.sub) sub = String(s.sub).toLowerCase(); }catch{} }
            if (sub) u.searchParams.set('sub', sub);
            u.searchParams.set('ext', '1');
          }catch{}
          if (isSuperadminPage) u.searchParams.set('admin', '1');
          location.href = u.toString();
        }catch{ location.href = lp; }
        return;
      }
    }
    const host = (location && location.hostname) || '';
    const isLocal = (host === 'localhost' || host === '127.0.0.1');
    // In local dev, trust presence of token to avoid GAS-based sign-out loops
    if (isLocal) { return null; }
    // Try authCheck with a timeout. Only sign out on explicit unauthorized.
    try{
      const controller = new AbortController();
      const to = setTimeout(()=> controller.abort(), 4000);
      const res = await apiFetch('?action=authCheck', { signal: controller.signal });
      clearTimeout(to);
      // If backend rejects (401/403), treat as unauthorized
      if (res && (res.status === 401 || res.status === 403)) throw new Error('unauthorized');
      const data = await res.json().catch(()=>null);
      try{ console.debug('[SDSLAuth] requireAuth authCheck', { status: res && res.status, data }); }catch{}
      if (data && data.ok) return data;
      // If response parsed but not ok, only sign out if it explicitly says not ok
      if (data && data.ok === false) throw new Error('unauthorized');
      // For any other network/content issues, stay signed in silently
      return null;
    }catch(e){
      try{ console.warn('[SDSLAuth] requireAuth error', String(e)); }catch{}
      if ((e && (''+e).includes('unauthorized'))) {
        clearToken();
        location.href = lp;
      }
      // else network/CORS/timeout: do nothing, keep token
    }
  }

  async function onCredential(response){
    try{
      // Enforce extension-origin except on localhost (dev convenience)
      try{
        const host = (location && location.hostname) || '';
        const isLocal = (host === 'localhost' || host === '127.0.0.1');
        const p = new URLSearchParams((location && location.search) || '');
        const ext = (p.get('ext') || '').trim();
        if (!isLocal && ext !== '1'){
          const el = document.getElementById('login-msg');
          if (el) el.textContent = 'Please open the login from the browser extension while on your school\'s admin dashboard.';
          return;
        }
      }catch{}
      const cred = response && response.credential;
      const idToken = cred || (response && response.idToken);
      if (!idToken) throw new Error('No token');
      setToken(idToken);
      // Immediately broadcast for the extension content script to persist
      broadcastToken(idToken);
      // If login URL contains ?sub=..., persist the school immediately so dashboard shows Connected
      try{
        const params = new URLSearchParams((location && location.search) || '');
        const sub = (params.get('sub') || '').trim().toLowerCase();
        if (sub){
          try{ localStorage.setItem('sdsl_school', JSON.stringify({ sub })); }catch{}
          try{ localStorage.setItem('sdsl_last_sub', sub); }catch{}
          try{ if (typeof chrome !== 'undefined' && chrome.runtime) chrome.runtime.sendMessage({ type:'sdsl_set_school', school: { sub } }, ()=>{}); }catch{}
          // Also postMessage so any content script listeners can pick it up
          try{ window.postMessage({ type:'SDSL_LINK', sub }, '*'); }catch{}
        }
      }catch{}
      // Role-aware redirect: try authCheck first
      (async ()=>{
        try{
          if (global.SDSL_CFG && global.SDSL_CFG.DEV_SKIP_AUTH){
            const redir = (global.SDSL_CFG && global.SDSL_CFG.POST_LOGIN_REDIRECT) || '/ai/dashboard.html';
            const u = new URL(redir, location.origin);
            try{
              const params = new URLSearchParams((location && location.search) || '');
              let sub = (params.get('sub') || '').trim().toLowerCase();
              if (!sub){ try{ sub = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
              const ext = (params.get('ext') || '').trim();
              if (sub) u.searchParams.set('sub', sub);
              if (ext) u.searchParams.set('ext', ext);
            }catch{}
            location.href = u.toString(); return;
          }
          const host = (location && location.hostname) || '';
          const isLocal = (host === 'localhost' || host === '127.0.0.1');
          const params = new URLSearchParams((location && location.search) || '');
          const wantAdmin = params.get('admin') === '1';
          let subParam = (params.get('sub') || '').trim().toLowerCase();
          if (!subParam){ try{ subParam = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
          const extParam = (params.get('ext') || '').trim();
          if (isLocal){
            // On localhost, include sdsl_token in URL so content script can also capture via URL param
            const dest = wantAdmin ? '/superadmin.html' : ((global.SDSL_CFG && global.SDSL_CFG.POST_LOGIN_REDIRECT) || '/ai/dashboard.html');
            const u = new URL(dest, location.origin);
            try{ u.searchParams.set('sdsl_token', idToken); }catch{}
            if (wantAdmin) try{ u.searchParams.set('admin', '1'); }catch{}
            if (subParam) try{ u.searchParams.set('sub', subParam); }catch{}
            if (extParam) try{ u.searchParams.set('ext', extParam); }catch{}
            location.href = u.toString();
            return;
          }
          const r = await apiFetch('?action=authCheck');
          const d = await r.json();
          // Heuristics: various backends may return role flags
          const isSuper = !!(d && (d.isSuperadmin || d.superadmin || d.role === 'superadmin'));
          const dest = wantAdmin ? '/superadmin.html' : '/ai/dashboard.html';
          const u = new URL(dest, location.origin);
          try{ u.searchParams.set('sdsl_token', idToken); }catch{}
          if (wantAdmin) try{ u.searchParams.set('admin', '1'); }catch{}
          if (subParam) try{ u.searchParams.set('sub', subParam); }catch{}
          if (extParam) try{ u.searchParams.set('ext', extParam); }catch{}
          location.href = u.toString();
        }catch{
          const params = new URLSearchParams((location && location.search) || '');
          const wantAdmin = params.get('admin') === '1';
          let subParam = (params.get('sub') || '').trim().toLowerCase();
          if (!subParam){ try{ subParam = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
          const extParam = (params.get('ext') || '').trim();
          const redir = wantAdmin ? '/superadmin.html' : ((global.SDSL_CFG && global.SDSL_CFG.POST_LOGIN_REDIRECT) || '/ai/dashboard.html');
          const u = new URL(redir, location.origin);
          try{ u.searchParams.set('sdsl_token', idToken); }catch{}
          if (wantAdmin) try{ u.searchParams.set('admin', '1'); }catch{}
          if (subParam) try{ u.searchParams.set('sub', subParam); }catch{}
          if (extParam) try{ u.searchParams.set('ext', extParam); }catch{}
          location.href = u.toString();
        }
      })();

      // Safety fallback: if still on login page, force redirect after a brief delay
      try{
        setTimeout(()=>{
          try{
            if (!/\/ai\/login\.html(\b|$)/.test(location.pathname)) return;
            const p = new URLSearchParams((location && location.search) || '');
            let sub = (p.get('sub') || '').trim().toLowerCase();
            if (!sub){ try{ sub = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
            const u = new URL('/ai/dashboard.html', location.origin);
            if (sub) u.searchParams.set('sub', sub);
            location.replace(u.toString());
          }catch{}
        }, 1500);
      }catch{}
    }catch(e){
      const el = document.getElementById('login-msg');
      if (el) el.textContent = 'Login failed: ' + e.message;
    }
  }

  function signOut(loginPath){
    clearToken();
    try{ if (global.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); }catch{}
    const lp = loginPath || (global.SDSL_CFG && global.SDSL_CFG.LOGIN_PATH) || '/ai/login.html';
    try{
      const isSuperadminPage = (location && /\/superadmin\.html(\b|$)/.test(location.pathname));
      const u = new URL(lp, (location && location.origin) || undefined);
      if (isSuperadminPage) u.searchParams.set('admin', '1');
      location.href = u.toString();
    }catch{ location.href = lp; }
  }

  global.SDSLAuth = { apiFetch, requireAuth, onCredential, signOut };
})(window);
