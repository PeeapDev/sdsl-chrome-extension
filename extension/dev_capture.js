'use strict';
// Minimal dev-only token capture injected on localhost origins.
(function(){
  const ORIGINS = new Set([
    'http://localhost:8000','http://127.0.0.1:8000',
    'http://localhost:3000','http://127.0.0.1:3000'
  ]);

  function persist(token){
    try{ 
      console.log('[dev_capture] Sending token to background:', token ? 'present' : 'empty');
      chrome.runtime.sendMessage({ type:'sdsl_set_token', token:String(token) }, (response)=>{
        console.log('[dev_capture] Background response:', response, chrome.runtime.lastError);
      }); 
    }catch(e){
      console.log('[dev_capture] Error sending token:', e);
    }
  }

  function cleanUrl(){
    try{
      const usp = new URLSearchParams(location.search);
      const hsp = new URLSearchParams((location.hash||'').replace(/^#/,''));
      if (usp.has('sdsl_token') || hsp.has('sdsl_token')){
        usp.delete('sdsl_token'); hsp.delete('sdsl_token');
        const q = usp.toString(); const h = hsp.toString();
        const next = location.pathname + (q?('?'+q):'') + (h?('#'+h):'');
        history.replaceState({}, '', next || location.pathname);
      }
    }catch{}
  }

  // 1) URL param/hash capture
  try{
    const usp = new URLSearchParams(location.search);
    const hsp = new URLSearchParams((location.hash||'').replace(/^#/,''));
    const t = usp.get('sdsl_token') || hsp.get('sdsl_token');
    if (t){ persist(t); cleanUrl(); }
  }catch{}

  // 2) postMessage capture from page scripts (e.g., ai/app.js broadcast)
  try{
    window.addEventListener('message', (ev)=>{
      try{
        if (!ev || !ev.data) return;
        if (!ORIGINS.has(ev.origin)) return;
        const d = ev.data || {};
        if ((d.type === 'SDSL_AUTH' || d.type === 'SDSL_TOKEN') && d.token){
          persist(String(d.token));
        }
        if (d.type === 'SDSL_SIGN_OUT'){
          try{ chrome.runtime.sendMessage({ type:'sdsl_clear_token' }, ()=>{}); }catch{}
        }
      }catch{}
    });
  }catch{}

  // 3) Also check localStorage on load for existing tokens
  try{
    setTimeout(()=>{
      try{
        const existing = localStorage.getItem('sdsl_auth_token');
        if (existing) {
          console.log('[dev_capture] Found existing token in localStorage');
          persist(existing);
        } else {
          console.log('[dev_capture] No token found in localStorage');
        }
      }catch{}
    }, 100);
  }catch{}

  // 4) Force check every 2 seconds in case token appears later
  let lastToken = '';
  try{
    setInterval(()=>{
      try{
        const token = localStorage.getItem('sdsl_auth_token');
        if (token && token !== lastToken) {
          console.log('[dev_capture] Periodic check found NEW token');
          lastToken = token;
          persist(token);
        }
      }catch{}
    }, 2000);
  }catch{}

  // 5) Also listen for storage events
  try{
    window.addEventListener('storage', (e) => {
      if (e.key === 'sdsl_auth_token' && e.newValue) {
        console.log('[dev_capture] Storage event detected token change');
        persist(e.newValue);
      }
    });
  }catch{}
})();
