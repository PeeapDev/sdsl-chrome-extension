'use strict';
(function(){
  function $(id){ return document.getElementById(id); }
  const subInp = $('sub');
  const codeInp = $('code');
  const subRow = $('sub-row');
  const codeRow = $('code-row');
  const btnCheck = $('btn-check');
  const btnConnect = $('btn-connect');
  const statusEl = $('status');
  const connected = $('connected');
  const schoolUrlEl = $('school-url');
  const openSchool = $('open-school');
  const btnDisconnect = $('btn-disconnect');
  const codeView = $('code-view');
  const codeValue = $('code-value');
  const codeCopy = $('code-copy');

  function setStatus(msg, cls){
    statusEl.textContent = msg || '';
    statusEl.className = 'muted small ' + (cls||'');
  }
  function getGAS(){
    const base = (window.SDSL_CFG && window.SDSL_CFG.GAS_BASE) || '';
    return base;
  }
  async function checkSchool(sub){
    const base = getGAS();
    if (!base) throw new Error('Server not configured');
    const body = new URLSearchParams({ op:'checkSchool', sub: String(sub||'') });
    const r = await fetch(base, { method:'POST', mode:'cors', redirect:'follow', headers:{ 'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8' }, body });
    if (!r.ok) throw new Error('HTTP '+r.status);
    return await r.json();
  }
  async function verifyCode(sub, code){
    const base = getGAS();
    if (!base) throw new Error('Server not configured');
    const body = new URLSearchParams({ op:'verifyCode', sub: String(sub||''), code: String(code||'') });
    const r = await fetch(base, { method:'POST', mode:'cors', redirect:'follow', headers:{ 'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8' }, body });
    if (!r.ok) throw new Error('HTTP '+r.status);
    return await r.json();
  }
  async function fetchConnectionCode(sub){
    const base = getGAS();
    if (!base) return { ok:false };
    try{
      const body = new URLSearchParams({ op:'getConnectionCode', sub: String(sub||'') });
      const r = await fetch(base, { method:'POST', mode:'cors', redirect:'follow', headers:{ 'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8' }, body });
      if (!r.ok) return { ok:false };
      return await r.json();
    }catch{ return { ok:false }; }
  }
  function saveLink(sub, code){
    return new Promise((resolve)=>{
      try{
        const obj = { sub, code: code||'', linkedAt: Date.now() };
        // Mirror to extension storage (if available)
        try{ chrome.storage && chrome.storage.sync && chrome.storage.sync.set({ sdsl_school: obj }, ()=>{}); }catch{}
        // Mirror to localStorage for site pages (no chrome APIs)
        try{ localStorage.setItem('sdsl_school', JSON.stringify(obj)); }catch{}
        resolve(true);
      }catch{ resolve(false); }
    });
  }
  function clearLink(){
    try{ chrome.storage && chrome.storage.sync && chrome.storage.sync.remove('sdsl_school', ()=>{}); }catch{}
    try{ localStorage.removeItem('sdsl_school'); }catch{}
  }

  function showConnected(sub){
    const url = `https://${sub}.gov.school.edu.sl`;
    schoolUrlEl.textContent = url;
    openSchool.href = url;
    connected.classList.remove('hidden');
    document.getElementById('connect-form').classList.add('hidden');
  }
  function showForm(){
    connected.classList.add('hidden');
    document.getElementById('connect-form').classList.remove('hidden');
  }

  function setSubAndMaybeFetchCode(sub){
    if (!sub) return;
    if (!subInp.value) subInp.value = sub;
    // Attempt to show current connection code if backend provides it
    fetchConnectionCode(sub).then((j)=>{
      if (j && j.ok && j.code && codeView && codeValue){
        codeView.classList.remove('hidden');
        codeValue.value = j.code;
      }
    }).catch(()=>{});
  }

  async function onCheck(){
    const subRaw = (subInp && subInp.value || '').trim().toLowerCase();
    if (!subRaw){ setStatus('Enter your subdomain.', 'err'); return; }
    const sub = subRaw.replace(/[^a-z0-9-]/g,'');
    if (!sub){ setStatus('Invalid subdomain.', 'err'); return; }
    setStatus('Checking…');
    try{
      const res = await checkSchool(sub);
      if (res && (res.exists || res.ok)){
        if (res.requiresCode){
          setStatus('Access code required for this school.');
          subRow.style.display = 'none';
          codeRow.style.display = '';
          codeInp && codeInp.focus();
          btnConnect.onclick = async ()=>{
            const code = (codeInp && codeInp.value || '').trim();
            if (!code){ setStatus('Enter the access code.', 'err'); return; }
            const v = await verifyCode(sub, code).catch(()=>null);
            if (v && v.ok){
              await saveLink(sub, code);
              setStatus('Connected.', 'ok');
              showConnected(sub);
            } else {
              setStatus('Invalid access code. Ask your Head/Administrator for the current Connection Code.', 'err');
            }
          };
        }else{
          await saveLink(sub);
          setStatus('Connected.', 'ok');
          showConnected(sub);
        }
      }else if (res && res.ok === true && !res.exists){
        setStatus('School not found. Ask your admin to register.', 'err');
      }else{
        setStatus('Unexpected response.', 'err');
      }
    }catch(e){
      setStatus('Failed: '+ (e && e.message ? e.message : 'Network error'), 'err');
    }
  }

  function onDisconnect(){
    clearLink();
    setStatus('Disconnected.');
    // reset UI
    subRow.style.display = '';
    codeRow.style.display = 'none';
    showForm();
  }

  // Prefill state
  try{
    chrome.storage.sync.get(['sdsl_school'], (o)=>{
      const s = o['sdsl_school'];
      if (s && s.sub){
        subInp.value = s.sub;
        showConnected(s.sub);
        setSubAndMaybeFetchCode(s.sub);
      }
    });
  }catch{}

  // Fallback prefill from localStorage when chrome APIs are unavailable (site context)
  try{
    if (!subInp.value){
      const raw = localStorage.getItem('sdsl_school');
      const s = raw ? JSON.parse(raw) : null;
      if (s && s.sub){
        subInp.value = s.sub;
        showConnected(s.sub);
        setSubAndMaybeFetchCode(s.sub);
      }
    }
  }catch{}

  // 1) Try query param ?sub
  try{
    const url = new URL(location.href);
    const qpSub = (url.searchParams.get('sub')||'').toLowerCase().replace(/[^a-z0-9-]/g,'');
    if (qpSub) setSubAndMaybeFetchCode(qpSub);
  }catch{}

  // 2) Try active tab host (works even from chrome-extension:// origin)
  try{
    if (typeof chrome !== 'undefined' && chrome.tabs){
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs)=>{
        const t = tabs && tabs[0];
        if (!t || !t.url) return;
        try{
          const u = new URL(t.url);
          const host = (u.hostname||'').toLowerCase();
          const suf = '.gov.school.edu.sl';
          if (host.endsWith(suf)){
            const sub = host.slice(0, -suf.length).split('.').pop();
            setSubAndMaybeFetchCode(sub);
          }
        }catch(_){ /* ignore */ }
      });
    }
  }catch{}

  // 3) Last resort: same-origin host (useful if this page is hosted under the school domain)
  try{
    const host = (location.hostname||'').toLowerCase();
    const suf = '.gov.school.edu.sl';
    if (host.endsWith(suf)){
      const sub = host.slice(0, -suf.length).split('.').pop();
      setSubAndMaybeFetchCode(sub);
    }
  }catch{}

  // Copy button for connection code
  codeCopy && codeCopy.addEventListener('click', ()=>{
    try{ navigator.clipboard.writeText(codeValue.value || ''); }catch{}
  });

  btnCheck && btnCheck.addEventListener('click', onCheck);
  btnConnect && btnConnect.addEventListener('click', onCheck);
  btnDisconnect && btnDisconnect.addEventListener('click', onDisconnect);
})();
