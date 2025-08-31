(function(){
  const DOMAIN_SUFFIX = '.gov.school.edu.sl';
  const GAS_BASE_FALLBACK = "https://script.google.com/macros/s/AKfycbwDxRt9lh6FaT4VaCZeweYpBf0pGvM8okkbZmsS4nhcTdWWHa8Inde646P7lbp4TGf5jA/exec";
  // Login target resolution:
  // - By default, open the DEV site login (Loom-style auth on site)
  // - Optionally override with chrome.storage.sync.set({ sdsl_login_base: 'http://localhost:3000' })
  async function getLoginUrl(sub){
    const override = await new Promise((resolve)=>{
      try{ chrome.storage.sync.get(['sdsl_login_base'], (o)=> resolve(o && o['sdsl_login_base'])); }
      catch{ resolve(undefined); }
    });
    // Use DEV login by default
    const ext = new URL('http://localhost:8000/ai/login.html');
    if (sub) ext.searchParams.set('sub', sub);
    // Allow override to be either a full login URL or just a base origin
    let ov = String(override || '').trim();
    if (!/^https?:\/\//i.test(ov)) return ext.toString();
    try{
      const u = new URL(ov);
      // Normalize vite dev ports to the static server default
      if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.port === '5174' || u.port === '5175')){
        u.hostname = 'localhost';
        u.port = '8000';
      }
      const isFull = /\/ai\/(login|signin)\b/.test(u.pathname);
      if (!isFull){
        // treat as base and append /ai/login.html
        u.pathname = (u.pathname.replace(/\/$/, '')) + '/ai/login.html';
      }
      if (sub) u.searchParams.set('sub', sub);
      return u.toString();
    }catch{
      return ext.toString();
    }
  } // Close the getLoginUrl() function properly

  // Account page (profile) on site (same base rules as login)
  async function getAccountUrl(sub){
    const override = await new Promise((resolve)=>{
      try{ chrome.storage.sync.get(['sdsl_login_base'], (o)=> resolve(o && o['sdsl_login_base'])); }
      catch{ resolve(undefined); }
    });
    const ext = new URL('http://localhost:8000/ai/user.html');
    if (sub) ext.searchParams.set('sub', sub);
    let ov = String(override || '').trim();
    if (!/^https?:\/\//i.test(ov)) return ext.toString();
    try{
      const u = new URL(ov);
      if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.port === '5174' || u.port === '5175')){
        u.hostname = 'localhost';
        u.port = '8000';
      }
      // Force account path
      u.pathname = (u.pathname.replace(/\/$/, '')) + '/ai/user.html';
      if (sub) u.searchParams.set('sub', sub);
      return u.toString();
    }catch{
      return ext.toString();
    }
  }

  async function verifyCode(sub, code){
    const base = await getGASBase();
    const r = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'verifyCode', sub, code })
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    try{ return await r.json(); }
    catch{ throw new Error('Invalid response'); }
  }

  const $ = (id)=>document.getElementById(id);
  const subInp = $('sub');
  const codeInp = $('code');
  const subRow = $('sub-row');
  const codeRow = $('code-row');
  const codeHelp = $('code-help');
  const titleEl = $('title');
  const descEl = $('desc');
  const btnContinue = $('btn-continue');
  const btnLogin = $('btn-login');
  const btnDisconnect = $('btn-disconnect');
  const btnAccount = $('btn-account');
  const statusEl = $('status');
  const successEl = $('success');
  const connMsgEl = $('conn-msg');
  const connLinkEl = $('conn-link');

  // UI state: 'sub' (enter subdomain) | 'code' (enter access code) | 'done' (connected)
  let mode = 'sub';
  let selectedSub = '';
  let onSchoolDomain = false;
  let hasAuth = false;

  function setStatus(msg, cls){
    statusEl.textContent = msg || '';
    statusEl.className = 'muted small ' + (cls || '');
  }

  async function getGASBase(){
    return new Promise((resolve)=>{
      try{
        chrome.storage.sync.get(['sdsl_gas_base'], (res)=>{
          resolve(res.sdsl_gas_base || GAS_BASE_FALLBACK);
        });
      }catch{ resolve(GAS_BASE_FALLBACK); }
    });
  }

  async function fetchWithRetry(url){
    const attempt = async (fullUrl) => {
      const r = await fetch(fullUrl, {
        method: 'GET',
        redirect: 'follow',
        credentials: 'omit',
        headers: {
          'Accept': 'application/json, text/plain;q=0.9, */*;q=0.8',
          'X-Requested-With': 'XMLHttpRequest'
        },
        cache: 'no-store'
      });
      return r;
    };

    // First attempt
    let r = await attempt(url + `&t=${Date.now()}`);
    if (r.ok) return r;

    // If first attempt failed (e.g., 302->503), try forcing authuser=0
    const u = new URL(url);
    u.searchParams.set('authuser', '0');
    u.searchParams.set('t', String(Date.now()));
    try { await new Promise(res => setTimeout(res, 250)); } catch(_) {}
    r = await attempt(u.toString());
    return r;
  }

  async function checkSchool(sub){
    const base = await getGASBase();
    const r = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'checkSchool', sub })
    });
    if (!r.ok) {
      let snippet = '';
      try { snippet = (await r.text()).slice(0,160); } catch(_){ }
      throw new Error(`HTTP ${r.status}${snippet ? ` — ${snippet}` : ''}`);
    }
    try { return await r.json(); }
    catch { throw new Error('Invalid JSON from server'); }
  }

  function saveLink(sub, code){
    return new Promise((resolve,reject)=>{
      try{
        chrome.storage.sync.set({ sdsl_school: { sub, code: code||'', linkedAt: Date.now() }}, ()=>{
          resolve(true);
        });
      }catch(e){ reject(e); }
    });
  }

  function switchToCodeUI(sub){
    mode = 'code';
    selectedSub = sub;
    // Update texts
    if (titleEl) titleEl.textContent = 'Enter access code';
    if (descEl) descEl.textContent = `Enter your ${sub}.gov.school.edu.sl access code`;
    // Toggle rows
    if (subRow) subRow.style.display = 'none';
    if (codeRow) codeRow.style.display = '';
    if (codeHelp) codeHelp.style.display = '';
    // Button label
    btnContinue.textContent = 'Connect';
    setStatus('');
    // Focus code input
    try { codeInp && codeInp.focus(); } catch(_) {}
    applyDomainGuard();
  }

  // Reflect account login state from extension storage
  function updateAccountUI(hasToken){
    try{
      hasAuth = !!hasToken;
      if (hasToken){
        if (btnAccount) btnAccount.style.display = '';
        if (btnLogin) { btnLogin.style.display = 'none'; btnLogin.textContent = 'Create account / Login'; }
      } else {
        if (btnAccount) btnAccount.style.display = 'none';
        if (btnLogin) { btnLogin.style.display = ''; btnLogin.textContent = 'Create account / Login'; }
      }
    }catch{}
  }

  // Validate token with backend; on invalid, clear it and update UI
  async function validateAndSyncAuth(){
    try{
      const base = await getGASBase();
      let token = await new Promise((resolve)=>{
        try{ chrome.storage.sync.get(['sdsl_auth_token'], (o)=> resolve((o && o.sdsl_auth_token) || '')); }
        catch{ resolve(''); }
      });
      if (!token){
        // Try to fetch token from the active tab (e.g., localhost dashboard) via executeScript
        try{
          const tabs = await new Promise((resolve)=> chrome.tabs.query({ active: true, currentWindow: true }, (ts)=> resolve(ts||[])));
          const t = tabs[0];
          if (t && t.id != null){
            const [{ result }] = await chrome.scripting.executeScript({
              target: { tabId: t.id },
              func: () => {
                try{ return localStorage.getItem('sdsl_auth_token') || ''; }catch{ return ''; }
              }
            });
            if (result){
              token = String(result);
              await new Promise((resolve)=> chrome.runtime.sendMessage({ type:'sdsl_set_token', token }, ()=> resolve()));
              // Also try to sync sub from URL if present
              try{
                const u = new URL(t.url||'');
                const sub = (u.searchParams.get('sub')||'').trim().toLowerCase();
                if (sub) chrome.storage.sync.set({ sdsl_school: { sub } });
              }catch{}
            }
          }
        }catch{}
      }
      if (!token){ updateAccountUI(false); return; }
      // Fast timeout to avoid blocking popup when offline
      const controller = new AbortController();
      const to = setTimeout(()=> controller.abort(), 3500);
      let res;
      try{
        res = await fetch(base + '?action=authCheck', {
          method: 'GET',
          headers: { 'Authorization': 'Bearer ' + token },
          signal: controller.signal,
        });
      }finally{ clearTimeout(to); }
      // Any non-2xx or explicit unauthorized → treat as signed out
      if (!res || !res.ok || res.status === 401 || res.status === 403){
        try{ chrome.storage.sync.remove(['sdsl_auth_token']); }catch{}
        updateAccountUI(false);
        return;
      }
      let data = null;
      try{ data = await res.json(); }catch{}
      if (!data || data.ok !== true){
        try{ chrome.storage.sync.remove(['sdsl_auth_token']); }catch{}
        updateAccountUI(false);
        return;
      }
      // ok === true → signed in
      updateAccountUI(true);
    }catch{
      // On network/timeout, err on the side of signed out to match your requirement
      try{ chrome.storage.sync.remove(['sdsl_auth_token']); }catch{}
      updateAccountUI(false);
    }
  }

  function showSuccess(sub){
    mode = 'done';
    // Hide input rows
    if (subRow) subRow.style.display = 'none';
    if (codeRow) codeRow.style.display = 'none';
    // Update text
    if (titleEl) titleEl.textContent = 'Connected';
    if (descEl) descEl.textContent = '';
    if (successEl) successEl.style.display = '';
    const url = `https://${sub}.gov.school.edu.sl`;
    if (connMsgEl) connMsgEl.textContent = `Connected to ${url}`;
    if (connLinkEl) { connLinkEl.href = url; connLinkEl.textContent = url; }
    // Buttons
    btnLogin.style.display = 'none';
    if (btnDisconnect) btnDisconnect.style.display = '';
    if (btnAccount) btnAccount.style.display = '';
    btnContinue.textContent = 'Sign out';
    setStatus('');
    applyDomainGuard();
  }

  function resetUI(){
    mode = 'sub';
    selectedSub = '';
    if (titleEl) titleEl.textContent = 'Connect your school';
    if (descEl) descEl.textContent = 'Enter your subdomain. We’ll detect if your school is registered.';
    if (successEl) successEl.style.display = 'none';
    if (codeRow) { codeRow.style.display = 'none'; if (codeInp) codeInp.value = ''; }
    if (codeHelp) codeHelp.style.display = 'none';
    if (subRow) { subRow.style.display = ''; }
    btnContinue.textContent = 'Continue';
    btnLogin.style.display = '';
    if (btnDisconnect) btnDisconnect.style.display = 'none';
    if (btnAccount) btnAccount.style.display = 'none';
    setStatus('');
    applyDomainGuard();
  }

  async function onContinue(){
    if (mode === 'done') {
      // Sign out: clear saved school and reset UI
      try { chrome.storage.sync.remove('sdsl_school', ()=>{}); } catch(_) {}
      resetUI();
      return;
    }
    if (mode === 'code') {
      const code = (codeInp && codeInp.value || '').trim();
      if (!code) { setStatus('Access code required.', 'err'); return; }
      if (!selectedSub) { setStatus('Missing school context. Please try again.', 'err'); return; }
      try{
        const res = await verifyCode(selectedSub, code);
        if (res && res.ok){
          await saveLink(selectedSub, code);
          showSuccess(selectedSub);
        } else {
          setStatus('Invalid access code. Ask your Head/Administrator for the current Connection Code.', 'err');
        }
      }catch(e){
        setStatus('Could not verify the code. Try again.', 'err');
      }
      return;
    }

    // mode === 'sub'
    const raw = (subInp && subInp.value || '').trim().toLowerCase();
    if (!raw) { setStatus('Please enter your subdomain (e.g., ses).', 'err'); return; }
    const sub = raw.replace(/[^a-z0-9-]/g,'');
    if (!sub) { setStatus('Invalid subdomain.', 'err'); return; }

    setStatus('Checking school…');
    try{
      const res = await checkSchool(sub);
      if (res && (res.exists || res.ok)){
        if (res.requiresCode){
          return switchToCodeUI(sub);
        }
        await saveLink(sub);
        showSuccess(sub);
      } else if (res && res.ok === true && !res.exists){
        setStatus(`School "${sub}" is not in our AI directory.`, 'err');
      } else {
        setStatus('Unexpected response.', 'err');
      }
    }catch(e){
      // Show concise error in UI and log full details for troubleshooting
      const msg = (e && e.message) ? e.message : 'Network error';
      setStatus(`Unable to reach server. ${msg}`, 'err');
      try { console.error('SDSL popup checkSchool error:', e); } catch(_) {}
    }
  }

  async function onLogin(){
    if (hasAuth){
      try{
        const sub = (subInp && subInp.value || '').trim().toLowerCase();
        const url = await getAccountUrl(sub);
        chrome.tabs.create({ url });
      }catch{
        try{ window.open(await getAccountUrl((subInp && subInp.value||'').trim().toLowerCase()), '_blank'); }catch{}
      }
      return;
    }
    const sub = (subInp && subInp.value || '').trim().toLowerCase();
    const url = await getLoginUrl(sub);
    try{ chrome.tabs.create({ url }); }
    catch{ window.open(url, '_blank'); }
  }

  async function onDisconnect(){
    try{
      await new Promise((resolve)=> chrome.storage.sync.remove('sdsl_school', ()=> resolve()));
    }catch{}
    resetUI();
  }

  btnContinue.addEventListener('click', onContinue);
  btnLogin.addEventListener('click', onLogin);
  if (btnAccount){
    btnAccount.addEventListener('click', async ()=>{
      try{
        const sub = (subInp && subInp.value || '').trim().toLowerCase();
        const url = await getAccountUrl(sub);
        chrome.tabs.create({ url });
      }catch{
        try{ window.open(await getAccountUrl((subInp && subInp.value||'').trim().toLowerCase()), '_blank'); }catch{}
      }
    });
  }
  if (btnDisconnect) btnDisconnect.addEventListener('click', onDisconnect);

  function applyDomainGuard(){
    // No domain gating for Connect or Login; always enabled
    btnContinue.disabled = false;
    btnLogin.disabled = false;
    if (btnAccount) btnAccount.disabled = false;
    // Clear domain-related helper if present
    if (statusEl && /Open a page on/.test(statusEl.textContent||'')) setStatus('');
  }

  // Pre-fill from storage if any; if school is already linked, show connected state
  try{
    chrome.storage.sync.get(['sdsl_school', 'sdsl_auth_token'], (res)=>{
      console.log('[popup] Storage on load:', res);
      const s = res.sdsl_school;
      const hasToken = !!(res.sdsl_auth_token);
      console.log('[popup] Has token:', hasToken, 'Has school:', !!(s && s.sub));
      
      if (s && s.sub){
        subInp.value = s.sub;
        showSuccess(s.sub);
      }
      
      // Update auth UI based on token presence
      updateAccountUI(hasToken);
    });
  }catch{}

  // Initialize auth state and subscribe to updates
  try{
    validateAndSyncAuth();
    chrome.runtime.onMessage.addListener((msg)=>{
      try{
        if (!msg || !msg.type) return;
        console.log('[popup] Received message:', msg.type, msg.token ? 'with token' : 'no token');
        if (msg.type === 'sdsl_token_updated') { 
          console.log('[popup] Token updated, revalidating auth');
          if (msg.token) validateAndSyncAuth(); else updateAccountUI(false); 
        }
        if (msg.type === 'sdsl_token_cleared') {
          console.log('[popup] Token cleared');
          updateAccountUI(false);
        }
      }catch{}
    });
  }catch{}

  // Also attempt to auto-detect subdomain from the active tab URL
  try{
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs)=>{
      const t = tabs && tabs[0];
      if (!t || !t.url) return;
      try{
        const u = new URL(t.url);
        const host = (u.hostname||'').toLowerCase();
        if (host.endsWith(DOMAIN_SUFFIX)){
          onSchoolDomain = true;
          const sub = host.slice(0, -DOMAIN_SUFFIX.length).split('.').pop();
          if (sub && !subInp.value){ subInp.value = sub; }
        } else {
          onSchoolDomain = false;
        }
      }catch(_){ /* ignore */ }
      applyDomainGuard();
    });
  }catch{}
})();
