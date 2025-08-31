'use strict';
(function(){
  function $(id){ return document.getElementById(id); }
  const whoEl = $('who');
  const connStatus = $('conn-status');
  const btnOpenSchool = $('btn-open-school');
  const btnLink = $('btn-link');
  const btnDisconnect = $('btn-disconnect');
  const modeMyKeys = $('mode-mykeys');
  const modeCredits = $('mode-credits');
  const keysWrap = document.getElementById('keys-wrap');
  const openaiInput = $('openai-key');
  const anthropicInput = $('anthropic-key');
  const saveOpenAI = $('save-openai');
  const saveAnthropic = $('save-anthropic');
  const usageEl = $('usage-tokens');
  const balanceEl = $('balance-tokens');
  const btnRefreshBal = $('btn-refresh-balance');
  const btnBuy = $('btn-buy');
  // Top stats
  const statClicks = $('stat-clicks');
  const statTasks  = $('stat-tasks');
  const statUsed   = $('stat-used');
  const statBal    = $('stat-balance');
  const connDot    = $('conn-dot');
  let chartActivity, chartUsage;
  const dayIndex = ()=> Math.floor(Date.now()/86400000);
  function rotate(arr, steps){ const a=(arr||Array(7).fill(0)).slice(0,7); let s=Math.max(0,Math.min(7,steps|0)); while(s-->0){ a.shift(); a.push(0);} return a; }

  function setConn(text, cls){ if (connStatus){ connStatus.textContent = text; connStatus.className = 'muted ' + (cls||''); } }

  async function initAuth(){
    try{ if (window.SDSLAuth && SDSLAuth.requireAuth) await SDSLAuth.requireAuth(); }catch{}
    try{
      if (window.SDSLAuth && SDSLAuth.apiFetch){
        const res = await SDSLAuth.apiFetch('?action=authCheck');
        const data = await res.json();
        if (data && data.ok){ if (whoEl) whoEl.textContent = data.email || 'Signed in'; }
        else { if (whoEl) whoEl.textContent = 'Signed in'; }
      }
    }catch{ if (whoEl) whoEl.textContent = 'Signed in'; }
  }

  // -------- Settings & Billing ---------
  function loadSync(keys){
    return new Promise((resolve)=>{
      try{ chrome.storage.sync.get(keys, (o)=> resolve(o||{})); }
      catch{ resolve({}); }
    });
  }
  function saveSync(obj){
    return new Promise((resolve)=>{
      try{ chrome.storage.sync.set(obj, ()=> resolve(true)); }
      catch{ resolve(false); }
    });
  }

  function applyBillingMode(mode){
    const useKeys = (mode === 'mykeys');
    if (modeMyKeys) modeMyKeys.checked = useKeys;
    if (modeCredits) modeCredits.checked = !useKeys;
    if (keysWrap) keysWrap.classList.toggle('hidden', !useKeys);
  }

  async function initSettings(){
    const o = await loadSync(['sdsl_bill_mode','sdsl_openai_key','sdsl_anthropic_key','sdsl_usage_tokens','sdsl_balance_tokens']);
    applyBillingMode(o.sdsl_bill_mode || 'credits');
    if (openaiInput) openaiInput.value = o.sdsl_openai_key || '';
    if (anthropicInput) anthropicInput.value = o.sdsl_anthropic_key || '';
    if (usageEl) usageEl.textContent = String(o.sdsl_usage_tokens || 0);
    if (balanceEl) balanceEl.textContent = String(o.sdsl_balance_tokens || 0);

    if (modeMyKeys) modeMyKeys.addEventListener('change', async ()=>{
      if (!modeMyKeys.checked) return; applyBillingMode('mykeys'); await saveSync({ sdsl_bill_mode:'mykeys' });
    });
    if (modeCredits) modeCredits.addEventListener('change', async ()=>{
      if (!modeCredits.checked) return; applyBillingMode('credits'); await saveSync({ sdsl_bill_mode:'credits' });
    });

    if (saveOpenAI) saveOpenAI.addEventListener('click', async ()=>{
      const v = (openaiInput && openaiInput.value || '').trim();
      await saveSync({ sdsl_openai_key: v });
      alert('OpenAI key saved locally.');
    });
    if (saveAnthropic) saveAnthropic.addEventListener('click', async ()=>{
      const v = (anthropicInput && anthropicInput.value || '').trim();
      await saveSync({ sdsl_anthropic_key: v });
      alert('Claude key saved locally.');
    });

    if (btnRefreshBal) btnRefreshBal.addEventListener('click', async ()=>{
      // Try backend; if it fails, keep stored values
      try{
        if (window.SDSLAuth && SDSLAuth.apiFetch){
          const r = await SDSLAuth.apiFetch('?action=usage');
          const d = await r.json().catch(()=>null);
          if (d && (typeof d.used !== 'undefined' || typeof d.balance !== 'undefined')){
            const used = Number(d.used||0), bal = Number(d.balance||0);
            if (usageEl) usageEl.textContent = String(used);
            if (balanceEl) balanceEl.textContent = String(bal);
            // Save totals and update 7-day history for usage
            const today = dayIndex();
            const prev = await loadSync(['sdsl_hist_used_day','sdsl_hist_used']);
            const lastDay = prev.sdsl_hist_used_day || today;
            const steps = today>lastDay ? Math.min(7, today-lastDay) : 0;
            const hist = rotate(prev.sdsl_hist_used, steps);
            hist[hist.length-1] = used; // store today's total used
            await saveSync({ sdsl_usage_tokens: used, sdsl_balance_tokens: bal, sdsl_hist_used: hist, sdsl_hist_used_day: today });
            // Update top strip and charts
            if (statUsed) statUsed.textContent = String(used);
            if (statBal)  statBal.textContent  = String(bal);
            try{ if (chartUsage){ chartUsage.data.datasets[0].data = hist; chartUsage.update(); } }catch{}
            return;
          }
        }
      }catch{}
      // Fallback: read stored
      const oo = await loadSync(['sdsl_usage_tokens','sdsl_balance_tokens']);
      if (usageEl) usageEl.textContent = String(oo.sdsl_usage_tokens || 0);
      if (balanceEl) balanceEl.textContent = String(oo.sdsl_balance_tokens || 0);
    });

    if (btnBuy) btnBuy.addEventListener('click', async ()=>{
      try{
        const amtStr = prompt('Enter amount to buy (USD):', '10');
        if (!amtStr) return;
        const amount = Number(amtStr);
        if (!isFinite(amount) || amount <= 0){ alert('Invalid amount.'); return; }
        if (!(window.SDSLAuth && SDSLAuth.apiFetch)){
          alert('Payment service unavailable: not authenticated.');
          return;
        }
        const res = await SDSLAuth.apiFetch('?action=createMonimePayment', {
          method: 'POST',
          headers: { 'Content-Type':'application/json' },
          body: JSON.stringify({ amount, currency: 'USD' })
        });
        const data = await res.json().catch(()=>null);
        const url = data && (data.checkout_url || data.url || data.redirect_url);
        if (url){ window.open(url, '_blank'); }
        else { alert('Failed to start payment.'); }
      }catch(e){ alert('Payment error: '+ (e && e.message ? e.message : e)); }
    });
  }

  function makeCharts(){
    try{
      const ctxA = document.getElementById('chart-activity');
      const ctxU = document.getElementById('chart-usage');
      if (!ctxA || !ctxU || !window.Chart) return;
      // Register zoom plugin if present
      try{ const zp = (window.ChartZoom || window['chartjs-plugin-zoom']); if (zp && Chart.register) Chart.register(zp); }catch{}
      const grid = 'rgba(255,255,255,0.08)';
      const tick = 'rgba(226,232,240,0.75)';
      const label = (i)=> new Date(Date.now() - (6-i)*86400000).toLocaleDateString();

      // Load history from storage (or seed zeros)
      const seed = (n)=> Array.from({length:n}, ()=>0);
      const defaults = { clicks: seed(7), tasks: seed(7), used: seed(7) };
      chrome.storage.sync.get(['sdsl_hist_clicks','sdsl_hist_tasks','sdsl_hist_used'], (o)=>{
        const clicks = (o.sdsl_hist_clicks || defaults.clicks).slice(-7);
        const tasks  = (o.sdsl_hist_tasks  || defaults.tasks ).slice(-7);
        const used   = (o.sdsl_hist_used   || defaults.used  ).slice(-7);
        const labels = Array.from({length:7}, (_,i)=> label(i));

        chartActivity = new Chart(ctxA, {
          type:'line',
          data:{ labels, datasets:[
            { label:'Clicks', data: clicks, borderColor:'#60a5fa', backgroundColor:'rgba(59,130,246,.25)', tension:.35, fill:true },
            { label:'AI Tasks', data: tasks, borderColor:'#34d399', backgroundColor:'rgba(52,211,153,.20)', tension:.35, fill:true }
          ]},
          options:{ responsive:true, maintainAspectRatio:false, scales:{
            x:{ grid:{ color:grid }, ticks:{ color: tick } },
            y:{ grid:{ color:grid }, ticks:{ color: tick }, beginAtZero:true }
          }, plugins:{
            legend:{ labels:{ color: tick } },
            zoom:{
              zoom:{ wheel:{ enabled:true }, pinch:{ enabled:true }, mode:'x' },
              pan:{ enabled:true, mode:'x' }
            }
          } }
        });

        chartUsage = new Chart(ctxU, {
          type:'bar',
          data:{ labels, datasets:[ { label:'Tokens used', data: used, backgroundColor:'rgba(99,102,241,.55)', borderColor:'#818cf8' } ] },
          options:{ responsive:true, maintainAspectRatio:false, scales:{
            x:{ grid:{ color:grid }, ticks:{ color: tick } },
            y:{ grid:{ color:grid }, ticks:{ color: tick }, beginAtZero:true }
          }, plugins:{
            legend:{ labels:{ color: tick } },
            zoom:{
              zoom:{ wheel:{ enabled:true }, pinch:{ enabled:true }, mode:'x' },
              pan:{ enabled:true, mode:'x' }
            }
          } }
        });
      });
    }catch{}
  }

  function loadSchool(cb){
    let returned = false;
    function fromLocal(){
      try{
        const raw = localStorage.getItem('sdsl_school');
        const s = raw ? JSON.parse(raw) : null;
        cb(s && s.sub ? s : null);
      }catch{ cb(null); }
    }
    try{
      if (!chrome || !chrome.storage || !chrome.storage.sync) throw new Error('no chrome');
      chrome.storage.sync.get(['sdsl_school'], (o)=>{
        if (returned) return; returned = true;
        const s = o && o['sdsl_school'];
        if (s && s.sub) cb(s); else fromLocal();
      });
    }catch{
      if (returned) return; returned = true; fromLocal();
    }
  }
  function clearSchool(){
    try{ chrome.storage && chrome.storage.sync && chrome.storage.sync.remove('sdsl_school', ()=>{}); }catch{}
    try{ localStorage.removeItem('sdsl_school'); }catch{}
  }

  function applyConn(school){
    if (!school || !school.sub){
      setConn('Not linked. Use "Link / Change school" to connect.', 'err');
      if (connDot){ connDot.classList.add('pulse-red'); }
      if (btnOpenSchool) { btnOpenSchool.href = '#'; btnOpenSchool.disabled = true; }
      if (btnDisconnect) btnDisconnect.disabled = true;
      return;
    }
    const url = `https://${school.sub}.gov.school.edu.sl`;
    setConn(`Connected to ${url}`, 'ok');
    if (connDot){ connDot.classList.remove('pulse-red'); }
    if (btnOpenSchool){ btnOpenSchool.href = url; btnOpenSchool.disabled = false; }
    if (btnDisconnect) btnDisconnect.disabled = false;
  }

  function onDisconnect(){ clearSchool(); applyConn(null); }

  document.addEventListener('DOMContentLoaded', async ()=>{
    // Auth
    await initAuth();

    // Wire signout
    const btnSignOut = $('btn-signout');
    if (btnSignOut){ btnSignOut.addEventListener('click', ()=>{ try{ SDSLAuth && SDSLAuth.signOut && SDSLAuth.signOut(); }catch{} }); }

    // Connection
    setConn('Checking…');
    loadSchool(async (school)=>{
      applyConn(school);
      try{
        const url = new URL(location.href);
        let urlSub = (url.searchParams.get('sub') || '').trim().toLowerCase();
        const linkedSub = school && school.sub ? String(school.sub).toLowerCase() : '';
        // If URL is missing sub, try to recover from storage and inject without reloading
        if (!urlSub){
          let fallback = '';
          try{
            const o = await new Promise(res=>{ try{ chrome.storage.sync.get(['sdsl_school'], v=> res(v||{})); }catch{ res({}); } });
            const s = o && o.sdsl_school;
            if (s && s.sub) fallback = String(s.sub).toLowerCase();
          }catch{}
          if (!fallback){ try{ fallback = (localStorage.getItem('sdsl_last_sub')||'').trim().toLowerCase(); }catch{} }
          if (fallback){
            url.searchParams.set('sub', fallback);
            history.replaceState({}, '', url.toString());
            urlSub = fallback;
          }
        }
        // If URL has sub but storage is empty, seed storage from URL to keep consistent
        if (urlSub && !linkedSub){
          const s = { sub: urlSub };
          try{ localStorage.setItem('sdsl_school', JSON.stringify(s)); }catch{}
          try{ chrome.runtime && chrome.runtime.sendMessage && chrome.runtime.sendMessage({ type:'sdsl_set_school', school: s }, ()=>{}); }catch{}
          applyConn(s);
        }
      }catch{}
    });

    if (btnDisconnect) btnDisconnect.addEventListener('click', onDisconnect);

    // Settings / Billing
    await initSettings();

    // Load top analytics counters from storage
    try{
      const o = await new Promise(res=>{ try{ chrome.storage.sync.get(['sdsl_clicks','sdsl_tasks','sdsl_usage_tokens','sdsl_balance_tokens'], v=> res(v||{})); }catch{ res({}); } });
      if (statClicks) statClicks.textContent = String(o.sdsl_clicks || 0);
      if (statTasks)  statTasks.textContent  = String(o.sdsl_tasks  || 0);
      if (statUsed)   statUsed.textContent   = String(o.sdsl_usage_tokens || 0);
      if (statBal)    statBal.textContent    = String(o.sdsl_balance_tokens || 0);
    }catch{}

    // Build charts
    makeCharts();

    // Start Support chat
    try{
      const el = document.getElementById('support-card');
      if (el && window.SDSLSupport && SDSLSupport.start){ SDSLSupport.start(el, { title:'Chat with Superadmin' }); }
    }catch{}

    // Sidebar nav: smooth scroll + active state
    try{
      const links = Array.from(document.querySelectorAll('.side-link'));
      const sections = links
        .map(a=> document.querySelector(a.getAttribute('href')))
        .filter(Boolean);
      links.forEach(a=>{
        a.addEventListener('click', (e)=>{
          const href = a.getAttribute('href')||'';
          if (href.startsWith('#')){
            e.preventDefault();
            const t = document.querySelector(href);
            if (t) t.scrollIntoView({ behavior:'smooth', block:'start' });
          }
        });
      });
      const obs = new IntersectionObserver((entries)=>{
        entries.forEach(ent=>{
          if (ent.isIntersecting){
            const id = '#' + (ent.target.id||'');
            links.forEach(l=> l.classList.toggle('active', l.getAttribute('href')===id));
          }
        });
      }, { rootMargin:'-40% 0px -50% 0px', threshold: [0, 0.25, 0.5, 1] });
      sections.forEach(s=> obs.observe(s));
    }catch{}

    // Reactively update connection UI when background sets the school after login
    try{
      if (chrome && chrome.runtime && chrome.runtime.onMessage){
        chrome.runtime.onMessage.addListener((msg)=>{
          try{
            if (msg && msg.type === 'sdsl_school_updated' && msg.school && msg.school.sub){
              try{ localStorage.setItem('sdsl_school', JSON.stringify(msg.school)); }catch{}
              applyConn(msg.school);
            }
          }catch{}
        });
      }
    }catch{}
  });
})();
