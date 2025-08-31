(function(){
  const CFG = (window.SDSL_CFG||{});
  const GAS = CFG.GAS_BASE;
  const POLL_MS = 5000;

  async function getEmail(){
    try{ if (window.SDSLAuth && SDSLAuth.requireAuth) await SDSLAuth.requireAuth(); }catch{}
    try{ if (window.SDSLAuth && SDSLAuth.apiFetch){ const r = await SDSLAuth.apiFetch('?action=authCheck'); const j = await r.json(); if (j && j.email) return j.email; } }catch{}
    try{ const e = localStorage.getItem('sdsl_email'); if (e) return e; }catch{}
    return 'anonymous@local';
  }

  async function api(op, body){
    if (!GAS) return { ok:false, error:'No GAS_BASE configured' };
    try{
      const res = await fetch(GAS, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(Object.assign({ op }, body||{})) });
      const j = await res.json().catch(()=>({}));
      return j || { ok:false };
    }catch(e){ return { ok:false, error:String(e) }; }
  }

  function render(container, {title}){
    container.innerHTML = `
      <div class="badge">Support</div>
      <h2 style="margin:8px 0 10px;">${title || 'Chat with Superadmin'}</h2>
      <div data-log style="background: rgba(15,23,42,0.35); border:1px solid rgba(148,163,184,.12); height:220px; border-radius:8px; padding:8px; overflow:auto; font-size:13px;"></div>
      <div class="row" style="margin-top:8px; gap:8px;">
        <input data-input placeholder="Type a message…" style="flex:1; background:#0b142b; color:white; border:1px solid #22315c; border-radius:8px; padding:8px;" />
        <button data-send class="btn">Send</button>
      </div>`;
    return {
      log: container.querySelector('[data-log]'),
      input: container.querySelector('[data-input]'),
      send: container.querySelector('[data-send]')
    };
  }

  function fmtTime(ts){ try{ return new Date(ts).toLocaleString(); }catch{ return String(ts); } }

  function draw(logEl, msgs){
    logEl.innerHTML = msgs.map(m=>{
      const who = m.from || 'user';
      const cls = who.includes('@') ? 'color:#93c5fd' : 'color:#fda4af';
      return `<div style="margin:4px 0;">
        <span style="${cls}; font-weight:600;">${who}</span>
        <span style="color:#9aa4c7; font-size:12px;"> • ${fmtTime(m.t||Date.now())}</span>
        <div>${(m.text||'').replace(/[<>&]/g,s=>({"<":"&lt;",">":"&gt;","&":"&amp;"}[s]))}</div>
      </div>`;
    }).join('');
    logEl.scrollTop = logEl.scrollHeight;
  }

  async function ensureRoom(email){
    return `support:${email}`;
  }

  async function start(container, opts){
    const parts = render(container, { title: opts && opts.title });
    const email = opts && opts.email ? opts.email : await getEmail();
    const room = opts && opts.room ? opts.room : await ensureRoom(email);

    let running = true, lastCount = -1;

    async function load(){
      const r = await api('supportList', { room });
      if (r && r.ok && Array.isArray(r.items)){
        if (r.items.length !== lastCount){ draw(parts.log, r.items); lastCount = r.items.length; }
      }
    }
    async function send(){
      const text = (parts.input.value||'').trim(); if (!text) return;
      parts.input.value = '';
      await api('supportSend', { room, from: email, text });
      await load();
    }

    parts.send.addEventListener('click', send);
    parts.input.addEventListener('keydown', (e)=>{ if (e.key==='Enter'){ e.preventDefault(); send(); } });

    await load();
    (async function loop(){ while(running){ await new Promise(r=>setTimeout(r,POLL_MS)); await load(); } })();

    return { stop(){ running=false; }, refresh: load };
  }

  window.SDSLSupport = { start };
})();
