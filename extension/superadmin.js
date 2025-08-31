(function(){
  const USAGE_KEY = 'sdsl_usage';
  const AI_KEYS_KEY = 'sdsl_ai_keys';
  const ROUTE_CFG_PREFIX = 'sdsl_route_cfg_'; // per-subdomain { [path]: { role:'', showChat:boolean, allowShortcuts:boolean } }
  // Root grouping: treat root and any *.gov.school.edu.sl as 'gov'
  const ROOT_GROUP = 'gov';
  const ROOT_DOMAIN = 'gov.school.edu.sl';
  const WILDCARD_SUFFIX = '.gov.school.edu.sl';
  function $(id){ return document.getElementById(id); }
  function normalizeSub(s){
    if (!s) return '';
    // Collapse all subs of the SaaS to ROOT_GROUP
    return ROOT_GROUP;
  }

  // read global Apps Script URL from sync
  function getGlobalGas(){
    return new Promise(res=>{
      try{
        chrome.storage.sync.get(['sdsl_gas_global'], o=> res(o['sdsl_gas_global']||''));
      }catch{ res(''); }
    });
  }
  function loadRouteCfg(sub){
    return new Promise(res=>{
      if (!sub) return res({});
      try{ chrome.storage.sync.get([ROUTE_CFG_PREFIX+sub], o=> res(o[ROUTE_CFG_PREFIX+sub]||{})); }
      catch{ res({}); }
    });
  }
  function saveRouteCfg(sub, map){
    return new Promise(res=>{
      if (!sub) return res();
      try{ chrome.storage.sync.set({ [ROUTE_CFG_PREFIX+sub]: map||{} }, res); }
      catch{ res(); }
    });
  }

  async function fetchJSON(url, body){
    const res = await fetch(url, { method:'POST', headers:{ 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('HTTP '+res.status);
    return await res.json();
  }

  function loadUsage(cb){
    try{
      chrome.storage.local.get([USAGE_KEY], (obj)=> cb(obj[USAGE_KEY] || { createdAt: Date.now(), events: [] }));
    }catch{
      cb({ createdAt: Date.now(), events: [] });
    }
  }
  function saveUsage(data, cb){
    chrome.storage.local.set({ [USAGE_KEY]: data }, cb);
  }
  function exportJson(data){
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'sdsl-usage.json'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
  }
  function fmtTime(ts){ try { return new Date(ts).toLocaleString(); } catch { return String(ts); } }

  function unique(arr){ return [...new Set(arr)]; }

  // Fallback local top-schools computation when Cloud metrics not available
  function computeTopSchoolsLocal(events){
    const bySub = {};
    for (const e of (events||[])){
      const sub = e.sub || 'unknown';
      if (!bySub[sub]) bySub[sub] = { sub, total:0, prompts:0, actions:0, training:0 };
      bySub[sub].total++;
      if (e.type==='ai_prompt') bySub[sub].prompts++;
      else if (e.type==='ai_action') bySub[sub].actions++;
      else if (e.type==='training_saved') bySub[sub].training++;
    }
    return Object.values(bySub).sort((a,b)=> b.total - a.total).slice(0,20);
  }

  // Load metrics and training stats from GAS if configured; otherwise return Local marker
  async function loadCloud(rangeDays){
    try{
      const gas = await getGlobalGas();
      if (!gas) return { src:'Local' };
      const body = { op:'getMetrics', days: Number(rangeDays)||0 };
      const res = await fetch(gas, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) return { src:'Local' };
      const data = await res.json();
      return { src:'Cloud', metrics: data.metrics||{}, train: data.train||{} };
    }catch{
      return { src:'Local' };
    }
  }

  function applyFilters(data){
    const subSel = $('flt-sub');
    const rangeSel = $('flt-range');
    const sub = subSel.value || 'all';
    const subNorm = (sub==='all') ? 'all' : normalizeSub(sub);
    const range = rangeSel.value;

    const now = Date.now();
    let since = 0;
    if (range !== 'all') {
      const days = Number(range) || 7;
      since = now - days*24*60*60*1000;
    }

    const events = (data.events||[]).filter(e=>{
      if (since && e.t < since) return false;
      if (subNorm !== 'all' && normalizeSub(e.sub) !== subNorm) return false;
      return true;
    });

    return { events };
  }

  function computeMetrics(events){
    let opens=0, prompts=0, actions=0, training=0;
    for (const e of events){
      if (e.type==='widget_open') opens++;
      else if (e.type==='ai_prompt') prompts++;
      else if (e.type==='ai_action') actions++;
      else if (e.type==='training_saved') training++;
    }
    return { opens, prompts, actions, training };
  }

  let didAutoSelectSub = false; // avoid selection loops
  async function render(){
    const cloud = await loadCloud(getRangeDays());
    if (cloud.src==='Cloud') $('src-badge').textContent = 'Cloud'; else $('src-badge').textContent = 'Local';

    loadUsage((data)=>{
      // fill subdomain filter from usage + saved route configs in sync storage (normalized to ROOT_GROUP)
      const usageSubs = unique((data.events||[]).map(e=> normalizeSub(e.sub)).filter(Boolean));
      try{
        chrome.storage.sync.get(null, (all)=>{
          const savedSubsRaw = Object.keys(all||{}).filter(k=> k.startsWith(ROUTE_CFG_PREFIX)).map(k=> k.slice(ROUTE_CFG_PREFIX.length));
          const savedSubs = unique(savedSubsRaw.map(normalizeSub).filter(Boolean));
          const subs = unique([...(usageSubs||[]), ...(savedSubs||[])]).sort();
          const subSel = $('flt-sub');
          const prevVal = subSel.value || 'all';
          subSel.innerHTML = '<option value="all">All</option>' + subs.map(s=>`<option value="${s}">${s}</option>`).join('');
          // If user already selected a specific subdomain and it still exists, keep it
          if (prevVal && prevVal !== 'all' && subs.includes(prevVal)){
            subSel.value = prevVal;
          } else if (!didAutoSelectSub){
            if (subs.includes(ROOT_GROUP)) { subSel.value = ROOT_GROUP; }
            else if (subs.length === 1) { subSel.value = subs[0]; }
            else {
              try{
                chrome.tabs.query({active:true, currentWindow:true}, (tabs)=>{
                  const tab = tabs && tabs[0];
                  try{
                    const u = new URL(tab?.url||'');
                    const host = u.hostname;
                    let guess = '';
                    if (host === ROOT_DOMAIN) guess = ROOT_GROUP;
                    else if (host.endsWith(WILDCARD_SUFFIX)) guess = ROOT_GROUP;
                    if (guess && subs.includes(guess)) { subSel.value = guess; }
                  }catch{}
                });
              }catch{}
            }
            // Final fallback: if still 'all' but we have subs, pick gov or first
            if (subSel.value === 'all' && subs.length){
              subSel.value = subs.includes(ROOT_GROUP) ? ROOT_GROUP : subs[0];
            }
            didAutoSelectSub = true;
          }
        });
      }catch{
        const subs = usageSubs.sort();
        const subSel = $('flt-sub');
        const prevVal = subSel.value || 'all';
        subSel.innerHTML = '<option value="all">All</option>' + subs.map(s=>`<option value="${s}">${s}</option>`).join('');
        if (prevVal && prevVal !== 'all' && subs.includes(prevVal)){
          subSel.value = prevVal;
        } else if (!didAutoSelectSub){
          if (subs.includes(ROOT_GROUP)) { subSel.value = ROOT_GROUP; }
          else if (subs.length === 1) { subSel.value = subs[0]; }
          else {
            try{
              chrome.tabs.query({active:true, currentWindow:true}, (tabs)=>{
                const tab = tabs && tabs[0];
                try{
                  const u = new URL(tab?.url||'');
                  const host = u.hostname;
                  let guess = '';
                  if (host === ROOT_DOMAIN) guess = ROOT_GROUP;
                  else if (host.endsWith(WILDCARD_SUFFIX)) guess = ROOT_GROUP;
                  if (guess && subs.includes(guess)) { subSel.value = guess; }
                }catch{}
              });
            }catch{}
          }
          if (subSel.value === 'all' && subs.length){
            subSel.value = subs.includes(ROOT_GROUP) ? ROOT_GROUP : subs[0];
          }
          didAutoSelectSub = true;
        }
      }

      const { events } = applyFilters(data);
      const m = computeMetrics(events);
      $('m-opens').textContent = String(m.opens);
      $('m-prompts').textContent = String(m.prompts);
      $('m-actions').textContent = String(m.actions);
      $('m-train').textContent = String(m.training);

      const tbody = $('tbl');
      tbody.innerHTML = events.slice().reverse().map(e=>`<tr>
        <td>${fmtTime(e.t)}</td>
        <td>${e.sub||''}</td>
        <td>${e.type}</td>
        <td><code>${(e.path||'')}</code></td>
      </tr>`).join('');

      $('summary').textContent = `${events.length} events shown`;

      // Top schools and training totals
      const topBody = $('tbl-top');
      const trainBody = $('tbl-train');
      if (cloud.src==='Cloud' && cloud.metrics && Array.isArray(cloud.metrics.top)){
        topBody.innerHTML = cloud.metrics.top.map(r=>`<tr>
          <td>${r.sub}</td>
          <td>${r.total}</td>
          <td>${r.prompts||0}</td>
          <td>${r.actions||0}</td>
          <td>${r.training||0}</td>
        </tr>`).join('');
      }else{
        const top = computeTopSchoolsLocal(data.events||[]);
        topBody.innerHTML = top.map(r=>`<tr>
          <td>${r.sub}</td>
          <td>${r.total}</td>
          <td>${r.prompts}</td>
          <td>${r.actions}</td>
          <td>${r.training}</td>
        </tr>`).join('');
      }

      if (cloud.src==='Cloud' && cloud.train && Array.isArray(cloud.train.rows)){
        trainBody.innerHTML = cloud.train.rows.map(r=>`<tr>
          <td>${r.sub}</td>
          <td>${r.snippets}</td>
          <td>${r.steps}</td>
        </tr>`).join('');
      }else{
        trainBody.innerHTML = '<tr><td colspan="3" class="subtle">No cloud training stats; configure global GAS to enable.</td></tr>';
      }
    });
  }

  function getRangeDays(){
    const v = $('flt-range').value;
    if (v==='all') return 0;
    return Number(v)||7;
  }

  document.addEventListener('DOMContentLoaded', ()=>{
    // Auth guard for Superadmin
    try{ if (window.SDSLAuth && SDSLAuth.requireAuth) { SDSLAuth.requireAuth(); } }catch{}

    // initial render
    render();

    $('flt-range').addEventListener('change', render);
    $('flt-sub').addEventListener('change', render);

    $('btn-export').addEventListener('click', ()=>{
      loadUsage(exportJson);
    });
    $('btn-reset').addEventListener('click', ()=>{
      if (!confirm('Reset all usage data stored locally?')) return;
      saveUsage({ createdAt: Date.now(), events: [] }, render);
    });

    // Sign out
    const btnSignOut = $('btn-signout');
    if (btnSignOut){
      btnSignOut.addEventListener('click', ()=>{
        try{ if (window.SDSLAuth && SDSLAuth.signOut) SDSLAuth.signOut(); }catch{}
      });
    }

    // ===== Superadmin AI Keys =====
    const msg = $('ai-msg');
    const setMsg = (t, ok=true)=>{ if(msg){ msg.textContent=t; msg.style.color = ok ? '#9ca3af' : '#ef4444'; } };

    const btnSave = $('ai-save');
    const btnLoad = $('ai-load');
    const provider = $('ai-provider');
    const proxy = $('ai-proxy');
    const gemKey = $('ai-gem-key');
    const gemModel = $('ai-gem-model');
    const dsKey = $('ai-ds-key');
    const dsModel = $('ai-ds-model');
    const oaKey = $('ai-oa-key');
    const oaModel = $('ai-oa-model');
    const clKey = $('ai-cl-key');
    const clModel = $('ai-cl-model');

    function loadKeys(){
      try{
        chrome.storage.sync.get([AI_KEYS_KEY], (o)=>{
          const k = o[AI_KEYS_KEY] || {};
          if (provider) provider.value = k.provider || 'proxy';
          if (proxy) proxy.value = k.proxy || '';
          if (gemKey) gemKey.value = k.geminiKey || '';
          if (gemModel) gemModel.value = k.geminiModel || 'gemini-1.5-flash';
          if (dsKey) dsKey.value = k.deepseekKey || '';
          if (dsModel) dsModel.value = k.deepseekModel || 'deepseek-chat';
          if (oaKey) oaKey.value = k.openaiKey || '';
          if (oaModel) oaModel.value = k.openaiModel || 'gpt-4o-mini';
          if (clKey) clKey.value = k.claudeKey || '';
          if (clModel) clModel.value = k.claudeModel || 'claude-3-5-sonnet';
          setMsg('Loaded.');
        });
      }catch(e){ setMsg('Load failed: '+e, false); }
    }
    function saveKeys(){
      const k = {
        provider: provider?provider.value:'proxy', proxy: proxy?proxy.value.trim():'',
        geminiKey: gemKey?gemKey.value.trim():'', geminiModel: gemModel?gemModel.value.trim():'gemini-1.5-flash',
        deepseekKey: dsKey?dsKey.value.trim():'', deepseekModel: dsModel?dsModel.value.trim():'deepseek-chat',
        openaiKey: oaKey?oaKey.value.trim():'', openaiModel: oaModel?oaModel.value.trim():'gpt-4o-mini',
        claudeKey: clKey?clKey.value.trim():'', claudeModel: clModel?clModel.value.trim():'claude-3-5-sonnet',
      };
      try{
        chrome.storage.sync.set({ [AI_KEYS_KEY]: k }, ()=> setMsg('Saved.'));
      }catch(e){ setMsg('Save failed: '+e, false); }
    }

    if (btnLoad) btnLoad.addEventListener('click', loadKeys);
    if (btnSave) btnSave.addEventListener('click', saveKeys);
    // Auto-load once
    loadKeys();

    // ===== Agent Mode (beta) =====
    const goalEl = $('agent-goal');
    const startBtn = $('agent-start');
    const stopBtn = $('agent-stop');
    const logEl = $('agent-log');
    let agentAbort = null;
    const log = (msg)=>{ if (logEl) { const ts = new Date().toLocaleTimeString(); logEl.textContent += `[${ts}] ${msg}\n`; logEl.scrollTop = logEl.scrollHeight; } };
    const setRunning = (on)=>{
      if (startBtn) startBtn.disabled = !!on;
      if (stopBtn) stopBtn.disabled = !on;
    };
    async function agentRun(){
      const goal = (goalEl && goalEl.value.trim()) || '';
      if (!goal){ log('Please enter a goal/task.'); return; }
      setRunning(true);
      log('Starting agent...');
      try{
        const gas = await getGlobalGas();
        if (!gas){ log('No Global GAS URL configured in Options.'); setRunning(false); return; }
        agentAbort = new AbortController();
        const res = await fetch(gas, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ op:'agentRun', goal }), signal: agentAbort.signal });
        if (!res.ok){ log(`Agent HTTP ${res.status}`); setRunning(false); return; }
        const data = await res.json();
        if (data && Array.isArray(data.logs)){
          data.logs.forEach(l=> log(String(l)));
        } else {
          log('Agent finished (no logs returned).');
        }
      } catch(e){
        log('Agent error: '+ e);
      } finally {
        setRunning(false);
        agentAbort = null;
      }
    }
    function agentStop(){
      if (agentAbort){ try{ agentAbort.abort(); }catch{} }
      setRunning(false);
      log('Stop requested.');
    }
    if (startBtn) startBtn.addEventListener('click', agentRun);
    if (stopBtn) stopBtn.addEventListener('click', agentStop);

    // ===== Route Configuration =====
    const routesBody = $('tbl-routes');
    const routeMsg = $('route-msg');
    const btnRouteLoad = $('route-load');
    const btnRouteAdd = $('route-add');
    const btnRouteSave = $('route-save');
    const btnRouteScan = $('route-scan');
    const btnRouteDeep = $('route-deep');
    const btnRouteExport = $('route-export');
    const btnRouteImport = $('route-import');
    const inpRouteFile = $('route-file');

    const roleOptions = ['', 'admin', 'student', 'parent', 'staff', 'accountant', 'public', '__custom'];

    // Quick open hosted/local Superadmin
    const btnOpenHosted = $('btn-open-hosted');
    const btnOpenLocal  = $('btn-open-local');
    if (btnOpenHosted){
      btnOpenHosted.addEventListener('click', ()=>{
        try{ chrome.tabs.create({ url: 'https://gov.school.edu.sl/ai/superadmin' }); }
        catch{ window.open('https://gov.school.edu.sl/ai/superadmin', '_blank'); }
      });
    }
    if (btnOpenLocal){
      btnOpenLocal.addEventListener('click', ()=>{
        try{ chrome.tabs.create({ url: 'http://localhost:8080/superadmin.html' }); }
        catch{ window.open('http://localhost:8080/superadmin.html', '_blank'); }
      });
    }

    function deriveSubFromHost(host){
      try{
        if (!host) return '';
        if (host === ROOT_DOMAIN) return ROOT_GROUP;
        if (host.endsWith(WILDCARD_SUFFIX)) return ROOT_GROUP; // group all subdomains under 'gov'
        return '';
      }catch{ return ''; }
    }

    function currentSub(cb){
      const sel = $('flt-sub');
      const val = sel && sel.value;
      if (val && val !== 'all') return cb ? cb(val) : val;
      // fallback: try to derive from active tab
      try{
        chrome.tabs.query({active:true, currentWindow:true}, (tabs)=>{
          const tab = tabs && tabs[0];
          try{
            const u = new URL(tab?.url||'');
            const sub = deriveSubFromHost(u.hostname);
            if (cb) cb(sub||'');
          }catch{ if (cb) cb(''); }
        });
      }catch{ if (cb) cb(''); }
      return '';
    }

    const deletedPaths = new Set();

    function rowTpl(r){
      const roles = roleOptions.map(v=>{
        if (!v) return `<option value="">— Select —</option>`;
        if (v==='__custom') return `<option value="__custom">Custom…</option>`;
        return `<option value="${v}">${v}</option>`;
      }).join('');
      const showYes = (r.showChat !== false); // default Yes
      const shortYes = (r.allowShortcuts !== false); // default Yes
      return `<tr>
        <td><input type="text" class="rc-path" placeholder="/admin-dashboard/menu" style="width:100%;" value="${(r.path||'')}"></td>
        <td>
          <div class="row" style="gap:6px;">
            <select class="rc-role">${roles}</select>
            <input class="rc-role-custom" placeholder="Custom role" style="display:none; width:140px;" />
          </div>
        </td>
        <td>
          <label><input type="radio" name="rc-chat-${Math.random().toString(36).slice(2)}" class="rc-chat" value="yes" ${showYes?'checked':''}> Yes</label>
          <label style="margin-left:8px;"><input type="radio" class="rc-chat" value="no" ${showYes?'':'checked'}> No</label>
        </td>
        <td>
          <label><input type="radio" name="rc-short-${Math.random().toString(36).slice(2)}" class="rc-short" value="yes" ${shortYes?'checked':''}> Yes</label>
          <label style="margin-left:8px;"><input type="radio" class="rc-short" value="no" ${shortYes?'':'checked'}> No</label>
        </td>
        <td style="width:1%; white-space:nowrap;">
          <button type="button" class="rc-del" title="Delete this route" style="background:#1f2937; color:#e5e7eb; border:1px solid #374151; padding:4px 8px; border-radius:6px;">Delete</button>
        </td>
      </tr>`;
    }

    function applyRowValues(tr, cfg){
      const roleSel = tr.querySelector('.rc-role');
      const roleCustom = tr.querySelector('.rc-role-custom');
      if (roleSel){
        const roleVal = cfg.role || '';
        if (roleVal && !roleOptions.includes(roleVal)){
          roleSel.value = '__custom';
          if (roleCustom){ roleCustom.style.display=''; roleCustom.value = roleVal; }
        }else{
          roleSel.value = roleVal;
          if (roleCustom) { roleCustom.style.display = roleSel.value==='__custom' ? '' : 'none'; }
        }
        roleSel.addEventListener('change', ()=>{
          if (roleCustom) roleCustom.style.display = (roleSel.value==='__custom') ? '' : 'none';
        });
      }
      // radios default to Yes; if explicit values provided, set accordingly by toggling checked
      const chatYes = tr.querySelector('input.rc-chat[value="yes"]');
      const chatNo = tr.querySelector('input.rc-chat[value="no"]');
      const shortYes = tr.querySelector('input.rc-short[value="yes"]');
      const shortNo = tr.querySelector('input.rc-short[value="no"]');
      const chatOn = (cfg.showChat !== false);
      const shortOn = (cfg.allowShortcuts !== false);
      if (chatYes && chatNo){ chatYes.checked = chatOn; chatNo.checked = !chatOn; }
      if (shortYes && shortNo){ shortYes.checked = shortOn; shortNo.checked = !shortOn; }
      // wire delete
      const delBtn = tr.querySelector('.rc-del');
      if (delBtn){
        delBtn.addEventListener('click', ()=>{
          const path = tr.querySelector('.rc-path')?.value.trim();
          if (path) deletedPaths.add(path);
          tr.remove();
        });
      }
    }

    function readTable(){
      const out = {};
      if (!routesBody) return out;
      for (const tr of routesBody.querySelectorAll('tr')){
        const path = tr.querySelector('.rc-path')?.value.trim();
        if (!path) continue;
        let roleVal = tr.querySelector('.rc-role')?.value || '';
        if (roleVal==='__custom'){
          roleVal = tr.querySelector('.rc-role-custom')?.value.trim() || '';
        }
        const chatOn = tr.querySelector('input.rc-chat[value="yes"]')?.checked;
        const shortOn = tr.querySelector('input.rc-short[value="yes"]')?.checked;
        out[path] = {
          role: roleVal,
          showChat: chatOn !== false, // default Yes
          allowShortcuts: shortOn !== false, // default Yes
        };
      }
      return out;
    }

    async function loadRoutesIntoTable(){
      const doLoad = async (sub)=>{
        if (!sub){ routesBody.innerHTML = `<tr><td colspan="4" class="subtle">Choose a subdomain in the filter above or open a dashboard tab.</td></tr>`; return; }
        routeMsg.textContent = 'Loading…';
        // Start from saved config
        const saved = await loadRouteCfg(sub);
        // Merge with recently seen paths from usage
        loadUsage((data)=>{
          const paths = new Set(Object.keys(saved||{}));
          for (const e of (data.events||[])){
            if (e.sub===sub && e.path){ paths.add(e.path); }
          }
          const rows = [...paths].sort().map(p=>({ path:p }));
          if (!rows.length){
            routesBody.innerHTML = `<tr><td colspan="4" class="subtle">No routes found. Use Scan/Deep Crawl or Add Route.</td></tr>`;
            routeMsg.textContent = '';
            return;
          }
          routesBody.innerHTML = rows.map(r=>rowTpl(r)).join('');
          // apply saved values
          [...routesBody.querySelectorAll('tr')].forEach(tr=>{
            const path = tr.querySelector('.rc-path')?.value.trim();
            if (saved[path]) applyRowValues(tr, saved[path]); else applyRowValues(tr, {});
          });
          routeMsg.textContent = 'Loaded.';
        });
      };
      const immediate = currentSub();
      if (immediate) return doLoad(immediate);
      // async fallback via callback
      currentSub((sub)=> doLoad(sub));
    }

    function addEmptyRow(){
      if (!routesBody) return;
      const wrapper = document.createElement('tbody');
      wrapper.innerHTML = rowTpl({ path:'' });
      const tr = wrapper.firstElementChild;
      routesBody.appendChild(tr);
    }

    async function saveRoutes(){
      const sub = currentSub();
      if (!sub){ routeMsg.textContent = 'Select a subdomain first.'; return; }
      // Preserve existing unless explicitly deleted via Delete button
      const existing = await loadRouteCfg(sub);
      const current = readTable();
      const next = { ...(existing||{}) };
      // apply deletions
      deletedPaths.forEach(p=>{ try{ delete next[p]; }catch{} });
      // merge current edits/additions
      Object.keys(current).forEach(p=>{ next[p] = current[p]; });
      await saveRouteCfg(sub, next);
      deletedPaths.clear();
      routeMsg.textContent = 'Saved.';
      setTimeout(()=> routeMsg.textContent='', 1200);
    }

    // Export current subdomain's routes as JSON
    async function exportRoutes(){
      const sub = currentSub();
      if (!sub){ routeMsg.textContent = 'Select a subdomain first.'; return; }
      const cfg = await loadRouteCfg(sub) || {};
      const payload = { sub, routes: cfg };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const ts = new Date();
      const y = ts.getFullYear();
      const m = String(ts.getMonth()+1).padStart(2,'0');
      const d = String(ts.getDate()).padStart(2,'0');
      a.href = url;
      a.download = `sdsl-routes-${sub}-${y}${m}${d}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(()=>{ URL.revokeObjectURL(url); a.remove(); }, 0);
    }

    // Import and merge routes from JSON file
    function importRoutes(){
      const sub = currentSub();
      if (!sub){ routeMsg.textContent = 'Select a subdomain first.'; return; }
      if (!inpRouteFile) return;
      inpRouteFile.value = '';
      inpRouteFile.click();
    }

    if (inpRouteFile){
      inpRouteFile.addEventListener('change', async ()=>{
        try{
          const file = inpRouteFile.files && inpRouteFile.files[0];
          if (!file) return;
          const text = await file.text();
          const data = JSON.parse(text);
          const sub = currentSub();
          if (!sub){ routeMsg.textContent = 'Select a subdomain first.'; return; }
          const existing = await loadRouteCfg(sub) || {};
          const imported = (data && (data.routes || data)) || {};
          const next = { ...existing };
          Object.keys(imported).forEach(p=>{ next[p] = imported[p]; });
          await saveRouteCfg(sub, next);
          routeMsg.textContent = 'Imported and saved.';
          setTimeout(()=> routeMsg.textContent='', 1500);
          // refresh table
          await loadRoutesIntoTable();
        }catch(e){
          routeMsg.textContent = 'Import failed: ' + (e && e.message ? e.message : 'Invalid file');
          setTimeout(()=> routeMsg.textContent='', 3000);
        }
      });
    }

    // Wire buttons
    if (btnRouteLoad) btnRouteLoad.addEventListener('click', ()=>{
      const sel = $('flt-sub');
      const val = sel && sel.value;
      if (val && val !== 'all') { loadRoutesIntoTable(); return; }
      // Derive from active tab and set the dropdown before loading
      currentSub((sub)=>{
        if (sub && sel) sel.value = sub;
        loadRoutesIntoTable();
      });
    });
    if (btnRouteExport) btnRouteExport.addEventListener('click', exportRoutes);
    if (btnRouteImport) btnRouteImport.addEventListener('click', importRoutes);
    if (btnRouteAdd) btnRouteAdd.addEventListener('click', addEmptyRow);
    if (btnRouteSave) btnRouteSave.addEventListener('click', saveRoutes);
    if (btnRouteScan) btnRouteScan.addEventListener('click', ()=>{
      chrome.tabs.query({active:true, currentWindow:true}, (tabs)=>{
        const tab = tabs && tabs[0];
        if (!tab || !tab.id){ routeMsg.textContent = 'No active tab.'; return; }
        routeMsg.textContent = 'Scanning current page…';
        try{
          chrome.tabs.sendMessage(tab.id, { type:'sdsl_scan_routes' }, (resp)=>{
            const paths = (resp && resp.paths) || [];
            if (!paths.length){ routeMsg.textContent = 'No routes found on this page.'; return; }
            const existing = new Set();
            routesBody.querySelectorAll('.rc-path').forEach(inp=> existing.add(inp.value.trim()));
            const toAdd = paths.filter(p=> p && !existing.has(p)).sort();
            if (!toAdd.length){ routeMsg.textContent = 'No new routes to add.'; return; }
            const frag = document.createDocumentFragment();
            toAdd.forEach(p=>{
              const tbody = document.createElement('tbody');
              tbody.innerHTML = rowTpl({ path:p });
              const tr = tbody.firstElementChild;
              frag.appendChild(tr);
              applyRowValues(tr, {});
            });
            routesBody.appendChild(frag);
            routeMsg.textContent = `Added ${toAdd.length} routes.`;
            setTimeout(()=> routeMsg.textContent='', 1200);
          });
        }catch{ routeMsg.textContent = 'Scan failed.'; }
      });
    });
    if (btnRouteDeep) btnRouteDeep.addEventListener('click', ()=>{
      const sub = currentSub();
      if (!sub){ routeMsg.textContent = 'Select a subdomain first.'; return; }
      const basePath = ($('crawl-base')?.value || '/').trim();
      const maxPages = parseInt($('crawl-max')?.value || '100', 10) || 100;
      routeMsg.textContent = 'Deep crawling…';
      chrome.tabs.query({active:true, currentWindow:true}, (tabs)=>{
        const tab = tabs && tabs[0];
        if (!tab || !tab.url){ routeMsg.textContent = 'No active tab.'; return; }
        const url = new URL(tab.url);
        try{
          chrome.runtime.sendMessage({ type:'sdsl_deep_crawl', origin:url.origin, basePath, maxPages }, (resp)=>{
            const paths = (resp && resp.paths) || [];
            if (!paths.length){ routeMsg.textContent = 'No routes discovered.'; return; }
            const existing = new Set();
            routesBody.querySelectorAll('.rc-path').forEach(inp=> existing.add(inp.value.trim()));
            const toAdd = paths.filter(p=> p && !existing.has(p)).sort();
            if (!toAdd.length){ routeMsg.textContent = 'No new routes to add.'; return; }
            const frag = document.createDocumentFragment();
            toAdd.forEach(p=>{
              const tbody = document.createElement('tbody');
              tbody.innerHTML = rowTpl({ path:p });
              const tr = tbody.firstElementChild;
              frag.appendChild(tr);
              applyRowValues(tr, {});
            });
            routesBody.appendChild(frag);
            routeMsg.textContent = `Added ${toAdd.length} routes.`;
            setTimeout(()=> routeMsg.textContent='', 1200);
          });
        }catch{ routeMsg.textContent = 'Deep crawl failed.'; }
      });
    });

    // ===== Support Chat (mount shared widget) =====
    try{
      const btnOpen = $('sa-support-open');
      const panel = $('sa-support-panel');
      const emailInput = $('sa-support-email');
      let chatInstance = null;
      if (btnOpen && panel){
        btnOpen.addEventListener('click', async ()=>{
          const email = (emailInput && emailInput.value ? emailInput.value.trim() : '');
          if (!email){
            if (panel) panel.innerHTML = '<div class="subtle">Enter a user email to open the conversation.</div>';
            return;
          }
          if (panel) panel.innerHTML = '';
          try{
            if (chatInstance && chatInstance.stop) chatInstance.stop();
            if (window.SDSLSupport && SDSLSupport.start){
              chatInstance = await SDSLSupport.start(panel, { title: `Chat with ${email}`, email });
            } else {
              panel.innerHTML = '<div class="subtle">Support module not loaded.</div>';
            }
          }catch(e){
            panel.innerHTML = '<div class="subtle">Failed to open chat.</div>';
          }
        });
      }
    }catch{}

    // ===== School Registration (Check / Owner / Register / Generate Code) =====
    const regMsg = $('reg-msg');
    const setRegMsg = (t, ok=true)=>{ if (regMsg){ regMsg.textContent = t; regMsg.style.color = ok ? '#9ca3af' : '#ff647c'; } };
    const getSub = ()=>{ return ($('reg-sub')?.value || '').trim().toLowerCase().replace(/[^a-z0-9-]/g,''); };

    const btnCheck = $('reg-check');
    const btnReg   = $('reg-register');
    const btnCode  = $('reg-gen-code');

    async function checkAvailability(){
      const sub = getSub();
      if (!sub){ setRegMsg('Enter a subdomain (e.g., ses).', false); return; }
      setRegMsg('Checking availability…');
      try{
        // Check existence
        let exists=false, requiresCode=false;
        try{
          const res = await (window.SDSLAuth && SDSLAuth.apiFetch ? SDSLAuth.apiFetch(`?action=checkSchool&sub=${encodeURIComponent(sub)}`) : fetch('',{}));
          const data = await res.json();
          exists = !!(data && data.ok && data.exists);
          requiresCode = !!(data && data.requiresCode);
        }catch{}

        // Masked owner info
        let ownerMasked = '';
        try{
          const r2 = await (window.SDSLAuth && SDSLAuth.apiFetch ? SDSLAuth.apiFetch(`?action=schoolOwnership&sub=${encodeURIComponent(sub)}`) : fetch('',{}));
          const d2 = await r2.json();
          if (d2 && d2.ok && d2.owner){ ownerMasked = String(d2.owner); }
        }catch{}

        if (exists){
          const ownerText = ownerMasked ? ` Owner: ${ownerMasked}` : '';
          const codeText = requiresCode ? ' (access code required for users).' : '';
          setRegMsg(`Subdomain "${sub}" is registered.${ownerText}${codeText}`, true);
        } else {
          setRegMsg(`Subdomain "${sub}" is available.`, true);
        }
      }catch(e){
        setRegMsg('Check failed: ' + (e && e.message ? e.message : 'Network error'), false);
      }
    }

    async function registerSchool(){
      const sub = getSub();
      if (!sub){ setRegMsg('Enter a subdomain first.', false); return; }
      setRegMsg('Registering…');
      try{
        const res = await (window.SDSLAuth && SDSLAuth.apiFetch ? SDSLAuth.apiFetch('?action=seedSchool', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ sub }) }) : fetch('',{}));
        const data = await res.json();
        if (data && data.ok){ setRegMsg(`Registered "${sub}" successfully.`, true); }
        else { setRegMsg(`Register failed: ${data && data.error ? data.error : 'Unknown error'}`, false); }
      }catch(e){ setRegMsg('Register failed: ' + (e && e.message ? e.message : 'Network error'), false); }
    }

    async function generateCode(){
      const sub = getSub();
      if (!sub){ setRegMsg('Enter a subdomain first.', false); return; }
      setRegMsg('Generating access code…');
      try{
        const res = await (window.SDSLAuth && SDSLAuth.apiFetch ? SDSLAuth.apiFetch('?action=createLinkCode', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ sub }) }) : fetch('',{}));
        const data = await res.json();
        if (data && data.ok && data.code){ setRegMsg(`New access code for "${sub}": ${data.code}`, true); }
        else { setRegMsg(`Generate code failed: ${data && data.error ? data.error : 'Unknown error'}`, false); }
      }catch(e){ setRegMsg('Generate code failed: ' + (e && e.message ? e.message : 'Network error'), false); }
    }

    if (btnCheck) btnCheck.addEventListener('click', checkAvailability);
    if (btnReg)   btnReg.addEventListener('click', registerSchool);
    if (btnCode)  btnCode.addEventListener('click', generateCode);
  });
})();
