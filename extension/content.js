// SDSL Contextual Help - Content Script (MV3)
// Injects a contextual help sidebar based on current route for *.gov.school.edu.sl

(function () {
  const EXT_ID = "sdsl-contextual-help";
  let shadowRoot = null;
  let helpData = {};
  let currentPath = "";
  let aiBusy = false;
  const aiLogBuffer = []; // persist chat history across renders
  const AI_ENDPOINT = "https://api.sdsl-assistant.example/assist"; // placeholder, replace in README
  const PAUSE_MAP = 'sdsl_pause_map'; // { [sub]: untilEpochMs }

  // Config gating: features active only when configured and on admin-dashboard
  async function isAIConfiguredForSub(sub){
    const schoolCfg = await loadSchoolConfig(sub) || {};
    const globalKeys = await loadGlobalAiKeys();
    const provider = schoolCfg.provider || globalKeys.provider || 'proxy';
    if (provider === 'gemini') return !!(schoolCfg.geminiKey || globalKeys.geminiKey);
    if (provider === 'deepseek') return !!(schoolCfg.deepseekKey || globalKeys.deepseekKey);
    // proxy assumed configured externally
    return true;
  }

  function removeUI(){
    try{
      const host = document.getElementById(EXT_ID);
      if (host) host.remove();
      shadowRoot = null;
      widgetContainerEl = null;
    }catch{}
  }

  // Simple Connect School modal (now requires access code verification)
  function openConnectSchoolModal(){
    const suffix = '.gov.school.edu.sl';
    let overlay = document.getElementById('sdsl-connect-overlay');
    if (overlay) overlay.remove();
    overlay = document.createElement('div');
    overlay.id = 'sdsl-connect-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:2147483000;display:flex;align-items:center;justify-content:center;';

    const card = document.createElement('div');
    card.style.cssText = 'width:420px;max-width:92vw;background:#0e1116;color:#e6edf3;border:1px solid #2d333b;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.35);padding:18px 18px 12px;';
    card.innerHTML = `
      <div style="font-weight:700;font-size:18px;margin-bottom:10px;">Connect your school</div>
      <div class="muted" style="opacity:.8;font-size:13px;margin-bottom:12px;">Enter your subdomain. We'll detect if your school is registered.</div>
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="sdsl-sub-input" placeholder="ses" style="flex:1;min-width:0;padding:10px 12px;border:1px solid #30363d;border-radius:10px;background:#0b0f14;color:#e6edf3;outline:none;" />
        <input disabled value="${suffix}" style="width:190px;padding:10px 12px;border:1px solid #30363d;border-radius:10px;background:#0b0f14;color:#94a3b8;opacity:.8;" />
      </div>
      <div id="sdsl-code-row" style="display:none;margin-bottom:6px;">
        <input id="sdsl-code-input" placeholder="Enter access code" style="width:100%;padding:10px 12px;border:1px solid #30363d;border-radius:10px;background:#0b0f14;color:#e6edf3;outline:none;" />
        <div id="sdsl-code-help" class="muted" style="opacity:.8;font-size:12px;margin-top:6px;">Ask your Head/Administrator for the Connection Code from the dashboard: Dashboard → My School → Connection → "Extension Connection Code".</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button id="sdsl-btn-continue" style="padding:10px 12px;border-radius:10px;border:none;background:#2563eb;color:white;font-weight:600;cursor:pointer;">Continue</button>
        <button id="sdsl-btn-login" style="padding:10px 12px;border-radius:10px;border:1px solid #30363d;background:#0b0f14;color:#e6edf3;cursor:pointer;">Create account / Login</button>
      </div>
      <div id="sdsl-connect-msg" style="margin-top:10px;font-size:12px;color:#9ca3af;"></div>
    `;
    overlay.appendChild(card);
    document.documentElement.appendChild(overlay);

    function setMsg(t, ok){
      const el = card.querySelector('#sdsl-connect-msg');
      if (!el) return; el.textContent = t||''; el.style.color = ok? '#16a34a' : '#9ca3af';
    }

    const subInput = card.querySelector('#sdsl-sub-input');
    // Prefill subdomain from current hostname if matches *.gov.school.edu.sl
    try{
      const host = String(location.hostname||'').toLowerCase();
      const suf = '.gov.school.edu.sl';
      if (host.endsWith(suf)){
        const sub = host.slice(0, -suf.length).split('.').pop();
        if (sub) subInput.value = sub;
      }
    }catch{}
    const codeRow = card.querySelector('#sdsl-code-row');
    const codeInput = card.querySelector('#sdsl-code-input');
    const btnC = card.querySelector('#sdsl-btn-continue');
    const btnL = card.querySelector('#sdsl-btn-login');

    // Route gating for UI controls
    try{
      const host = String(location.hostname||'').toLowerCase();
      const path = String(location.pathname||'');
      const onSchool = host.endsWith('.gov.school.edu.sl');
      const isAdminDash = /(^|\/)admin-dashboard(\/|$)/.test(path) || /-dashboard(\b|\/)/.test(path);
      const role = detectRoleFromPath(path);
      // Hide Login button unless on admin dashboard of school domain
      if (!(onSchool && isAdminDash)){
        if (btnL) btnL.style.display = 'none';
      }
      // If on staff/student pages, only show Continue (Login hidden above)
      // If on non-school domains and already connected, show guidance
      if (!onSchool){
        try{
          chrome.storage.sync.get(['sdsl_school'], (o)=>{
            const s = o && o.sdsl_school;
            if (s && s.sub){
              setMsg(`You're connected to ${s.sub}. To manage your account, open https://${s.sub}.gov.school.edu.sl/admin-dashboard while on the School District network.`, false);
            }
          });
        }catch{}
      }
    }catch{}

    let mode = 'sub'; // 'sub' | 'code'

    async function gotoCodeStage(sub, gasUrl){
      // Persist GAS URL if provided, but do not mark as linked until code verified
      try{
        if (gasUrl){
          chrome.storage.sync.get([STORE_MAP], (obj)=>{
            const map = obj[STORE_MAP] || {};
            map[sub] = Object.assign({}, map[sub]||{}, { gasUrl });
            chrome.storage.sync.set({ [STORE_MAP]: map }, ()=>{});
          });
        }
      }catch{}
      mode = 'code';
      if (codeRow) codeRow.style.display = 'block';
      btnC.textContent = 'Connect';
      setMsg(`Enter the access code for ${sub}${suffix}`, false);
      try{ codeInput && codeInput.focus(); }catch{}
    }

    btnC.addEventListener('click', async ()=>{
      const raw = (subInput.value||'').trim().toLowerCase();
      if (mode === 'sub'){
        if (!raw){ setMsg('Please enter your subdomain', false); return; }
        btnC.disabled = true; btnC.textContent = 'Checking…'; setMsg('');
        try{
          const base = (window.SDSL_CFG && window.SDSL_CFG.GAS_BASE) ? String(window.SDSL_CFG.GAS_BASE) : '';
          if (!base){ setMsg('Backend not configured', false); return; }
          const res = await fetch(base, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'checkSchool', sub: raw }) });
          if (!res.ok){ setMsg(`HTTP ${res.status}`, false); return; }
          const j = await res.json().catch(()=>({}));
          if (j && (j.exists || j.ok)){
            await gotoCodeStage(raw, j.gasUrl || '');
          } else {
            setMsg('School not found. Use Create account / Login.', false);
          }
        }catch(e){ setMsg(String(e), false); }
        finally { btnC.disabled = false; }
        return;
      }

      // mode === 'code'
      const code = (codeInput && codeInput.value || '').trim();
      if (!code){ setMsg('Access code required.', false); return; }
      btnC.disabled = true; btnC.textContent = 'Connecting…'; setMsg('');
      try{
        const base = (window.SDSL_CFG && window.SDSL_CFG.GAS_BASE) ? String(window.SDSL_CFG.GAS_BASE) : '';
        if (!base){ setMsg('Backend not configured', false); return; }
        const res = await fetch(base, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'verifyCode', sub: raw, code }) });
        if (!res.ok){ setMsg(`HTTP ${res.status}`, false); return; }
        const j = await res.json().catch(()=>({}));
        if (j && j.ok){
          // Save as linked for this browser profile
          chrome.storage.sync.get([STORE_MAP, 'sdsl_school'], (obj)=>{
            const map = obj[STORE_MAP] || {};
            map[raw] = Object.assign({}, map[raw]||{}, j.gasUrl ? { gasUrl: j.gasUrl } : {});
            const linked = { sub: raw, code };
            chrome.storage.sync.set({ [STORE_MAP]: map, sdsl_school: linked }, ()=>{
              setMsg('Connected. You can close this dialog.', true);
              setTimeout(()=> overlay.remove(), 800);
            });
          });
        } else {
          setMsg('Invalid access code. Ask your Head/Administrator for the current Connection Code.', false);
        }
      }catch(e){ setMsg(String(e), false); }
      finally { btnC.disabled = false; btnC.textContent = 'Connect'; }
    });

    btnL.addEventListener('click', async (ev)=>{
      ev.preventDefault(); ev.stopPropagation();
      // If the user is currently on a school's admin dashboard, always extract sub from hostname
      const host = String(location.hostname||'').toLowerCase();
      const path = String(location.pathname||'');
      const onSchool = host.endsWith('.gov.school.edu.sl');
      const isAdminDash = /(^|\/)admin-dashboard(\/|$)/.test(path) || /-dashboard(\b|\/)/.test(path);
      const subFromHost = (onSchool && isAdminDash) ? getSubdomainFromHost(host) : '';
      const raw = (subInput.value||'').trim().toLowerCase();
      const chosenSub = subFromHost || raw; // prefer extracted sub when on admin dashboard

      // Prefer DEV login; if unreachable, fall back to extension login (which will try to redirect itself)
      const devBase = 'http://localhost:8000';
      const devUrl = devBase.replace(/\/$/, '') + '/ai/login.html' + (chosenSub ? ('?sub=' + encodeURIComponent(chosenSub) + '&ext=1') : '?ext=1');
      let target = devUrl;
      try{
        const controller = new AbortController();
        const t = setTimeout(()=>controller.abort(), 800);
        await fetch(devUrl, { mode: 'no-cors', signal: controller.signal });
        clearTimeout(t);
        // if no throw, consider reachable
      }catch(_){
        const extUrl = new URL(chrome.runtime.getURL('ai/login.html'));
        if (chosenSub) extUrl.searchParams.set('sub', chosenSub);
        extUrl.searchParams.set('ext', '1');
        target = extUrl.href;
      }
      window.open(target, '_blank', 'noopener');
    });

    overlay.addEventListener('click', (e)=>{ if (e.target === overlay) overlay.remove(); });
  }

  // Optional: expose to window for manual trigger
  try{ window.SDSL_openConnectSchool = openConnectSchoolModal; }catch{}

  // storage keys
  const STORE = {
    provider: 'sdsl_ai_provider', // 'proxy' | 'gemini' | 'deepseek'
    geminiKey: 'sdsl_gemini_key',
    geminiModel: 'sdsl_gemini_model',
    deepseekKey: 'sdsl_deepseek_key',
    deepseekModel: 'sdsl_deepseek_model',
  };
  const STORE_MAP = 'sdsl_schools'; // map of subdomain -> { provider, keys... }
  const GLOBAL_AI_KEYS = 'sdsl_ai_keys'; // superadmin-level AI keys
  const TRAINING_PREFIX = 'sdsl_training_'; // per-subdomain training map
  const ONBOARD_PREFIX = 'sdsl_onboard_'; // per-subdomain first-run flag
  const USAGE_KEY = 'sdsl_usage'; // aggregated lightweight usage metrics
  const ROUTE_CFG_PREFIX = 'sdsl_route_cfg_'; // per-subdomain route config
  let isRecording = false;
  let trainingMode = false; // header toggle state
  let recordedSteps = [];
  let cachedSchool = null;
  let widgetContainerEl = null; // reference to assistant container
  let quickVoiceRec = null;
  let quickListening = false;
  let quickModalEl = null;
  let quickInputEl = null;
  let quickKeysHooked = false;
  let spaceTimes = [];
  let incog = false;

  // Pause helpers
  function nowMs(){ return Date.now(); }
  async function isPausedForSub(sub){
    try{
      const obj = await safeSyncGet([PAUSE_MAP]);
      const map = obj[PAUSE_MAP] || {};
      const until = map[sub] || 0;
      return until && until > nowMs();
    }catch{ return false; }
  }
  function setPauseForSub(sub, minutes){
    return new Promise((resolve)=>{
      try{
        chrome.storage.sync.get([PAUSE_MAP], (o)=>{
          const map = o[PAUSE_MAP] || {};
          if (minutes>0){ map[sub] = nowMs() + minutes*60*1000; }
          else { delete map[sub]; }
          chrome.storage.sync.set({ [PAUSE_MAP]: map }, ()=> resolve(true));
        });
      }catch{ resolve(false); }
    });
  }

  // Utilities
  function getPathKey(pathname) {
    // Normalize trailing slashes
    let path = pathname.replace(/\/$/, "");

    // Optionally collapse numeric or UUID segments to ":id" to make rules easier
    path = path
      .split("/")
      .map((seg) => (seg.match(/^[0-9a-fA-F-]{6,}$/) ? ":id" : seg))
      .join("/");

    return path || "/";
  }

  // lazy-load html2canvas for screenshots
  let html2cLoaded = false;
  async function ensureHtml2CanvasLoaded(){
    if (html2cLoaded) return true;
    return new Promise((resolve)=>{
      try{
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
        s.onload = ()=>{ html2cLoaded = true; resolve(true); };
        s.onerror = ()=> resolve(false);
        document.documentElement.appendChild(s);
      }catch{ resolve(false); }
    });
  }

  async function captureAndUploadScreenshot(title){
    try{
      const ok = await ensureHtml2CanvasLoaded();
      if (!ok || !(window.html2canvas)) return;
      const canvas = await window.html2canvas(document.body, { useCORS:true, logging:false, scale:1 });
      const dataUrl = canvas.toDataURL('image/png');
      const sub = getSubdomainFromHost(location.host);
      const gas = await getGasUrlForSub(sub);
      if (!gas) return;
      await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'uploadScreenshot', sub, path: getPathKey(location.pathname), title: title||'Training Screenshot', image: dataUrl }) });
    }catch{}
  }

  function safeSyncGet(keys){
    return new Promise((resolve)=>{
      try{
        if (!chrome.runtime || !chrome.runtime.id) return resolve({});
        chrome.storage.sync.get(keys, (res)=>{
          const err = chrome.runtime.lastError;
          if (err) return resolve({});
          resolve(res||{});
        });
      }catch{ resolve({}); }
    });
  }

  function loadGlobalAiKeys(){
    return safeSyncGet([GLOBAL_AI_KEYS]).then(o=> o[GLOBAL_AI_KEYS] || {});
  }

  // ---------- Lightweight Analytics (for dashboard) ----------
  function dayIndex(){ return Math.floor(Date.now()/86400000); }
  function rotateSeries(arr, steps){
    const a = (arr || Array(7).fill(0)).slice(0,7);
    let s = Math.max(0, Math.min(7, steps|0));
    while(s-->0){ a.shift(); a.push(0); }
    return a;
  }
  function updateMetric(metric, amount){
    try{
      const keys = ['sdsl_clicks','sdsl_tasks','sdsl_hist_day','sdsl_hist_clicks','sdsl_hist_tasks'];
      chrome.storage.sync.get(keys, (o)=>{
        const today = dayIndex();
        const last = o.sdsl_hist_day || today;
        const steps = today>last ? Math.min(7, today-last) : 0;
        let hClicks = rotateSeries(o.sdsl_hist_clicks, steps);
        let hTasks  = rotateSeries(o.sdsl_hist_tasks, steps);
        const patch = { sdsl_hist_day: today };
        if (metric==='clicks'){
          const clicks = (o.sdsl_clicks||0) + (amount||0);
          hClicks[hClicks.length-1] += (amount||0);
          patch.sdsl_clicks = clicks; patch.sdsl_hist_clicks = hClicks;
        } else if (metric==='tasks'){
          const tasks = (o.sdsl_tasks||0) + (amount||0);
          hTasks[hTasks.length-1] += (amount||0);
          patch.sdsl_tasks = tasks; patch.sdsl_hist_tasks = hTasks;
        }
        chrome.storage.sync.set(patch, ()=>{});
      });
    }catch{}
  }
  function isFromWidget(target){
    try{
      const host = document.getElementById(EXT_ID);
      return !!(host && host.contains(target));
    }catch{ return false; }
  }
  // Count page clicks (excluding clicks inside our widget)
  document.addEventListener('click', (e)=>{
    try{ if (isFromWidget(e.target)) return; }catch{}
    updateMetric('clicks', 1);
  }, true);

  function withTraining(prompt, snippets){
    if (!snippets || !snippets.length) return prompt;
    const ctx = JSON.stringify(snippets.map(x=>({ title:x.title, actions:x.actions }))); 
    return `Use the following training snippets before executing any task. Actions are arrays of {type, selector, value}.\nTraining:\n${ctx}\n\nUser: ${prompt}`;
  }

  function applyProviderVisibility(provider) {
    const root = shadowRoot;
    if (!root) return;
    const gem = root.querySelector('[data-ai-gemini]');
    const ds = root.querySelector('[data-ai-deepseek]');
    if (gem) gem.style.display = provider === 'gemini' ? '' : 'none';
    if (ds) ds.style.display = provider === 'deepseek' ? '' : 'none';
  }

  function storageGet(keys) {
    return safeSyncGet(keys);
  }

  function getSubdomainFromHost(host) {
    // expect something like ses.gov.school.edu.sl; return 'ses'
    const parts = String(host).toLowerCase().split('.');
    const idx = parts.indexOf('gov');
    if (idx > 0) return parts[idx-1];
    // fallback: first label
    return parts[0] || 'unknown';
  }

  function detectRoleFromPath(path) {
    const p = path.toLowerCase();
    if (/(^|\/)admin(-|\/|$)/.test(p)) return 'admin';
    if (/(^|\/)(teacher|staff)(-|\/|$)/.test(p)) return 'teacher';
    if (/(^|\/)student(-|\/|$)/.test(p)) return 'student';
    if (/(^|\/)(parent|guardian)(-|\/|$)/.test(p)) return 'guardian';
    if (/(^|\/)(finance|account)(-|\/|$)/.test(p)) return 'finance';
    return 'unknown';
  }

  function loadSchoolConfig(subdomain) {
    return safeSyncGet([STORE_MAP]).then((obj)=>{
      const map = obj[STORE_MAP] || {};
      return map[subdomain] || null;
    });
  }

  async function getGasUrlForSub(sub){
    try{
      // 1) Per-school GAS URL
      const obj = await safeSyncGet([STORE_MAP, 'sdsl_gas_global']);
      const map = obj[STORE_MAP] || {};
      const school = map[sub] || {};
      if (school.gasUrl && typeof school.gasUrl === 'string' && school.gasUrl.startsWith('http')) return school.gasUrl.trim();

      // 2) Global fallback from Options
      const globalGas = obj['sdsl_gas_global'];
      if (globalGas && typeof globalGas === 'string' && globalGas.startsWith('http')) return globalGas.trim();

      // 3) Superadmin config (if present in AI pages)
      try{ if (window.SDSL_CFG && window.SDSL_CFG.GAS_BASE) return String(window.SDSL_CFG.GAS_BASE); }catch{}

      // 4) Hardcoded dev fallback
      return 'https://script.google.com/macros/s/AKfycbzOe9vTqU2VUfxAk6VFztNPnyuDj0Ath0mU1GMG7FVkROhTu249CY7aV6GMz8BygHPddg/exec';
    }catch{
      return 'https://script.google.com/macros/s/AKfycbzOe9vTqU2VUfxAk6VFztNPnyuDj0Ath0mU1GMG7FVkROhTu249CY7aV6GMz8BygHPddg/exec';
    }
  }

  function loadRouteCfg(sub){
    return safeSyncGet([ROUTE_CFG_PREFIX + sub]).then(o=> o[ROUTE_CFG_PREFIX + sub] || {});
  }

  function trainingKey(sub){ return TRAINING_PREFIX + sub; }
  function loadTrainingLocal(sub){
    return safeSyncGet([trainingKey(sub)]).then((obj)=> obj[trainingKey(sub)] || {});
  }
  function saveTrainingLocal(sub, data){
    return new Promise((resolve)=>{
      chrome.storage.sync.set({ [trainingKey(sub)]: data }, resolve);
    });
  }
  async function loadTraining(sub){
    // Try cloud map first
    try{
      const gas = await getGasUrlForSub(sub);
      if (gas){
        const res = await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'listTrainingMap', sub }) });
        if (res.ok){
          const j = await res.json();
          if (j && j.ok && j.map && typeof j.map === 'object') return j.map; // { [pathKey]: [ {id,title,actions,steps} ] }
        }
      }
    }catch{}
    // Fallback to local
    return await loadTrainingLocal(sub);
  }
  async function cloudSaveSnippet(sub, pathKey, title, actions){
    try{
      const gas = await getGasUrlForSub(sub);
      const res = await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'saveTrainingSnippet', sub, path: pathKey, title, actions }) });
      return await res.json();
    }catch(e){ return { ok:false, error:String(e) }; }
  }
  async function cloudRenameSnippet(sub, id, title){
    try{
      const gas = await getGasUrlForSub(sub);
      const res = await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'renameTrainingSnippet', sub, id, title }) });
      return await res.json();
    }catch(e){ return { ok:false, error:String(e) }; }
  }
  async function cloudDeleteSnippet(sub, id){
    try{
      const gas = await getGasUrlForSub(sub);
      const res = await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'deleteTrainingSnippet', sub, id }) });
      return await res.json();
    }catch(e){ return { ok:false, error:String(e) }; }
  }

  function getOnboardKey(sub){ return ONBOARD_PREFIX + sub; }
  function isOnboarded(sub){
    return new Promise((resolve)=>{
      chrome.storage.sync.get([getOnboardKey(sub)], (obj)=> resolve(!!obj[getOnboardKey(sub)]));
    });
  }
  function setOnboarded(sub, data){
    return new Promise((resolve)=>{
      chrome.storage.sync.set({ [getOnboardKey(sub)]: data || { done:true } }, resolve);
    });
  }

  async function recordUsage(event){
    try{
      const now = Date.now();
      const evt = Object.assign({ t: now, url: location.href }, event||{});
      // store locally
      chrome.storage.local.get([USAGE_KEY], (obj)=>{
        const data = obj[USAGE_KEY] || { createdAt: now, events: [] };
        data.events.push(evt);
        chrome.storage.local.set({ [USAGE_KEY]: data });
      });
      // forward to GAS if configured
      const sub = evt.sub || getSubdomainFromHost(location.host);
      const gas = await getGasUrlForSub(sub);
      if (gas){
        try{
          await fetch(gas, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ op: 'logEvent', sub, event: evt })
          });
        }catch(e){ /* ignore network errors */ }
      }
    }catch{ /* ignore */ }
  }

  function getUniqueSelector(el){
    if (!el) return '';
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(el.name)}"]`;
    let path = el.tagName.toLowerCase();
    if (el.classList && el.classList.length) path += '.' + [...el.classList].slice(0,3).map(c=>CSS.escape(c)).join('.');
    const parent = el.parentElement;
    if (!parent) return path;
    const siblings = [...parent.children].filter(n=>n.tagName===el.tagName);
    const idx = siblings.indexOf(el);
    if (idx>=0 && siblings.length>1) path += `:nth-of-type(${idx+1})`;
    return getUniqueSelector(parent) + ' > ' + path;
  }

  function attachRecorder(){
    if (attachRecorder._attached) return; attachRecorder._attached = true;
    document.addEventListener('click', (e)=>{
      if (!isRecording) return;
      const el = e.target;
      const sel = getUniqueSelector(el);
      recordedSteps.push({ type:'click', selector: sel });
    }, true);
    document.addEventListener('change', (e)=>{
      if (!isRecording) return;
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const sel = getUniqueSelector(el);
      const val = (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) ? el.value : '';
      recordedSteps.push({ type:'fill', selector: sel, value: val });
    }, true);
  }

  async function callGemini({ prompt, path, url, key, model, sub, role }) {
    if (!key) throw new Error('Gemini API key not set');
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const system = `You are the in-app assistant for the School District Sierra Leone portal (school subdomain: ${sub}). Only act as help/support for this school. Do not discuss other topics. Consider current role: ${role}.
Reply ONLY in strict JSON with keys: text (string), actions (array of tool calls).
Allowed tools (choose minimal set):
- { type: 'click', selector }
- { type: 'fill', selector, value }
- { type: 'select', selector, value } // selects option by visible text/value
- { type: 'waitFor', selector?: string, ms?: number }
- { type: 'scrollTo', selector }
- { type: 'extract', selector, attr?: 'text'|'value'|'href'|'src' }
- { type: 'announce', value } // status text for user
- { type: 'goto', url } // same-origin admin pages only
- { type: 'openWizard', flowId, params?: object } // request a guided flow
`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: `${system}\n\nCurrent URL: ${url}\nPath: ${path}\nInstruction: ${prompt}` }] }]
    };
    const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const j = await res.json();
    // Gemini returns text blocks; try to parse JSON from the first candidate
    const text = j.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return safeParseAiJson(text);
  }

  async function callDeepseek({ prompt, path, url, key, model, sub, role }) {
    if (!key) throw new Error('DeepSeek API key not set');
    const endpoint = 'https://api.deepseek.com/v1/chat/completions';
    const messages = [
      { role: 'system', content: `You are the in-app assistant for the School District Sierra Leone portal (school subdomain: ${sub}). Only act as help/support for this school. Do not discuss other topics. Consider current role: ${role}.
Reply ONLY in strict JSON with keys: text (string), actions (array of tool calls).
Allowed tools (choose minimal set):
- { type: 'click', selector }
- { type: 'fill', selector, value }
- { type: 'select', selector, value }
- { type: 'waitFor', selector?: string, ms?: number }
- { type: 'scrollTo', selector }
- { type: 'extract', selector, attr?: 'text'|'value'|'href'|'src' }
- { type: 'announce', value }
- { type: 'goto', url }
- { type: 'openWizard', flowId, params?: object }` },
      { role: 'user', content: `Current URL: ${url}\nPath: ${path}\nInstruction: ${prompt}` }
    ];
    const body = { model, messages, temperature: 0.2 };
    const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);
    const j = await res.json();
    const content = j.choices?.[0]?.message?.content || '';
    return safeParseAiJson(content);
  }

  function safeParseAiJson(s) {
    // try block code fences
    const m = String(s).match(/```(?:json)?\n([\s\S]*?)\n```/);
    const raw = m ? m[1] : String(s);
    try {
      const parsed = JSON.parse(raw);
      return { text: String(parsed.text || ''), actions: Array.isArray(parsed.actions) ? parsed.actions : [] };
    } catch {
      // fallback: return plain text
      return { text: raw || '(No response)', actions: [] };
    }
  }

  function openAssistant(startVoice){
    if (!shadowRoot) ensureUI();
    const container = shadowRoot && shadowRoot.querySelector('[data-sdsl-container]');
    if (!container) return;
    container.setAttribute('data-open','true');
    container.setAttribute('data-tab','ai');
    renderWidget(container);
    if (startVoice) {
      startVoiceCapture();
    }
  }

  function startVoiceCapture(){
    try{
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) { return; }
      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      const container = shadowRoot && shadowRoot.querySelector('[data-sdsl-container]');
      const input = container && container.querySelector('.sdsl-ai-input');
      rec.onresult = (ev)=>{
        const text = ev.results && ev.results[0] && ev.results[0][0] && ev.results[0][0].transcript || '';
        if (input){ input.value = text; }
        const form = container && container.querySelector('.sdsl-ai-form');
        if (form){ form.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true })); }
        recordUsage({ type:'ai_voice', path: getPathKey(location.pathname), sub: getSubdomainFromHost(location.host) });
      };
      rec.onerror = ()=>{};
      rec.start();
    }catch{}
  }

  async function loadHelpData() {
    try {
      const url = chrome.runtime.getURL("help-content.json");
      const res = await fetch(url);
      helpData = await res.json();
    } catch (e) {
      console.warn("SDSL Help: failed to load help-content.json", e);
      helpData = {};
    }
  }

  function ensureUI() {
    if (document.getElementById(EXT_ID)) return;

    const host = document.createElement("div");
    host.id = EXT_ID;
    host.style.all = "initial"; // reduce style leakage
    host.style.position = "fixed";
    host.style.top = "0";
    host.style.right = "0";
    host.style.zIndex = "2147483647"; // max
    // Keep host clickable so the pill inside can receive events; we already gate panel pointer-events by open state
    host.style.pointerEvents = "auto";
    // Ensure the host itself doesn't create a large invisible box
    host.style.width = "0";
    host.style.height = "0";
    host.style.overflow = "visible";

    shadowRoot = host.attachShadow({ mode: "open" });

    // Attach stylesheet inside shadow DOM
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("styles.css");

    const container = document.createElement("div");
    container.setAttribute("data-sdsl-container", "");
    // Allow children (pill/panel) to receive clicks; host is 0x0 so this won't block the page
    container.style.pointerEvents = 'auto';

    shadowRoot.appendChild(link);
    shadowRoot.appendChild(container);

    document.documentElement.appendChild(host);

    // Initial render
    renderWidget(container);

    // Hook keyboard once
    if (!quickKeysHooked){
      quickKeysHooked = true;
      window.addEventListener('keydown', onGlobalKey);
    }
  }

  async function onGlobalKey(e){
    // Pause toggle: Alt+Shift+P toggles pause for this subdomain
    if (e.code==='KeyP' && e.altKey && e.shiftKey){
      const sub = getSubdomainFromHost(location.host);
      const paused = await isPausedForSub(sub);
      if (paused){
        await setPauseForSub(sub, 0);
        alert('SDSL Assistant resumed for '+sub+'.');
        onRouteChange();
      } else {
        await setPauseForSub(sub, 30);
        alert('SDSL Assistant paused on '+sub+' for 30 minutes. Press Alt+Shift+P to resume.');
        removeUI();
      }
      e.preventDefault();
      return;
    }
    // ignore if typing in input/textarea or contentEditable
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag==='input' || tag==='textarea' || (e.target && e.target.isContentEditable)) return;
    // Ignore if the event originated from inside our shadow quick UI
    const path = (typeof e.composedPath === 'function') ? e.composedPath() : [];
    if (path && path.some(n => n && n.getAttribute && (n.getAttribute('data-quick') !== null || n.getAttribute('data-show') !== null))){
      return;
    }
    // Also ignore if focused element is editable (robust)
    const ae = document.activeElement;
    if (ae && ((ae.tagName||'').toLowerCase()==='input' || (ae.tagName||'').toLowerCase()==='textarea' || ae.isContentEditable)) return;
    // If our quick overlay is already open, do not treat keys as global shortcuts
    if (quickModalEl && quickModalEl.style && quickModalEl.style.display === 'flex'){
      // Also ignore double-space while overlay is visible to avoid clearing current text
      return;
    }
    const pathKey = getPathKey(location.pathname);
    const isDashboard = /-dashboard(\b|\/)/.test(pathKey);
    // Gate shortcuts by Superadmin per-route flag (default: disabled)
    const sub = getSubdomainFromHost(location.host);
    const rmap = await loadRouteCfg(sub);
    const r = rmap[pathKey];
    const allowShort = !(r && r.allowShortcuts === false); // default Yes
    if ((e.code === 'KeyV' || e.key === 'v' || e.key === 'V') && isDashboard){
      if (!allowShort) return; // blocked by route settings
      // Always open overlay; submission will gate on configuration
      openQuickVoice();
      e.preventDefault();
      return;
    }
    if (e.code === 'Space' || e.key === ' '){
      if (!allowShort) return; // blocked by route settings
      // double-space opens quick text
      const now = Date.now();
      spaceTimes.push(now);
      if (spaceTimes.length > 2) spaceTimes.shift();
      if (spaceTimes.length === 2 && (spaceTimes[1] - spaceTimes[0]) < 450){
        if (isDashboard){ openQuickText(); e.preventDefault(); }
        spaceTimes = [];
      }
      return;
    }
    if (e.key === 'Escape'){
      closeQuick();
    }
  }

  function ensureQuickModal(){
    if (quickModalEl) return quickModalEl;
    const wrap = document.createElement('div');
    wrap.setAttribute('data-quick', '');
    wrap.innerHTML = `
      <style>
        .qa-backdrop{ position:fixed; inset:0; background: transparent; display:none; z-index:2147483645; }
        .qa-wrap{ position:fixed; top:16px; left:50%; transform:translateX(-50%); z-index:2147483646; display:none; align-items:center; gap:12px; }
        .qa-card{ backdrop-filter: blur(10px); background: rgba(15,23,42,0.6); border:1px solid rgba(255,255,255,0.12); box-shadow: 0 8px 40px rgba(0,0,0,0.35); border-radius:12px; padding:10px 12px; width:min(40vw, 520px); min-width:280px; box-sizing:border-box; }
        .qa-input{ width:100%; height:40px; background: transparent; outline:none; border:0; color:white; font:16px/1.2 Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial; }
        .qa-glow{ width:72px; height:72px; border-radius:999px; background:conic-gradient(from 0deg, #7c3aed, #06b6d4, #22d3ee, #7c3aed); filter: blur(14px) saturate(1.2); animation: spin 3s linear infinite; opacity:0.9; }
        @keyframes spin{ to{ transform: rotate(360deg); } }
        .qa-voice-note{ color:#cbd5e1; font-size:12px; margin-left:8px; }
        .qa-status{ color:#e2e8f0; font-size:12px; margin-left:8px; }
        .qa-trans{ color:#94a3b8; font-size:12px; margin-top:6px; max-width:min(40vw, 520px); }
        .qa-suggest{ display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; }
        .qa-chip{ background:#1e293b; color:#e2e8f0; border:1px solid rgba(255,255,255,0.12); border-radius:999px; padding:6px 10px; font-size:12px; cursor:pointer; }
        .qa-chip:hover{ background:#0f172a; }
      </style>
      <div class="qa-backdrop" data-backdrop style="pointer-events:auto"></div>
      <div class="qa-wrap" data-show style="pointer-events:auto">
        <div class="qa-card" data-text style="display:none">
          <input class="qa-input" type="text" placeholder="Ask SDSL… (Enter to send, Esc to close)" />
          <span class="qa-status" data-status style="display:none"></span>
          <div class="qa-suggest">
            <button class="qa-chip" type="button" data-suggest="Add a new student: Name=, Admission No=, Class=, Section=">Add student</button>
            <button class="qa-chip" type="button" data-suggest="Create a timetable for class: , week starting: ">Create timetable</button>
            <button class="qa-chip" type="button" data-suggest="Record attendance for class:  today">Record attendance</button>
            <button class="qa-chip" type="button" data-suggest="Generate ID card for student: Name= , Admission No= ">Generate ID card</button>
          </div>
          <div class="qa-trans" data-trans style="display:none"></div>
        </div>
        <div class="qa-card" data-voice style="display:none; align-items:center;">
          <div class="qa-glow"></div>
          <div class="qa-voice-note">Listening… speak now (Esc to cancel)</div>
          <span class="qa-status" data-status style="display:none"></span>
        </div>
      </div>`;
    shadowRoot.appendChild(wrap);
    quickModalEl = wrap.querySelector('[data-show]');
    quickInputEl = wrap.querySelector('.qa-input');
    const backdrop = wrap.querySelector('[data-backdrop]');
    backdrop && backdrop.addEventListener('click', closeQuick);
    const transEl = wrap.querySelector('[data-trans]');
    quickInputEl && quickInputEl.addEventListener('keydown', (e)=>{
      if (e.key==='Enter'){
        const v = quickInputEl.value.trim();
        if (v){
          // keep overlay open; show working
          const statusEl = wrap.querySelector('[data-text] [data-status]');
          if (statusEl){ statusEl.style.display='inline'; statusEl.textContent = 'Working on it…'; }
          quickInputEl.disabled = true;
          submitQuickPrompt(v);
          // re-enable shortly; submitQuickPrompt will also toggle status itself
          setTimeout(()=>{ quickInputEl && (quickInputEl.disabled=false); }, 1800);
        }
      }else if (e.key==='Escape'){ closeQuick(); }
    });
    // Suggestion chips
    wrap.querySelectorAll('[data-suggest]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const text = btn.getAttribute('data-suggest') || '';
        if (quickInputEl){ quickInputEl.value = text; quickInputEl.focus(); quickInputEl.selectionStart = quickInputEl.selectionEnd = text.length; }
      });
    });
    return quickModalEl;
  }

  function openQuickText(opts){
    const el = ensureQuickModal();
    el.style.display = 'flex';
    const bd = shadowRoot.querySelector('[data-backdrop]'); if (bd) bd.style.display = 'block';
    // Optional: position overlay just below the pill to avoid overlap
    try{
      const wrap = shadowRoot && shadowRoot.querySelector('.qa-wrap');
      if (wrap){
        if (opts && opts.belowPill){
          const pillSel = (opts && opts.pillSelector) || '.sdsl-quick-pill';
          const pill = shadowRoot.querySelector(pillSel);
          if (pill){
            const r = pill.getBoundingClientRect();
            // Replace the pill in place: overlay exactly where the pill is
            wrap.style.transform = 'none';
            wrap.style.left = Math.round(r.left) + 'px';
            wrap.style.top = Math.round(r.top) + 'px';
            wrap.style.width = Math.round(r.width) + 'px';
            const card = wrap.querySelector('.qa-card');
            if (card){ card.style.width = '100%'; }
            // Temporarily hide the pill while overlay is active
            pill.style.visibility = 'hidden';
            // Store a marker so closeQuick can restore
            wrap.setAttribute('data-pill-hidden', '1');
            wrap.setAttribute('data-pill-sel', pillSel);
          } else {
            wrap.style.top = '16px';
          }
        } else {
          wrap.style.top = '16px';
          wrap.style.left = '50%';
          wrap.style.transform = 'translateX(-50%)';
          wrap.style.width = '';
        }
      }
    }catch{}
    stopQuickVoice();
    // Reset double-space detection when opening
    spaceTimes = [];
    const voice = el.querySelector('[data-voice]'); if (voice) voice.style.display='none';
    const text = el.querySelector('[data-text]'); if (text) text.style.display='block';
    if (quickInputEl){ quickInputEl.value = ''; quickInputEl.focus(); }
  }

  function openQuickVoice(){
    const el = ensureQuickModal();
    el.style.display = 'flex';
    const bd = shadowRoot.querySelector('[data-backdrop]'); if (bd) bd.style.display = 'block';
    // Reset double-space detection when opening
    spaceTimes = [];
    const textCard = el.querySelector('[data-text]');
    const voiceCard = el.querySelector('[data-voice]');
    if (textCard) textCard.style.display = 'none';
    if (voiceCard) voiceCard.style.display = 'flex';
    const transEl = shadowRoot && shadowRoot.querySelector('[data-trans]');
    if (transEl){ transEl.style.display='block'; transEl.textContent = ''; }
    startQuickVoice();
  }

  function closeQuick(){
    if (!quickModalEl) return;
    quickModalEl.style.display = 'none';
    const bd = shadowRoot.querySelector('[data-backdrop]'); if (bd) bd.style.display = 'none';
    stopQuickVoice();
  }

  function submitQuickPrompt(text){
    // Prefer direct call; fall back to hidden form only on root where sidebar exists
    const status = shadowRoot && shadowRoot.querySelector('[data-status]');
    if (status){ status.style.display='inline'; status.textContent = 'Working on it…'; }
    appendAiLog(null, 'user', text);
    // Count an AI task
    updateMetric('tasks', 1);
    (async ()=>{
      const pathKey = getPathKey(location.pathname);
      const sub = getSubdomainFromHost(location.host);
      // Prefer explicit role from Route Config if set
      let role = detectRoleFromPath(pathKey);
      try{
        const rmap = await loadRouteCfg(sub);
        if (rmap[pathKey] && rmap[pathKey].role) role = rmap[pathKey].role;
      }catch{}
      const isDashboard = /-dashboard(\b|\/)/.test(pathKey);
      const canExecute = isDashboard && role==='admin';
      // Ensure configured before calling provider
      const configured = await isAIConfiguredForSub(sub);
      if (!configured){
        appendAiLog(null, 'system', 'Please configure the AI provider in the extension Options first.');
        if (status){ status.textContent = 'Not configured'; setTimeout(()=>{ if (status) status.style.display='none'; }, 1400); }
        return;
      }
      try{
        const schoolCfg = await loadSchoolConfig(sub) || {};
        const globalKeys = await loadGlobalAiKeys();
        const quick = await storageGet([STORE.provider, STORE.geminiKey, STORE.geminiModel, STORE.deepseekKey, STORE.deepseekModel]);
        const locked = !!schoolCfg.locked;
        const allowOverride = (!locked && role==='admin');
        const provider = (allowOverride ? (quick[STORE.provider] || schoolCfg.provider || globalKeys.provider) : (schoolCfg.provider || globalKeys.provider)) || 'proxy';
        let data = null;
        if (provider === 'gemini'){
          const key = allowOverride ? (quick[STORE.geminiKey] || schoolCfg.geminiKey || globalKeys.geminiKey) : (schoolCfg.geminiKey || globalKeys.geminiKey);
          const model = allowOverride ? (quick[STORE.geminiModel] || schoolCfg.geminiModel || globalKeys.geminiModel || 'gemini-1.5-flash') : (schoolCfg.geminiModel || globalKeys.geminiModel || 'gemini-1.5-flash');
          const base = await loadTraining('gov'); const train = await loadTraining(sub); const pageTrain = [ ...(base[pathKey]||[]), ...(train[pathKey]||[]) ];
          data = await callGemini({ prompt: withTraining(text, pageTrain), path: pathKey, url: location.href, key, model, sub, role });
        } else if (provider === 'deepseek'){
          const key = allowOverride ? (quick[STORE.deepseekKey] || schoolCfg.deepseekKey || globalKeys.deepseekKey) : (schoolCfg.deepseekKey || globalKeys.deepseekKey);
          const model = allowOverride ? (quick[STORE.deepseekModel] || schoolCfg.deepseekModel || globalKeys.deepseekModel || 'deepseek-chat') : (schoolCfg.deepseekModel || globalKeys.deepseekModel || 'deepseek-chat');
          const base = await loadTraining('gov'); const train = await loadTraining(sub); const pageTrain = [ ...(base[pathKey]||[]), ...(train[pathKey]||[]) ];
          data = await callDeepseek({ prompt: withTraining(text, pageTrain), path: pathKey, url: location.href, key, model, sub, role });
        } else {
          const payload = { prompt: text, url: location.href, path: pathKey };
          const res = await fetch(AI_ENDPOINT, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload), credentials:'omit' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = await res.json();
        }
        const reply = data.text || '(No response)';
        appendAiLog(null, 'assistant', reply);
        if (Array.isArray(data.actions)){
          if (canExecute){
            // Phase 1: require manual confirmation via preview
            try{ await openActionPreview(data.actions); }
            catch(e){
              // Fallback: run directly if preview fails
              for (const action of data.actions){
                try{ await executeAction(action); recordUsage({ type:'ai_action', path: pathKey, sub }); }
                catch(err){ appendAiLog(null, 'system', `Action error: ${err.message||err}`); }
              }
            }
          } else {
            appendAiLog(null, 'system', 'Note: Actions returned but not executed on this page.');
          }
        }
      }catch(err){
        appendAiLog(null, 'system', `Request failed: ${err.message||err}`);
      } finally {
        if (status){ status.textContent = 'Done'; setTimeout(()=>{ if (status) status.style.display='none'; }, 1200); }
      }
    })();
  }

  function startQuickVoice(){
    try{
      const voiceCard = shadowRoot && shadowRoot.querySelector('[data-voice]');
      const statusEl = voiceCard && voiceCard.querySelector('[data-status]');
      const transEl = shadowRoot && shadowRoot.querySelector('[data-trans]');
      const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Rec){
        if (statusEl){ statusEl.style.display='inline'; statusEl.textContent = 'Voice not supported in this browser.'; }
        return;
      }
      stopQuickVoice();
      quickVoiceRec = new Rec();
      quickVoiceRec.lang = 'en-US';
      quickVoiceRec.interimResults = true;
      quickVoiceRec.maxAlternatives = 1;
      quickListening = true;
      if (statusEl){ statusEl.style.display='inline'; statusEl.textContent = 'Listening…'; }
      quickVoiceRec.onresult = (e)=>{
        if (!e.results) return;
        let finalText = '';
        let interimText = '';
        for (let i=0; i<e.results.length; i++){
          const res = e.results[i];
          const t = res[0] && res[0].transcript ? res[0].transcript : '';
          if (res.isFinal) finalText += t + ' ';
          else interimText += t + ' ';
        }
        if (transEl){
          transEl.style.display = 'block';
          transEl.textContent = (finalText || interimText).trim();
        }
        // When we receive a final segment, submit but keep overlay open
        if (finalText.trim()){
          const input = shadowRoot && shadowRoot.querySelector('.qa-input');
          if (input){ input.value = finalText.trim(); }
          submitQuickPrompt(finalText.trim());
          if (statusEl){ statusEl.style.display='inline'; statusEl.textContent = 'Transcribed. Working…'; }
        }
      };
      quickVoiceRec.onerror = (err)=>{
        quickListening=false;
        if (statusEl){
          const msg = (err && err.error) ? String(err.error) : 'Error';
          if (msg === 'not-allowed' || msg === 'denied'){
            statusEl.textContent = 'Microphone blocked. Click the lock icon → Site settings → Allow microphone.';
          } else if (msg === 'no-speech'){
            statusEl.textContent = 'No speech detected. Press V and try again.';
          } else {
            statusEl.textContent = `Voice error: ${msg}`;
          }
          statusEl.style.display='inline';
        }
        // Keep overlay open so user can see the message
      };
      quickVoiceRec.onend = ()=>{ quickListening=false; };
      quickVoiceRec.start();
    }catch{
      // Keep overlay open to show any status message
    }
  }

  function stopQuickVoice(){ try{ if (quickVoiceRec){ quickVoiceRec.stop(); quickVoiceRec = null; } }catch{}
  }

  function renderWidget(container) {
    const pathKey = getPathKey(location.pathname);
    const match = helpData[pathKey] || null;
    const sub = getSubdomainFromHost(location.host);

    const isOpen = container.getAttribute("data-open") === "true";
    // Default to AI tab for non-root subdomains
    const defaultTab = sub === 'gov' ? 'help' : 'ai';
    const activeTab = container.getAttribute("data-tab") || defaultTab;

    const role = detectRoleFromPath(pathKey);
    const isDashboard = /-dashboard(\b|\/)/.test(pathKey);
    // Sidebar remains restricted to root 'gov'. Also gate by Route Config showChat flag (default No when unset)
    const routeShow = container.getAttribute('data-route-showchat');
    let canSeeAI = isDashboard && (sub==='gov') && (routeShow === 'yes');
    const canExecute = isDashboard && role === 'admin';
    const canSeeSettings = false; // settings moved to extension options
    const canTrainHere = (sub === 'gov') && canExecute; // training only on root domain

    // Centered quick-access input pill and dynamic suggestions.
    // Shown on: non-gov dashboards, and gov admin-dashboard (with a Superadmin button on the left).
    const isGovAdmin = (sub === 'gov') && /admin-dashboard(\b|\/)/.test(pathKey);
    if ((sub !== 'gov' && isDashboard) || isGovAdmin){
      // Build contextual placeholder from school name (robust against counters like "0")
      function sanitizeName(raw){
        if (!raw) return '';
        let s = String(raw)
          .replace(/\|.*/, '')                // strip after |
          .replace(/^Welcome\s*-?\s*/i, '')   // strip leading Welcome -
          .replace(/\bSuper\s*admin\b.*/i, '') // strip trailing page labels
          .replace(/\s+/g, ' ')
          .trim();
        // Keep only words that have at least one letter
        const words = s.split(' ').filter(w => /[A-Za-z]/.test(w));
        s = words.join(' ').trim();
        // Limit to first 4 words to avoid very long brands
        s = s.split(' ').slice(0, 4).join(' ');
        return s;
      }
      function titleToName(){
        const title = (document && document.title) ? document.title : '';
        const m = title.match(/Welcome\s*-\s*([^|]+)/i) || title.match(/Welcome\s+to\s+([^|]+)/i);
        return sanitizeName(m && m[1] ? m[1] : title);
      }
      function elToName(){
        const el = document.querySelector('[data-school-name], .school-name, header h1, h1');
        return el ? sanitizeName(el.textContent || '') : '';
      }
      function subToName(){
        if (!sub || sub === 'gov') return '';
        const s = sub.replace(/[-_]/g, ' ');
        return s.split(' ').map(w => w.charAt(0).toUpperCase()+w.slice(1)).join(' ');
      }
      let schoolName = titleToName() || elToName() || subToName();
      if (!/[A-Za-z]/.test(schoolName)) schoolName = 'SDSL';
      const brand = schoolName.trim();
      const placeholderText = `Ask ${brand} AI anything… (Enter to send)`;
      const recentKey = `sdsl_recent_${sub}`;
      const showSuperadminBtn = isGovAdmin;
      container.innerHTML = `
        <div class="sdsl-quick-wrap" style="
          position:fixed; top:16px; left:50%; transform:translateX(-50%); z-index:2147483646;
          display:flex; flex-direction:column; align-items:center; gap:8px;
          width:0; height:0; overflow:visible; pointer-events:none;">
          <div class="sdsl-quick-row" style="display:flex; align-items:center; gap:8px; pointer-events:none;">
            ${showSuperadminBtn ? `<button class="sdsl-superadmin" type="button" title="Open Superadmin" style="
              height:${isGovAdmin?'32px':'36px'}; padding:0 10px; border-radius:8px; border:1px solid #303646; color:#e5e7eb; background:#111827; cursor:pointer; font:500 ${isGovAdmin?'12px':'13px'}/1 Inter; pointer-events:auto;">Superadmin</button>` : ''}
            <div class="sdsl-quick-pill" style="
              display:flex; align-items:center; gap:10px;
              min-width:${isGovAdmin?'240px':'280px'}; max-width:${isGovAdmin?'420px':'520px'}; width:${isGovAdmin?'32vw':'40vw'}; height:${isGovAdmin?'36px':'42px'};
              padding:0 12px; border-radius:999px;
              background:linear-gradient(135deg, rgba(23,30,46,.88), rgba(20,24,37,.92)); color:#e5e7eb;
              box-shadow:0 10px 30px rgba(0,0,0,.35), inset 0 0 0 1px rgba(255,255,255,.04);
              font:500 ${isGovAdmin?'13px':'14px'}/1 Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial; pointer-events:auto;">
              <span aria-hidden="true" style="display:inline-flex; width:18px; height:18px; border-radius:50%; background:linear-gradient(135deg,#60a5fa,#34d399); box-shadow:0 0 8px rgba(56,189,248,.5);"></span>
              <input class="sdsl-quick-input" type="text" placeholder="${placeholderText}" style="
                flex:1; background:transparent; border:0; outline:none; color:#e5e7eb; font:inherit; height:100%; pointer-events:auto;"/>
              <span aria-hidden="true" style="display:inline-flex; width:18px; height:18px; border-radius:50%; background:#1f2937; border:1px solid #374151;"></span>
            </div>
          </div>
          <div class="sdsl-quick-surface" style="position:relative; min-width:${isGovAdmin?'240px':'280px'}; max-width:${isGovAdmin?'420px':'520px'}; width:${isGovAdmin?'32vw':'40vw'}; pointer-events:none;">
            <div class="sdsl-quick-backdrop" style="
              display:none; position:absolute; inset:0; border-radius:12px; 
              background:rgba(9,12,20,.6); border:1px solid rgba(255,255,255,0.06);
              box-shadow:0 10px 30px rgba(0,0,0,.35); backdrop-filter:saturate(140%) blur(6px); pointer-events:none;
            "></div>
            <div class="sdsl-quick-suggest" style="
              display:none; position:relative; padding:8px; gap:8px; flex-wrap:wrap; justify-content:flex-start; pointer-events:none;
            "></div>
          </div>
        </div>`;

      const input = container.querySelector('.sdsl-quick-input');
      const suggestBox = container.querySelector('.sdsl-quick-suggest');
      const backdrop = container.querySelector('.sdsl-quick-backdrop');
      const pillDiv = container.querySelector('.sdsl-quick-pill');
      const superBtn = container.querySelector('.sdsl-superadmin');
      const quickWrap = container.querySelector('.sdsl-quick-wrap');

      // Ensure backdrop never keeps the header unclickable: clicking it closes itself and suggestions
      if (backdrop){
        backdrop.addEventListener('click', ()=>{
          if (suggestBox) suggestBox.style.display = 'none';
          backdrop.style.display = 'none';
          if (input) try{ input.blur(); }catch{}
        });
      }

      // Superadmin open (DEV ONLY) via background script
      if (superBtn){
        superBtn.addEventListener('click', ()=>{
          try{
            chrome.storage.sync.get(['sdsl_superadmin_dev_url'], (cfg)=>{
              const devUrl = (cfg && cfg.sdsl_superadmin_dev_url) || 'http://localhost:3000/ai/superadmin';
              chrome.runtime.sendMessage({ type:'sdsl_open_url', url: devUrl }, ()=>{});
            });
          }catch{}
        });
      }

      // Dev auth handshake: capture token from localhost site and persist in extension
      (function wireDevAuth(){
        try{
          if (window.__SDSL_DEV_AUTH_WIRED) return; // guard
          window.__SDSL_DEV_AUTH_WIRED = true;
          const ORIGINS = new Set([
            'http://localhost:3000','http://127.0.0.1:3000',
            'http://localhost:8000','http://127.0.0.1:8000',
          ]);
          try{ ORIGINS.add(location.origin); }catch{}

          // 1) URL-based capture: always parse sdsl_token from URL/hash if present
          try{
            const usp = new URLSearchParams(location.search);
            const hash = (location.hash||'').replace(/^#/,'');
            const hsp = new URLSearchParams(hash);
            const token = usp.get('sdsl_token') || hsp.get('sdsl_token');
            if (token){
              chrome.runtime.sendMessage({ type:'sdsl_set_token', token:String(token) }, ()=>{});
              // clean URL
              try{
                usp.delete('sdsl_token'); hsp.delete('sdsl_token');
                const q = usp.toString(); const h = hsp.toString();
                const next = location.pathname + (q?('?'+q):'') + (h?('#'+h):'');
                history.replaceState({}, '', next || location.pathname);
              }catch{}
            }
          }catch{}
          
          // 2) Listen for token via postMessage from allowed or same origin
          window.addEventListener('message', (ev)=>{
            try{
              if (!ev || !ev.data) return;
              const same = (ev.origin === location.origin);
              if (!same && !ORIGINS.has(ev.origin)) return;
              const d = ev.data || {};
              if (d && (d.type === 'SDSL_AUTH' || d.type === 'SDSL_TOKEN') && d.token){
                chrome.runtime.sendMessage({ type:'sdsl_set_token', token:String(d.token) }, ()=>{});
              }
              if (d && d.type === 'SDSL_SIGN_OUT'){
                chrome.runtime.sendMessage({ type:'sdsl_clear_token' }, ()=>{});
              }
              if (d && d.type === 'SDSL_LINK' && d.sub){
                try{ chrome.runtime.sendMessage({ type:'sdsl_set_school', school: { sub: String(d.sub).toLowerCase() } }, ()=>{}); }catch{}
              }
            }catch{}
          }, false);
        }catch{}
      })();


      function renderSuggestions(items){
        if (!suggestBox) return;
        const arr = (items || []).slice(0, 8);
        if (!arr.length){ suggestBox.innerHTML = ''; return; }
        suggestBox.innerHTML = arr.map(t=>
          `<button class="sdsl-chip" type="button" data-suggest="${t.replace(/"/g,'&quot;')}` + `" style="background:#1e293b; color:#e2e8f0; border:1px solid rgba(255,255,255,0.12); border-radius:999px; padding:6px 10px; font-size:12px; cursor:pointer;">${t.replace(/</g,'&lt;')}</button>`
        ).join('');
        suggestBox.querySelectorAll('.sdsl-chip').forEach(btn=>{
          btn.addEventListener('click', ()=>{
            const t = btn.getAttribute('data-suggest') || '';
            if (input){ input.value = t; input.focus(); input.selectionStart = input.selectionEnd = t.length; }
          });
        });
      }

      const defaultSuggestions = [
        'Add a new student: Name=, Admission No=, Class=, Section=',
        'Create a timetable for class: , week starting: ',
        'Record attendance for class:  today',
        'Generate ID card for student: Name= , Admission No= '
      ];
      function renderDefaultSuggestions(){ renderSuggestions(defaultSuggestions); }

      // Load recent suggestions for subdomain (fallback to defaults)
      chrome.storage.sync.get([recentKey], (res)=>{
        const recent = Array.isArray(res[recentKey]) ? res[recentKey] : [];
        if (recent.length){ renderSuggestions(recent); }
        else { renderDefaultSuggestions(); }
      });

      function saveRecent(text){
        chrome.storage.sync.get([recentKey], (res)=>{
          const cur = Array.isArray(res[recentKey]) ? res[recentKey] : [];
          const next = [text, ...cur.filter(x=>x!==text)].slice(0, 8);
          const payload = {}; payload[recentKey] = next; chrome.storage.sync.set(payload, ()=>{
            renderSuggestions(next);
          });
        });
      }

      if (input){
        input.addEventListener('focus', ()=>{ 
          if (suggestBox){ 
            if (!suggestBox.innerHTML.trim()) renderDefaultSuggestions();
            suggestBox.style.display = 'flex';
            suggestBox.style.pointerEvents = 'auto';
            if (backdrop){ backdrop.style.display = 'block'; backdrop.style.pointerEvents = 'auto'; }
          }
        });
        input.addEventListener('blur', ()=>{
          // hide if empty after a short delay to allow chip click
          setTimeout(()=>{ 
            if (suggestBox && (!input.value || input.value.trim()==='')){
              suggestBox.style.display = 'none';
              suggestBox.style.pointerEvents = 'none';
              if (backdrop){ backdrop.style.display = 'none'; backdrop.style.pointerEvents = 'none'; }
            }
          }, 120);
        });
        input.addEventListener('keydown', (e)=>{
          if (e.key === 'Enter'){
            const v = input.value.trim(); if (!v) return;
            saveRecent(v);
            submitQuickPrompt(v);
            input.value = '';
            if (suggestBox){ suggestBox.style.display = 'none'; suggestBox.style.pointerEvents = 'none'; }
            if (backdrop){ backdrop.style.display = 'none'; backdrop.style.pointerEvents = 'none'; }
          }
        });
        // Focus when clicking pill shell and show suggestions
        pillDiv && pillDiv.addEventListener('click', ()=>{ 
          if (suggestBox){ 
            if (!suggestBox.innerHTML.trim()) renderDefaultSuggestions();
            suggestBox.style.display = 'flex';
            suggestBox.style.pointerEvents = 'auto';
            if (backdrop){ backdrop.style.display = 'block'; backdrop.style.pointerEvents = 'auto'; }
          }
          input.focus(); 
        });

        // Also open suggestions on hover over the pill
        pillDiv && pillDiv.addEventListener('mouseenter', ()=>{
          if (suggestBox){ 
            if (!suggestBox.innerHTML.trim()) renderDefaultSuggestions();
            suggestBox.style.display = 'flex';
            suggestBox.style.pointerEvents = 'auto';
            if (backdrop){ backdrop.style.display = 'block'; backdrop.style.pointerEvents = 'auto'; }
          }
        });

        // Hide suggestions/backdrop when mouse leaves the quick area
        quickWrap && quickWrap.addEventListener('mouseleave', ()=>{
          if (suggestBox){ suggestBox.style.display = 'none'; suggestBox.style.pointerEvents = 'none'; }
          if (backdrop){ backdrop.style.display = 'none'; backdrop.style.pointerEvents = 'none'; }
          if (input) try{ input.blur(); }catch{}
        });

        // Click outside to close suggestions/backdrop
        const onDocClick = (ev)=>{
          const t = ev.target;
          const wrap = container.querySelector('.sdsl-quick-wrap');
          const surface = container.querySelector('.sdsl-quick-surface');
          const inside = (wrap && wrap.contains(t)) && (surface && surface.contains(t) || pillDiv.contains(t) || input.contains(t));
          if (!inside){
            if (suggestBox){ suggestBox.style.display = 'none'; suggestBox.style.pointerEvents = 'none'; }
            if (backdrop){ backdrop.style.display = 'none'; backdrop.style.pointerEvents = 'none'; }
          }
        };
        window.addEventListener('click', onDocClick, true);
      }
      return;
    }

    container.innerHTML = `
      <button class="sdsl-bubble ${isOpen ? 'hidden' : ''}" title="Open Help" aria-label="Open Help" style="pointer-events:auto">?
      </button>
      <section class="sdsl-panel ${isOpen ? 'open' : ''}" role="dialog" aria-label="SDSL Help & AI" style="pointer-events:${isOpen?'auto':'none'}">
        <header class="sdsl-header">
          <div class="sdsl-title">SDSL Assistant</div>
          ${canTrainHere ? `
          <div class="sdsl-row" style="gap:10px; align-items:center;">
            <label class="sdsl-label" style="font-size:12px;">Training Mode</label>
            <input type="checkbox" data-train-toggle ${isRecording||trainingMode? 'checked':''} />
          </div>` : ''}
          <button class="sdsl-close" title="Close" aria-label="Close">✕</button>
        </header>
        <nav class="sdsl-tabs" role="tablist">
          ${sub==='gov' ? `<button class="sdsl-tab ${activeTab==='help'?'active':''}" data-tab="help" role="tab" aria-selected="${activeTab==='help'}">Help</button>` : ''}
          ${canSeeAI ? `<button class="sdsl-tab ${activeTab==='ai'?'active':''}" data-tab="ai" role="tab" aria-selected="${activeTab==='ai'}">AI Assistant</button>` : ''}
        </nav>
        <div class="sdsl-panel-body">
          ${activeTab === 'help' ? `
            <div class="sdsl-help">
              ${match ? `
                <div class="sdsl-section">
                  <h3 class="sdsl-h3">${escapeHtml(match.title || 'Help for ' + pathKey)}</h3>
                  <p class="sdsl-p">${escapeHtml(match.tips || 'No tips available for this page yet.')}</p>
                </div>
                ${match.gif || match.image ? `
                  <div class="sdsl-section">
                    <h4 class="sdsl-h4">Quick Walkthrough</h4>
                    <img class="sdsl-media" src="${escapeAttr(match.gif || match.image)}" alt="Help walkthrough" />
                  </div>` : ''}
                ${match.video ? `
                  <div class="sdsl-section">
                    <h4 class="sdsl-h4">Video Tutorial</h4>
                    <div class="sdsl-video-wrap">
                      <iframe class="sdsl-iframe" src="${escapeAttr(embedYouTube(match.video))}" title="Help video" frameborder="0" allowfullscreen></iframe>
                    </div>
                  </div>` : ''}
                ${match.docs ? `
                  <div class="sdsl-section">
                    <a class="sdsl-docs" href="${escapeAttr(match.docs)}" target="_blank" rel="noopener noreferrer">Open full documentation</a>
                  </div>` : ''}
              ` : `
                <div class="sdsl-section">
                  <h3 class="sdsl-h3">No contextual help yet</h3>
                  <p class="sdsl-p">Path: <code>${escapeHtml(pathKey)}</code></p>
                  <p class="sdsl-p">Add content in <code>help-content.json</code> using the path as the key.</p>
                </div>
              `}
              ${!isDashboard ? `
                <div class="sdsl-section" data-support-block>
                  <h4 class="sdsl-h4">School Support</h4>
                  <div class="sdsl-p">Loading school support info…</div>
                </div>
              ` : ''}
              ${canTrainHere ? `
                <div class="sdsl-section">
                  <h4 class="sdsl-h4">Training (Admin)</h4>
                  <div data-training-list class="sdsl-p">Loading…</div>
                  <div class="sdsl-row">
                    <button class="sdsl-btn" data-train-record>${isRecording ? 'Stop Recording' : 'Start Recording'}</button>
                    <button class="sdsl-btn" data-train-save ${recordedSteps.length?'' : 'disabled'}>Save Snippet</button>
                  </div>
                </div>
              `: ''}
            </div>
          ` : `
            <div class="sdsl-ai">
              <div class="sdsl-ai-log" data-ai-log></div>
                      ${''}
              <form class="sdsl-ai-form">
                <input class="sdsl-ai-input" type="text" name="q" placeholder="Ask: e.g., Create a grade 7 assignment due Friday" aria-label="AI prompt" />
                <button class="sdsl-ai-send" type="submit" ${aiBusy?'disabled':''}>${aiBusy?'…':'Send'}</button>
              </form>
              <div class="sdsl-ai-note">${canExecute ? 'AI can automate simple tasks (fill/click) on this page.' : 'AI assistance is read-only on this page.'}</div>
            </div>
          `}
        </div>
      </section>
    `;

    const bubble = container.querySelector(".sdsl-bubble");
    const closeBtn = container.querySelector(".sdsl-close");
    const tabBtns = container.querySelectorAll(".sdsl-tab");
    const aiForm = container.querySelector(".sdsl-ai-form");
    const aiInput = container.querySelector(".sdsl-ai-input");
    const aiLogEl = container.querySelector('[data-ai-log]');
    const trainToggle = container.querySelector('[data-train-toggle]');
    const settings = container.querySelector('[data-ai-settings]');
    const providerSel = container.querySelector('[data-ai-provider]');
    const gemKey = container.querySelector('[data-ai-gemini-key]');
    const gemModel = container.querySelector('[data-ai-gemini-model]');
    const dsKey = container.querySelector('[data-ai-deepseek-key]');
    const dsModel = container.querySelector('[data-ai-deepseek-model]');
    const saveBtn = container.querySelector('[data-ai-save]');
    const trainList = container.querySelector('[data-training-list]');
    const trainBtn = container.querySelector('[data-train-record]');
    const trainSave = container.querySelector('[data-train-save]');

    // keep global ref
    widgetContainerEl = container;

    // replay chat history (persisted across renders)
    if (aiLogEl && aiLogBuffer.length){
      aiLogEl.innerHTML = '';
      for (const m of aiLogBuffer){
        const d = document.createElement('div');
        d.className = `sdsl-ai-msg sdsl-ai-${m.role}`;
        d.textContent = m.text;
        aiLogEl.appendChild(d);
      }
      aiLogEl.scrollTop = aiLogEl.scrollHeight;
    }

    bubble && bubble.addEventListener("click", () => {
      container.setAttribute("data-open", "true");
      renderWidget(container);
      recordUsage({ type: 'widget_open', path: pathKey, sub: getSubdomainFromHost(location.host) });
    });

    closeBtn && closeBtn.addEventListener("click", () => {
      container.setAttribute("data-open", "false");
      renderWidget(container);
    });

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.getAttribute("data-tab") || "help";
        container.setAttribute("data-tab", t);
        renderWidget(container);
      });
    });

    // load settings (admin only UI)
    if (settings) {
      chrome.storage.sync.get([
        STORE.provider, STORE.geminiKey, STORE.geminiModel, STORE.deepseekKey, STORE.deepseekModel
      ], (cfg) => {
        const provider = cfg[STORE.provider] || 'proxy';
        providerSel && (providerSel.value = provider);
        gemKey && (gemKey.value = cfg[STORE.geminiKey] || '');
        gemModel && (gemModel.value = cfg[STORE.geminiModel] || 'gemini-1.5-flash');
        dsKey && (dsKey.value = cfg[STORE.deepseekKey] || '');
        dsModel && (dsModel.value = cfg[STORE.deepseekModel] || 'deepseek-chat');
        applyProviderVisibility(provider);
      });

      providerSel && providerSel.addEventListener('change', () => {
        applyProviderVisibility(providerSel.value);
      });

      saveBtn && saveBtn.addEventListener('click', () => {
        const payload = {};
        payload[STORE.provider] = providerSel ? providerSel.value : 'proxy';
        payload[STORE.geminiKey] = gemKey ? gemKey.value.trim() : '';
        payload[STORE.geminiModel] = gemModel ? gemModel.value.trim() : '';
        payload[STORE.deepseekKey] = dsKey ? dsKey.value.trim() : '';
        payload[STORE.deepseekModel] = dsModel ? dsModel.value.trim() : '';
        chrome.storage.sync.set(payload, () => {
          appendAiLog(shadowRoot.querySelector('[data-ai-log]'), 'system', 'Settings saved.');
        });
      });

      // enforce lock: if school is locked, disable inputs
      (async ()=>{
        const sub = getSubdomainFromHost(location.host);
        const cfg = await loadSchoolConfig(sub);
        if (cfg && cfg.locked){
          [providerSel, gemKey, gemModel, dsKey, dsModel, saveBtn].forEach(el=>{ if (el) { el.disabled = true; el.title = 'Locked by Admin'; } });
          const log = shadowRoot.querySelector('[data-ai-log]');
          appendAiLog(log, 'system', 'Provider settings are locked by Admin for this school.');
        }
      })();
    }

    // training list for current path
    (async ()=>{
      if (trainList){
        const sub = getSubdomainFromHost(location.host);
        const all = await loadTraining(sub);
        const items = all[pathKey] || [];
        trainList.innerHTML = items.length ? items.map((t,i)=>
          `<div class=\"sdsl-p\">
            ${i+1}. ${escapeHtml(t.title||'Untitled')} (${(t.actions?.length||t.steps||0)} steps)
            <button class=\"sdsl-link\" data-train-rename=\"${t.id!=null?('id:'+t.id):('idx:'+i)}\">Rename</button>
            <button class=\"sdsl-link danger\" data-train-delete=\"${t.id!=null?('id:'+t.id):('idx:'+i)}\">Delete</button>
          </div>`
        ).join('') : '<div class="sdsl-p">No training yet for this page.</div>';
        // attach rename/delete handlers
        trainList.querySelectorAll('[data-train-rename]').forEach(btn=>{
          btn.addEventListener('click', async ()=>{
            const ref = String(btn.getAttribute('data-train-rename'));
            const sub2 = getSubdomainFromHost(location.host);
            const nt = prompt('Rename training snippet'); if (nt==null) return;
            if (ref.startsWith('id:')){
              const id = ref.slice(3);
              await cloudRenameSnippet(sub2, id, nt.trim());
            } else {
              const idx = Number(ref.slice(4));
              const all2 = await loadTrainingLocal(sub2);
              const list2 = all2[pathKey] || [];
              const cur = list2[idx]; if (!cur) return;
              cur.title = nt.trim(); all2[pathKey]=list2; await saveTrainingLocal(sub2, all2);
            }
            renderWidget(container);
          });
        });
        trainList.querySelectorAll('[data-train-delete]').forEach(btn=>{
          btn.addEventListener('click', async ()=>{
            const ref = String(btn.getAttribute('data-train-delete'));
            const sub2 = getSubdomainFromHost(location.host);
            if (!confirm('Delete this training snippet?')) return;
            if (ref.startsWith('id:')){
              const id = ref.slice(3);
              await cloudDeleteSnippet(sub2, id);
            } else {
              const idx = Number(ref.slice(4));
              const all2 = await loadTrainingLocal(sub2);
              const list2 = all2[pathKey] || [];
              if (!list2[idx]) return; list2.splice(idx,1); all2[pathKey]=list2; await saveTrainingLocal(sub2, all2);
            }
            renderWidget(container);
          });
        });
      }
    })();

    // recorder controls
    if (trainBtn){
      attachRecorder();
      trainBtn.addEventListener('click', ()=>{
        isRecording = !isRecording;
        if (!isRecording) {
          appendAiLog(shadowRoot.querySelector('[data-ai-log]'), 'system', `Recording stopped. ${recordedSteps.length} steps captured.`);
        } else {
          recordedSteps = [];
          appendAiLog(shadowRoot.querySelector('[data-ai-log]'), 'system', 'Recording started. Perform the workflow now.');
        }
        renderWidget(container);
      });
    }
    if (trainSave){
      trainSave.addEventListener('click', async ()=>{
        const title = prompt('Name this training snippet');
        const sub = getSubdomainFromHost(location.host);
        const nm = title||`Training ${new Date().toLocaleString()}`;
        // Try cloud first
        const cloud = await cloudSaveSnippet(sub, pathKey, nm, recordedSteps.slice(0));
        if (!cloud || cloud.ok!==true){
          // fallback to local
          const all = await loadTrainingLocal(sub);
          const list = all[pathKey] || [];
          list.push({ title: nm, actions: recordedSteps.slice(0) });
          all[pathKey] = list; await saveTrainingLocal(sub, all);
        }
        // capture screenshot (best-effort)
        captureAndUploadScreenshot(nm).catch(()=>{});
        recordUsage({ type: 'training_saved', path: pathKey, sub: getSubdomainFromHost(location.host) });
        isRecording = false; recordedSteps = [];
        trainingMode = false;
        renderWidget(container);
      });
    }

    if (aiForm) {
      aiForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = aiInput;
        const log = shadowRoot.querySelector("[data-ai-log]");
        const prompt = (input && input.value || "").trim();
        if (!prompt) return;
        input.value = "";
        appendAiLog(log, "user", prompt);
        recordUsage({ type: 'ai_prompt', path: pathKey, sub: getSubdomainFromHost(location.host) });

        aiBusy = true;
        renderWidget(container);
        try {
          const sub = getSubdomainFromHost(location.host);
          const schoolCfg = await loadSchoolConfig(sub) || {};
          const globalKeys = await loadGlobalAiKeys();

          // UI-level overrides (from quick settings in the panel) fall back to school config
          const quick = await storageGet([STORE.provider, STORE.geminiKey, STORE.geminiModel, STORE.deepseekKey, STORE.deepseekModel]);
          const locked = !!schoolCfg.locked;
          const allowOverride = (!locked && detectRoleFromPath(pathKey) === 'admin');
          const provider = (allowOverride ? (quick[STORE.provider] || schoolCfg.provider || globalKeys.provider) : (schoolCfg.provider || globalKeys.provider)) || 'proxy';
          const role = detectRoleFromPath(pathKey);
          let data = null;
          if (provider === 'gemini') {
            const key = allowOverride ? (quick[STORE.geminiKey] || schoolCfg.geminiKey || globalKeys.geminiKey) : (schoolCfg.geminiKey || globalKeys.geminiKey);
            const model = allowOverride ? (quick[STORE.geminiModel] || schoolCfg.geminiModel || globalKeys.geminiModel || 'gemini-1.5-flash') : (schoolCfg.geminiModel || globalKeys.geminiModel || 'gemini-1.5-flash');
            const base = await loadTraining('gov'); const train = await loadTraining(sub); const pageTrain = [ ...(base[pathKey]||[]), ...(train[pathKey]||[]) ];
            data = await callGemini({ prompt: withTraining(prompt, pageTrain), path: pathKey, url: location.href, key, model, sub, role });
          } else if (provider === 'deepseek') {
            const key = allowOverride ? (quick[STORE.deepseekKey] || schoolCfg.deepseekKey || globalKeys.deepseekKey) : (schoolCfg.deepseekKey || globalKeys.deepseekKey);
            const model = allowOverride ? (quick[STORE.deepseekModel] || schoolCfg.deepseekModel || globalKeys.deepseekModel || 'deepseek-chat') : (schoolCfg.deepseekModel || globalKeys.deepseekModel || 'deepseek-chat');
            const base = await loadTraining('gov'); const train = await loadTraining(sub); const pageTrain = [ ...(base[pathKey]||[]), ...(train[pathKey]||[]) ];
            data = await callDeepseek({ prompt: withTraining(prompt, pageTrain), path: pathKey, url: location.href, key, model, sub, role });
          } else {
            const payload = { prompt, url: location.href, path: pathKey };
            const res = await fetch(AI_ENDPOINT, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
              credentials: "omit"
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
          }
          const text = data.text || "(No response)";
          appendAiLog(log, "assistant", text);
          if (Array.isArray(data.actions) && canExecute) {
            for (const action of data.actions) {
              try { await executeAction(action); recordUsage({ type: 'ai_action', path: pathKey, sub: getSubdomainFromHost(location.host) }); }
               catch (err) { appendAiLog(log, "system", `Action error: ${err.message || err}`); }
            }
          }
          if (Array.isArray(data.actions) && !canExecute) {
            appendAiLog(log, 'system', 'Note: Actions were returned but not executed due to your role or page.');
          }
        } catch (err) {
          appendAiLog(log, "system", `Request failed: ${err.message || err}`);
        } finally {
          aiBusy = false;
          renderWidget(container);
        }
      });
    }
  }

  function embedYouTube(url) {
    // Accept full URLs or IDs
    try {
      const u = new URL(url, location.origin);
      const v = u.searchParams.get("v") || url;
      const id = v.includes("http") ? extractYouTubeId(v) : v;
      return `https://www.youtube.com/embed/${id}`;
    } catch {
      return `https://www.youtube.com/embed/${extractYouTubeId(url)}`;
    }
  }

  function extractYouTubeId(urlOrId) {
    // simple patterns
    const m = String(urlOrId).match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
    return m ? m[1] : String(urlOrId).slice(0, 11);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
  function escapeAttr(s) {
    return escapeHtml(s).replace(/`/g, "&#096;");
  }

  function appendAiLog(el, role, text) {
    aiLogBuffer.push({ role, text: String(text) });
    if (!el) return;
    const item = document.createElement("div");
    item.className = `sdsl-ai-msg sdsl-ai-${role}`;
    item.textContent = text;
    el.appendChild(item);
    el.scrollTop = el.scrollHeight;
  }

  async function executeAction(action) {
    // Extended, safe actions. Navigation limited to same-origin admin routes.
    if (!action || typeof action !== 'object') return;
    const { type } = action;

    const qs = (sel)=>{
      if (!sel || typeof sel !== 'string') throw new Error('Missing selector');
      const node = document.querySelector(sel);
      if (!node) throw new Error(`Selector not found: ${sel}`);
      return node;
    };

    switch (type) {
      case 'fill': {
        const el = qs(action.selector);
        if ('value' in el) {
          el.focus();
          el.value = action.value ?? '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          el.textContent = action.value ?? '';
        }
        break;
      }
      case 'click': {
        const el = qs(action.selector);
        el.click();
        break;
      }
      case 'select': {
        const el = qs(action.selector);
        if (el instanceof HTMLSelectElement) {
          const val = String(action.value ?? '');
          let matched = false;
          for (const opt of el.options) {
            if (opt.value === val || opt.text.trim() === val) { el.value = opt.value; matched = true; break; }
          }
          if (!matched && el.options.length) el.value = el.options[0].value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          throw new Error('select: element is not <select>');
        }
        break;
      }
      case 'waitFor': {
        if (action.selector) {
          await waitForSelector(action.selector, action.ms || 8000);
        } else if (action.ms) {
          await delay(action.ms);
        }
        break;
      }
      case 'scrollTo': {
        const el = qs(action.selector);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        break;
      }
      case 'extract': {
        const el = qs(action.selector);
        const attr = (action.attr || 'text');
        let val = '';
        if (attr === 'text') val = el.textContent || '';
        else if (attr === 'value' && 'value' in el) val = el.value || '';
        else if (attr === 'href' && el instanceof HTMLAnchorElement) val = el.href;
        else if (attr === 'src' && 'src' in el) val = el.src;
        appendAiLog(getChatLogEl(), 'assistant', `Extracted: ${val}`);
        break;
      }
      case 'announce': {
        showToast(String(action.value || ''));
        break;
      }
      case 'goto': {
        const url = String(action.url || '').trim();
        if (!url) throw new Error('goto: missing url');
        const u = new URL(url, location.href);
        if (u.origin !== location.origin) throw new Error('goto: blocked cross-origin');
        if (!/-dashboard(\b|\/)/.test(getPathKey(u.pathname))) throw new Error('goto: only admin dashboard routes allowed');
        location.assign(u.toString());
        break;
      }
      case 'openWizard': {
        // Placeholder: will render full overlay in Phase 2
        appendAiLog(getChatLogEl(), 'system', `Wizard requested: ${action.flowId || '(no id)'} – not yet implemented.`);
        break;
      }
      default:
        throw new Error(`Unsupported action type: ${type}`);
    }
  }

  function getChatLogEl(){
    try{ return shadowRoot && shadowRoot.querySelector('.sdsl-ai-log'); }catch{ return null; }
  }

  const delay = (ms)=> new Promise(r=> setTimeout(r, ms|0));
  async function waitForSelector(selector, timeoutMs){
    const start = Date.now();
    while (Date.now() - start < timeoutMs){
      const el = document.querySelector(selector);
      if (el) return el;
      await delay(120);
    }
    throw new Error(`waitFor: timeout for ${selector}`);
  }

  function showToast(text){
    try{
      const host = document.createElement('div');
      host.style.position='fixed'; host.style.bottom='16px'; host.style.right='16px'; host.style.zIndex='2147483646';
      host.style.background='rgba(15,23,42,.9)'; host.style.color='#e2e8f0'; host.style.padding='10px 12px'; host.style.borderRadius='10px'; host.style.border='1px solid #334155';
      host.textContent = text;
      document.body.appendChild(host);
      setTimeout(()=>{ host.style.opacity='0'; host.style.transition='opacity .3s'; setTimeout(()=> host.remove(), 350); }, 1500);
    }catch{}
  }

  // Preview overlay for actions
  let previewEl = null;
  function ensurePreview(){
    if (previewEl) return previewEl;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <style>
        .ap-backdrop{ position:fixed; inset:0; background:rgba(2,6,23,.35); z-index:2147483645; }
        .ap-card{ position:fixed; right:20px; bottom:20px; width:360px; max-height:70vh; overflow:auto; z-index:2147483646; background:#0b1220; color:#e5e7eb; border:1px solid #334155; border-radius:12px; box-shadow:0 12px 60px rgba(0,0,0,.45); }
        .ap-h{ font-weight:700; padding:12px 14px; border-bottom:1px solid #1f2937; }
        .ap-list{ padding:10px 14px; font-size:13px; }
        .ap-item{ padding:6px 0; border-bottom:1px dashed #1f293740; }
        .ap-btns{ display:flex; gap:8px; justify-content:flex-end; padding:10px 14px; border-top:1px solid #1f2937; }
        .ap-btn{ background:#2563eb; color:white; border:none; border-radius:8px; padding:8px 10px; cursor:pointer; }
        .ap-btn.alt{ background:#374151; }
        .ap-muted{ color:#94a3b8; font-size:12px; padding:0 14px 10px; }
      </style>
      <div class="ap-backdrop" data-ap-backdrop></div>
      <div class="ap-card" role="dialog" aria-label="Action Preview">
        <div class="ap-h">Review actions</div>
        <div class="ap-list" data-ap-list></div>
        <div class="ap-muted">Actions are limited to same-origin admin pages.</div>
        <div class="ap-btns">
          <button class="ap-btn alt" data-ap-cancel>Cancel</button>
          <button class="ap-btn" data-ap-step>Step</button>
          <button class="ap-btn" data-ap-run>Run All</button>
        </div>
      </div>`;
    document.documentElement.appendChild(wrap);
    previewEl = wrap;
    wrap.querySelector('[data-ap-backdrop]').addEventListener('click', closePreview);
    wrap.querySelector('[data-ap-cancel]').addEventListener('click', closePreview);
    return wrap;
  }

  function closePreview(){ if (previewEl){ previewEl.remove(); previewEl=null; } }

  async function openActionPreview(actions){
    const el = ensurePreview();
    const list = el.querySelector('[data-ap-list]');
    list.innerHTML = '';
    actions.forEach((a,i)=>{
      const div = document.createElement('div');
      div.className='ap-item';
      div.textContent = `${i+1}. ${a.type}` + (a.selector?` ${a.selector}`:'') + (a.value?` → ${a.value}`:'') + (a.url?` → ${a.url}`:'');
      list.appendChild(div);
    });

    let idx = 0;
    const btnStep = el.querySelector('[data-ap-step]');
    const btnRun = el.querySelector('[data-ap-run]');
    const doStep = async ()=>{
      if (idx >= actions.length) return;
      const a = actions[idx++];
      try{ await executeAction(a); recordUsage({ type:'ai_action', path: getPathKey(location.pathname), sub: getSubdomainFromHost(location.host) }); }
      catch(e){ appendAiLog(getChatLogEl(), 'system', `Action error: ${e.message||e}`); }
    };
    btnStep.onclick = async ()=>{
      await doStep();
      if (idx >= actions.length) closePreview();
    };
    btnRun.onclick = async ()=>{
      for (; idx<actions.length; idx++){
        await doStep();
      }
      closePreview();
    };
  }

  async function onRouteChange() {
    const path = getPathKey(location.pathname);
    if (path === currentPath) return;
    currentPath = path;

    const sub = getSubdomainFromHost(location.host);
    if (incog || await isPausedForSub(sub)){
      removeUI();
      return;
    }
    if (!shadowRoot) ensureUI();

    const container = shadowRoot && shadowRoot.querySelector('[data-sdsl-container]');
    if (container) {
      renderWidget(container);
      // Load route config and re-render to apply per-route flags
      (async ()=>{
        try{
          const sub = getSubdomainFromHost(location.host);
          const rmap = await loadRouteCfg(sub);
          const rc = rmap[path] || {};
          container.setAttribute('data-route-role', rc.role || '');
          container.setAttribute('data-route-showchat', (rc.showChat === false) ? 'no' : 'yes');
          renderWidget(container);
        }catch{}
      })();
      // support block async fill
      (async ()=>{
        const sub = getSubdomainFromHost(location.host);
        cachedSchool = await loadSchoolConfig(sub);
        const block = shadowRoot.querySelector('[data-support-block]');
        if (block && cachedSchool){
          const name = cachedSchool.name || (sub.toUpperCase());
          const email = cachedSchool.supportEmail || '';
          const phone = cachedSchool.supportPhone || '';
          const docs = cachedSchool.docs || '';
          const news = cachedSchool.news || '';
          block.innerHTML = `
            <div class="sdsl-p"><b>${escapeHtml(name)}</b></div>
            ${email?`<div class=\"sdsl-p\">Email: <a class=\"sdsl-link\" href=\"mailto:${escapeAttr(email)}\">${escapeHtml(email)}</a></div>`:''}
            ${phone?`<div class=\"sdsl-p\">Phone/WhatsApp: <a class=\"sdsl-link\" href=\"tel:${escapeAttr(phone)}\">${escapeHtml(phone)}</a></div>`:''}
            ${docs?`<div class=\"sdsl-p\"><a class=\"sdsl-link\" href=\"${escapeAttr(docs)}\" target=\"_blank\">Documentation</a></div>`:''}
            ${news?`<div class=\"sdsl-p\"><a class=\"sdsl-link\" href=\"${escapeAttr(news)}\" target=\"_blank\">Announcements</a></div>`:''}
          `;
        }
      })();
      // show onboarding if first run for this subdomain
      (async ()=>{
        const sub = getSubdomainFromHost(location.host);
        const done = await isOnboarded(sub);
        const ob = shadowRoot.querySelector('[data-onboard]');
        if (ob && !done){
          ob.style.display = '';
          const btnA = ob.querySelector('[data-onboard-admin]');
          const btnU = ob.querySelector('[data-onboard-user]');
          btnA && btnA.addEventListener('click', async ()=>{
            await setOnboarded(sub, { done:true, role:'admin' });
            ob.style.display='none';
            if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
          });
          btnU && btnU.addEventListener('click', async ()=>{
            await setOnboarded(sub, { done:true, role:'user' });
            ob.style.display='none';
          });
        }
      })();
    }
  }

  // Observe SPA changes via History API + popstate
  function installRouteListeners() {
    const origPush = history.pushState;
    const origReplace = history.replaceState;

    history.pushState = function () {
      const ret = origPush.apply(this, arguments);
      setTimeout(onRouteChange, 0);
      return ret;
    };
    history.replaceState = function () {
      const ret = origReplace.apply(this, arguments);
      setTimeout(onRouteChange, 0);
      return ret;
    };
    window.addEventListener("popstate", onRouteChange);

    // MutationObserver fallback for apps that don't use History API
    const mo = new MutationObserver(() => {
      const path = getPathKey(location.pathname);
      if (path !== currentPath) onRouteChange();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });

    // Double-space shortcut to open AI with voice
    let lastSpace = 0;
    window.addEventListener('keydown', (e)=>{
      if (e.code !== 'Space') return;
      // ignore when typing in inputs/textareas/contenteditable
      const t = e.target;
      if (t && ((t.tagName==='INPUT') || (t.tagName==='TEXTAREA') || (t.isContentEditable))) return;
      const now = Date.now();
      if (now - lastSpace < 350) {
        e.preventDefault();
        openAssistant(true);
        lastSpace = 0;
      } else {
        lastSpace = now;
      }
    }, true);
  }

  async function init() {
    // Detect incognito: disable entirely
    try{ incog = !!(chrome.extension && chrome.extension.inIncognitoContext); }catch{ incog = false; }
    if (incog) return; // do not run in incognito at all
    await loadHelpData();
    const sub = getSubdomainFromHost(location.host);
    if (!(await isPausedForSub(sub))) ensureUI();
    installRouteListeners();
    onRouteChange();
    // Listen for Superadmin scan requests
    try{
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse)=>{
        if (!msg || msg.type!=='sdsl_scan_routes') return;
        try{
          const origin = location.origin;
          const seen = new Set();
          const paths = [];
          document.querySelectorAll('a[href]')?.forEach(a=>{
            try{
              const href = a.getAttribute('href');
              if (!href) return;
              const u = new URL(href, location.href);
              if (u.origin !== origin) return; // same-origin only
              const p = getPathKey(u.pathname);
              if (!p) return;
              if (!seen.has(p)) { seen.add(p); paths.push(p); }
            }catch{}
          });
          sendResponse({ ok:true, paths });
        }catch(e){ sendResponse({ ok:false, error: String(e) }); }
        return true; // async response
      });
    }catch{}
  }

  // Only run on top window, not in iframes
  if (window.top === window.self) {
    init();
  }
})();
