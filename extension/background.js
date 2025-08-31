// background.js - MV3 service worker for deep crawler
// Performs a throttled, same-origin BFS crawl starting from a base URL/prefix
// Message API: { type: 'sdsl_deep_crawl', origin: string, basePath: string, maxPages?: number }

function normalizePath(p){
  try{
    if (!p) return '/';
    if (!p.startsWith('/')) p = '/' + p;
    // remove trailing slashes except root
    return p.length>1 ? p.replace(/\/+$/, '') : p;
  }catch{ return '/'; }
}

async function crawl({ origin, basePath, maxPages }){
  const visited = new Set();
  const queued = [];
  const results = new Set();
  const start = new URL(normalizePath(basePath) || '/', origin);
  const basePrefix = normalizePath(basePath) || '/';

  const pushUrl = (u)=>{
    try{
      const url = new URL(u, origin);
      if (url.origin !== origin) return;
      const p = normalizePath(url.pathname);
      // Only include paths under basePrefix
      if (!p.startsWith(basePrefix)) return;
      if (visited.has(p)) return;
      visited.add(p);
      queued.push(url);
      results.add(p);
    }catch{}
  };

  pushUrl(start);

  const limit = Math.max(1, Math.min(500, maxPages || 50));
  const delay = (ms)=> new Promise(r=> setTimeout(r, ms));

  // simple href extractor: returns array of href strings
  const extractHrefs = (html)=>{
    const out = [];
    try{
      const re = /href\s*=\s*(["'])\s*([^\"'\s>]+)\s*\1/ig;
      let m;
      while ((m = re.exec(html))) {
        out.push(m[2]);
      }
    }catch{}
    return out;
  };

  while (queued.length && visited.size < limit){
    const url = queued.shift();
    try{
      const res = await fetch(url.toString(), { credentials:'include', cache:'no-store' });
      if (!res.ok){ continue; }
      const text = await res.text();
      const hrefs = extractHrefs(text);
      hrefs.forEach(href=>{
        try{
          const u = new URL(href, url.toString());
          if (u.origin !== origin) return;
          const p = normalizePath(u.pathname);
          if (!p.startsWith(basePrefix)) return;
          if (!results.has(p)){
            results.add(p);
            if (!visited.has(p)) queued.push(u);
          }
        }catch{}
      });
      // throttle to avoid hammering
      await delay(120);
    }catch{
      // ignore fetch/parsing errors, continue
    }
  }

  return Array.from(results).sort();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse)=>{
  if (!msg) return;
  if (msg.type === 'sdsl_deep_crawl'){
    (async ()=>{
      try{
        const { origin, basePath, maxPages } = msg;
        const paths = await crawl({ origin, basePath, maxPages });
        sendResponse({ ok:true, paths });
      }catch(e){
        sendResponse({ ok:false, error: String(e) });
      }
    })();
    return true; // async
  }
  if (msg.type === 'sdsl_set_school'){
    try{
      const school = (msg && msg.school) || null;
      if (!school || !school.sub){ sendResponse({ ok:false, error:'missing school.sub' }); return true; }
      chrome.storage.sync.set({ sdsl_school: { sub: String(school.sub) } }, ()=>{
        try{
          chrome.runtime.sendMessage({ type:'sdsl_school_updated', school: { sub: String(school.sub) } }, ()=>{ void chrome.runtime.lastError; });
        }catch{}
        sendResponse({ ok:true });
      });
    }catch(e){ sendResponse({ ok:false, error: String(e) }); }
    return true;
  }
  if (msg.type === 'sdsl_set_token'){
    try{
      const token = (msg && msg.token) || '';
      console.log('[background] Received sdsl_set_token:', token ? 'present' : 'empty');
      chrome.storage.sync.set({ sdsl_auth_token: token }, ()=>{
        console.log('[background] Token saved to storage');
        // broadcast update so extension pages can mirror immediately
        try{
          chrome.runtime.sendMessage({ type:'sdsl_token_updated', token }, ()=>{
            console.log('[background] Broadcasted token_updated');
            // swallow error if no receivers
            void chrome.runtime.lastError;
          });
        }catch{}
        sendResponse({ ok:true });
      });
    }catch(e){ 
      console.log('[background] Error handling sdsl_set_token:', e);
      sendResponse({ ok:false, error: String(e) }); 
    }
    return true;
  }
  if (msg.type === 'sdsl_clear_token'){
    try{
      chrome.storage.sync.remove(['sdsl_auth_token'], ()=>{
        try{
          chrome.runtime.sendMessage({ type:'sdsl_token_cleared' }, ()=>{
            void chrome.runtime.lastError;
          });
        }catch{}
        sendResponse({ ok:true });
      });
    }catch(e){ sendResponse({ ok:false, error: String(e) }); }
    return true;
  }
  if (msg.type === 'sdsl_open_url'){
    try{
      const url = msg && msg.url;
      if (!url){ sendResponse({ ok:false, error:'missing url' }); return; }
      chrome.tabs.create({ url }, tab=>{
        if (chrome.runtime.lastError){
          sendResponse({ ok:false, error: chrome.runtime.lastError.message || 'tabs.create failed' });
          return;
        }
        sendResponse({ ok:true, tabId: tab && tab.id });
      });
    }catch(e){
      sendResponse({ ok:false, error: String(e) });
    }
    return true; // async
  }
  if (msg.type === 'sdsl_open_ext_page'){
    try{
      const path = (msg && msg.path) || 'superadmin.html';
      const url = chrome.runtime.getURL(path);
      chrome.tabs.create({ url }, tab=>{
        if (chrome.runtime.lastError){
          sendResponse({ ok:false, error: chrome.runtime.lastError.message || 'tabs.create failed' });
          return;
        }
        sendResponse({ ok:true, tabId: tab && tab.id });
      });
    }catch(e){
      sendResponse({ ok:false, error: String(e) });
    }
    return true; // async
  }
});
