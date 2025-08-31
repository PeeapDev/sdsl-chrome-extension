(function(){
  const IDS = {
    sub: 'sd-subdomain', provider: 'sd-provider',
    gemKey: 'gem-key', gemModel: 'gem-model',
    dsKey: 'ds-key', dsModel: 'ds-model',
    oaKey: 'oa-key', oaModel: 'oa-model',
    clKey: 'cl-key', clModel: 'cl-model',
    // school metadata
    name: 'sd-name', locked: 'sd-locked',
    supportEmail: 'sd-support-email', supportPhone: 'sd-support-phone',
    docs: 'sd-docs', news: 'sd-news',
    gasUrl: 'sd-gas-url',
    btnSave: 'btn-save', btnLoad: 'btn-load', msg: 'msg'
  };

  const STORE_MAP = 'sdsl_schools';
  const GAS_GLOBAL_KEY = 'sdsl_gas_global';

  function $(id){ return document.getElementById(id); }

  function getValues(){
    return {
      sub: $(IDS.sub).value.trim().toLowerCase(),
      provider: $(IDS.provider).value,
      geminiKey: $(IDS.gemKey).value.trim(),
      geminiModel: $(IDS.gemModel).value.trim() || 'gemini-1.5-flash',
      deepseekKey: $(IDS.dsKey).value.trim(),
      deepseekModel: $(IDS.dsModel).value.trim() || 'deepseek-chat',
      openaiKey: $(IDS.oaKey).value.trim(),
      openaiModel: $(IDS.oaModel).value.trim() || 'gpt-4o-mini',
      claudeKey: $(IDS.clKey).value.trim(),
      claudeModel: $(IDS.clModel).value.trim() || 'claude-3-5-sonnet',
      // extras
      name: $(IDS.name)?.value.trim() || '',
      locked: ($(IDS.locked)?.value === 'true'),
      supportEmail: $(IDS.supportEmail)?.value.trim() || '',
      supportPhone: $(IDS.supportPhone)?.value.trim() || '',
      docs: $(IDS.docs)?.value.trim() || '',
      news: $(IDS.news)?.value.trim() || ''
      , gasUrl: $(IDS.gasUrl)?.value.trim() || ''
    };
  }

  function loadGlobalGas(cb){
    chrome.storage.sync.get([GAS_GLOBAL_KEY], (obj)=> cb(obj[GAS_GLOBAL_KEY] || ''));
  }
  function saveGlobalGas(url, cb){
    const v = (url||'').trim();
    chrome.storage.sync.set({ [GAS_GLOBAL_KEY]: v }, cb);
  }

  function setValues(cfg){
    if (!cfg) return;
    $(IDS.provider).value = cfg.provider || 'proxy';
    $(IDS.gemKey).value = cfg.geminiKey || '';
    $(IDS.gemModel).value = cfg.geminiModel || 'gemini-1.5-flash';
    $(IDS.dsKey).value = cfg.deepseekKey || '';
    $(IDS.dsModel).value = cfg.deepseekModel || 'deepseek-chat';
    $(IDS.oaKey).value = cfg.openaiKey || '';
    $(IDS.oaModel).value = cfg.openaiModel || 'gpt-4o-mini';
    $(IDS.clKey).value = cfg.claudeKey || '';
    $(IDS.clModel).value = cfg.claudeModel || 'claude-3-5-sonnet';
    if ($(IDS.name)) $(IDS.name).value = cfg.name || '';
    if ($(IDS.locked)) $(IDS.locked).value = String(!!cfg.locked);
    if ($(IDS.supportEmail)) $(IDS.supportEmail).value = cfg.supportEmail || '';
    if ($(IDS.supportPhone)) $(IDS.supportPhone).value = cfg.supportPhone || '';
    if ($(IDS.docs)) $(IDS.docs).value = cfg.docs || '';
    if ($(IDS.news)) $(IDS.news).value = cfg.news || '';
    if ($(IDS.gasUrl)) $(IDS.gasUrl).value = cfg.gasUrl || '';
  }

  function show(msg){ $(IDS.msg).textContent = msg; }

  function loadMap(cb){
    chrome.storage.sync.get([STORE_MAP], (obj)=> cb(obj[STORE_MAP] || {}));
  }
  function saveMap(map, cb){
    chrome.storage.sync.set({ [STORE_MAP]: map }, cb);
  }

  function inferSubdomainFromLocation(){
    try{
      const url = new URL(location.href);
      const qs = new URLSearchParams(url.search);
      const sub = qs.get('sdsub');
      if (sub) return sub.toLowerCase();
    }catch{}
    return '';
  }

  document.addEventListener('DOMContentLoaded', ()=>{
    const inferred = inferSubdomainFromLocation();
    if (inferred) $(IDS.sub).value = inferred;

    // load global GAS into input
    const gasGlobalInput = $('sd-gas-global');
    if (gasGlobalInput){
      loadGlobalGas((u)=>{ gasGlobalInput.value = u || ''; });
    }

    // Test Connection handler
    const btnTest = document.getElementById('btn-test-gas');
    const msgGas = document.getElementById('msg-gas');
    if (btnTest){
      btnTest.addEventListener('click', ()=>{
        const sub = $(IDS.sub).value.trim().toLowerCase();
        if (!sub){ msgGas.textContent = 'Enter a subdomain first'; return; }
        const gasInput = $(IDS.gasUrl)?.value.trim();
        const globalInput = gasGlobalInput ? gasGlobalInput.value.trim() : '';
        loadMap(async (map)=>{
          const cfg = map[sub] || {};
          const gas = gasInput || cfg.gasUrl || globalInput;
          if (!gas){ msgGas.textContent = 'No Apps Script URL configured'; return; }
          msgGas.textContent = 'Pinging…';
          try{
            const res = await fetch(gas, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ op:'ping', sub }) });
            if (!res.ok){ msgGas.textContent = `HTTP ${res.status}`; return; }
            const j = await res.json().catch(()=>({}));
            msgGas.textContent = (j && (j.ok || j.status==='ok')) ? 'OK' : 'Connected';
          }catch(e){ msgGas.textContent = String(e); }
        });
      });
    }

    $(IDS.btnSave).addEventListener('click', ()=>{
      const v = getValues();
      if (!v.sub){ show('Enter a subdomain'); return; }
      loadMap((map)=>{
        map[v.sub] = {
          provider: v.provider,
          geminiKey: v.geminiKey, geminiModel: v.geminiModel,
          deepseekKey: v.deepseekKey, deepseekModel: v.deepseekModel,
          openaiKey: v.openaiKey, openaiModel: v.openaiModel,
          claudeKey: v.claudeKey, claudeModel: v.claudeModel,
          name: v.name, locked: !!v.locked,
          supportEmail: v.supportEmail, supportPhone: v.supportPhone,
          docs: v.docs, news: v.news,
          gasUrl: v.gasUrl,
          updatedAt: Date.now()
        };
        // also save global GAS if present
        const gasGlobalInput = $('sd-gas-global');
        const g = gasGlobalInput ? gasGlobalInput.value.trim() : '';
        const after = ()=> show('Saved settings for ' + v.sub);
        saveMap(map, ()=>{
          if (g) saveGlobalGas(g, after); else after();
        });
      });
    });

    $(IDS.btnLoad).addEventListener('click', ()=>{
      const sub = $(IDS.sub).value.trim().toLowerCase();
      if (!sub){ show('Enter school subdomain to load.'); return; }
      loadMap((map)=>{
        setValues(map[sub]);
        show(map[sub] ? ('Loaded settings for ' + sub) : ('No saved settings for ' + sub));
      });
    });
  });
})();
