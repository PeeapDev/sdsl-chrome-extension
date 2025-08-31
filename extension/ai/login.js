'use strict';
(function(){
  function $(id){ return document.getElementById(id); }

  async function getOverrideBase(){
    return await new Promise((resolve)=>{
      try{ chrome.storage.sync.get(['sdsl_login_base'], (res)=> resolve(res && res.sdsl_login_base)); }
      catch{ resolve(undefined); }
    });
  }

  async function pickDefaultBase(){
    const candidates = [
      // Prefer static server default first
      'http://localhost:8000',
      'http://127.0.0.1:8000',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:5174',
      'http://127.0.0.1:5174',
      'http://localhost:5175',
      'http://127.0.0.1:5175'
    ];
    for (const base of candidates){
      try{
        const controller = new AbortController();
        const t = setTimeout(()=>controller.abort(), 700);
        // Use no-cors to avoid CORS errors from extension origin; success is non-throw
        await fetch(base + '/ai/login.html', { mode: 'no-cors', signal: controller.signal });
        clearTimeout(t);
        return base; // request did not throw => server reachable
      }catch(_){ /* try next */ }
    }
    return null; // none detected
  }

  function renderFallback(){
    const c = $('gis-container');
    if (!c) return;
    const btn = document.createElement('button');
    btn.textContent = 'Continue with Google';
    btn.className = 'btn';
    btn.style.padding = '10px 14px';
    btn.style.borderRadius = '999px';
    btn.style.background = '#1a73e8';
    btn.style.color = '#fff';
    btn.style.border = '0';
    btn.addEventListener('click', async ()=>{
      let base = await getOverrideBase();
      const msg = $('login-msg');
      if (!base){
        base = await pickDefaultBase();
        if (!base){
          if (msg) msg.textContent = 'No local dev server detected. Start it (e.g., http://localhost:8000) or set an override with chrome.storage.sync.set({ sdsl_login_base: "https://your-host" }).';
          return; // do not open production automatically
        }
      }
      // Normalize host to localhost to keep token origin consistent
      base = String(base).replace('127.0.0.1', 'localhost');
      const url = String(base).replace(/\/$/, '') + '/ai/login.html';
      if (msg) msg.textContent = 'Opening ' + url + ' ...';
      try{ chrome.tabs.create({ url }); }
      catch{ window.open(url, '_blank'); }
    });
    c.innerHTML = '';
    c.appendChild(btn);
    const msg = $('login-msg');
    if (msg) msg.textContent = 'Google button is blocked by Chrome extension CSP. Use the fallback to sign in.';
  }

  async function init(){
    const isExtension = location.protocol === 'chrome-extension:';
    const hasClientId = !!(window.SDSL_CFG && window.SDSL_CFG.GOOGLE_CLIENT_ID);

    // If loaded inside the extension, immediately redirect to the dev site login (Loom-style)
    if (isExtension){
      const msg = $('login-msg');
      try{
        let base = await getOverrideBase();
        // Normalize overrides from vite dev ports to the static server default
        if (/^https?:\/\/(localhost|127\.0\.0\.1):(5174|5175)\b/i.test(String(base||''))){
          base = 'http://localhost:8000';
        }
        if (!base) base = await pickDefaultBase();
        if (base){
          base = String(base).replace('127.0.0.1', 'localhost');
          const path = '/ai/login.html';
          const qs = location.search || '';
          const hash = location.hash || '';
          const target = String(base).replace(/\/$/, '') + path + qs + hash;
          if (msg) msg.textContent = 'Redirecting to ' + target + ' …';
          // Use replace() so the extension page doesn't remain in history
          location.replace(target);
          return;
        }
      }catch(_){ /* fall back below */ }
      if (msg) msg.textContent = 'No local dev server detected. Use the button below.';
    }

    // Dev bypass: allow navigation without Google login
    if (window.SDSL_CFG && window.SDSL_CFG.DEV_SKIP_AUTH){
      const c = $('gis-container');
      if (c){
        c.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'row';
        const b1 = document.createElement('a'); b1.className = 'btn'; b1.href = '/ai/dashboard.html'; b1.textContent = 'Open Dashboard';
        const b2 = document.createElement('a'); b2.className = 'btn alt'; b2.href = '/superadmin.html'; b2.textContent = 'Open Superadmin';
        wrap.appendChild(b1); wrap.appendChild(b2);
        c.appendChild(wrap);
      }
      const msg = $('login-msg');
      if (msg) msg.textContent = 'DEV mode: Google login skipped. Use the links above.';
      return;
    }

    async function ensureGIS(){
      if (window.google && google.accounts && google.accounts.id) return true;
      return await new Promise((resolve)=>{
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true; s.defer = true;
        s.onload = ()=> resolve(true);
        s.onerror = ()=> resolve(false);
        document.head.appendChild(s);
      });
    }

    if (!isExtension && hasClientId){
      const ok = await ensureGIS();
      if (ok){
        try{
          google.accounts.id.initialize({
            client_id: window.SDSL_CFG.GOOGLE_CLIENT_ID,
            callback: (resp)=> window.SDSLAuth && SDSLAuth.onCredential && SDSLAuth.onCredential(resp)
          });
          google.accounts.id.renderButton(
            $('gis-container'),
            { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'continue_with' }
          );
          return;
        }catch(_){ /* fall through to fallback */ }
      }
    }
    if (!hasClientId){
      const msg = $('login-msg');
      if (msg) msg.textContent = 'Missing GOOGLE_CLIENT_ID in config.js';
    }
    renderFallback();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
