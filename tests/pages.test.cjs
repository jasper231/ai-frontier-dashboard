const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {renderDashboard}=require('../src/lib/news/render.cjs');const {createView}=require('../src/lib/news/core.cjs');
const local=require('../src/data/news.local.json');const definitions=require('../src/data/categories.json');
test('last update displays snapshot time and fallback never pretends to be a successful refresh',()=>{
 const real={...local,isDemo:false,asOf:'2026-10-03T12:34:56Z'};
 assert.match(renderDashboard(createView(real,definitions,'Latest',real.asOf)),/新闻雷达更新：2026-10-03 20:34 北京时间（2026-10-03 12:34 UTC）/);
 assert.match(renderDashboard(createView(local,definitions,'Latest',local.asOf)),/新闻雷达更新：尚无真实更新 · 本地示例/);
});
test('Pages output is a complete offline page without absolute local assets',()=>{
 const html=fs.readFileSync('dist/index.html','utf8');assert.ok(fs.existsSync('dist/.nojekyll'));
 assert.equal(html,fs.readFileSync('static-preview/index.html','utf8'));
 assert.match(html,/<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
 assert.ok(!/\b(?:src|href)=["']\/(?!\/)/.test(html));assert.ok(!html.includes('localhost'));assert.ok(!/fetch\(/.test(html));
 assert.ok(!/<script[^>]+src=/.test(html));assert.ok(!/<link[^>]+rel="stylesheet"/.test(html));
});

test('lastUpdated remains the last successful fetch after failures, not the latest attempt',()=>{
 const {refreshStatus}=require('../src/lib/news/refresh-status.cjs');
 const selected={mode:'generated',batch:{asOf:'2026-10-02T10:00:00Z'}};
 const failed=refreshStatus(selected,{asOf:'2026-10-03T20:00:00Z',publication:{written:false}});
 assert.equal(failed.lastUpdated,'2026-10-02T10:00:00Z');assert.equal(failed.lastAttempt,'2026-10-03T20:00:00Z');
 assert.equal(failed.lastRefreshStatus,'failed-using-last-good');
 const empty=refreshStatus({mode:'local-fallback',batch:local},{asOf:'2026-10-03T20:00:00Z',publication:{written:false}});assert.equal(empty.lastUpdated,null);
});

test('real cards and Top Signals have native official title and footer links in all views',()=>{
 const real={...local,isDemo:false,asOf:'2026-10-02T15:59:59Z',items:local.items.map((item,i)=>({...item,source:'Official Source',sourceUrl:`https://openai.com/news/article-${i}?a=1&b=2`}))};
 for(const view of ['Today','Latest','Long-term']){
  const model=createView(real,definitions,view,real.asOf),html=renderDashboard(model);
  const articles=[...html.matchAll(/<article class="(card|signal)" data-item-id="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.equal(articles.length,model.items.length+(view==='Long-term'?0:model.signals.length));
  for(const [,kind,id,markup] of articles){
   const item=real.items.find(item=>item.id===id),href=item.sourceUrl.replace(/&/g,'&amp;');
   assert.ok(markup.includes(`<h3><a class="article-title-link" href="${href}" target="_blank" rel="noopener noreferrer">`),kind+' title '+id);
   assert.ok(markup.includes(`<a class="article-source-link" href="${href}" target="_blank" rel="noopener noreferrer">Official Source · 查看原文 ↗</a>`));
  }
 }
});
test('missing, malformed, unsafe and demo URLs do not become clickable title or footer links',()=>{
 const model=createView({...local,isDemo:false},definitions,'Latest',local.asOf);
 for(const sourceUrl of [undefined,'','not a URL','javascript:alert(1)','data:text/html,test','/relative','https://user:pass@openai.com/news']){
  const item={...local.items[0],sourceUrl};
  const invalid={...model,signals:[item],categories:[{...definitions[0],entries:[item]}]};
  const html=renderDashboard(invalid);
  assert.ok(!html.includes('class="article-title-link"'));assert.ok(!html.includes('class="article-source-link"'));assert.ok(!html.includes('查看原文 ↗'));
 }
 const demo=renderDashboard(createView(local,definitions,'Latest',local.asOf));assert.ok(!demo.includes('class="article-title-link"'));
});

test('static generator embeds working real links and filtering preserves them without a server',async()=>{
 const vm=require('node:vm'),os=require('node:os'),path=require('node:path');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frontier-real-link-test-'));
 try{
  for(const folder of ['src','scripts','public'])fs.cpSync(folder,path.join(tmp,folder),{recursive:true});
  const real={...local,isDemo:false,asOf:'2026-10-02T15:59:59Z',items:local.items.map((item,i)=>({...item,source:'Official Test',sourceUrl:`https://openai.com/news/official-${i}`}))};
  fs.writeFileSync(path.join(tmp,'src/data/news.generated.json'),JSON.stringify(real));
  const archive={schemaVersion:2,editions:[require('./fixtures/briefing/factory.cjs').editionFor(real)]};
  fs.writeFileSync(path.join(tmp,'src/data/briefing.generated.json'),JSON.stringify(archive));
  const previous=process.cwd();process.chdir(tmp);
  try{await import('file://'+path.resolve(previous,'scripts/build-pages.mjs')+'?link-test');}finally{process.chdir(previous);}
  const html=fs.readFileSync(path.join(tmp,'dist/index.html'),'utf8');
  assert.ok(html.includes('data-view="Daily Briefing" aria-pressed="true"')); assert.ok(html.includes('https://openai.com/news/official-0'));
  const scripts=[...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];const json={};
  for(const script of scripts)if(script[1].includes('application/json'))json[/id="([^"]+)"/.exec(script[1])[1]]={textContent:script[2]};
  let handler;const root={innerHTML:'',addEventListener(name,fn){if(name==='click')handler=fn},querySelector(selector){return selector.includes('aria-pressed')?{focus(){}}:null}};
  class FixedDate extends Date{constructor(...args){super(...(args.length?args:[real.asOf]));}}
  const context={navigator:{language:'zh-CN'},URL,URLSearchParams,Date:FixedDate,module:{exports:{}},document:{getElementById(id){return id==='dashboard-root'?root:json[id]}}};vm.createContext(context);
  for(const script of scripts)if(!script[1].includes('application/json'))vm.runInContext(script[2],context);
  const rendered={};
  for(const view of ['Long-term','Daily Briefing']){
   handler({target:{closest(selector){return selector.includes('button[')?{getAttribute(name){return name==='data-view'?view:null}}:null}}});
   assert.equal(root.innerHTML,renderDashboard(require('../src/lib/news/product.cjs').createModel(real,definitions,view,real.asOf,archive),{briefing:archive,language:'zh'}));
   assert.ok(root.innerHTML.includes(`data-view="${view}" aria-pressed="true"`));
   assert.ok(!/data-view="(?:Today|Latest)"/.test(root.innerHTML));
   rendered[view]=root.innerHTML;
   assert.ok(root.innerHTML.includes('href="https://openai.com/news/official-0" target="_blank" rel="noopener noreferrer"'));
  }
  assert.match(rendered['Long-term'],/class="card"/);assert.match(rendered['Daily Briefing'],/class="brief-story"/);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('shared reading toolbar keeps only views and preferences sticky, with safe-area and anchor offsets',()=>{
 const html=renderDashboard(createView(local,definitions,'Latest',local.asOf));
 const toolbar=html.match(/<div class="brief-toolbar">([\s\S]*?)<p class="demo-note">/)[1];
 assert.equal((html.match(/class="preferences"/g)||[]).length,1);
 assert.equal((toolbar.match(/data-view=/g)||[]).length,2);
 assert.match(toolbar,/data-preference="language"/);assert.match(toolbar,/data-preference="theme"/);
 assert.doesNotMatch(toolbar,/class="brand"|class="edition"|最后更新/);
 const css=fs.readFileSync('src/app/globals.css','utf8');
 assert.match(css,/--reader-safe-top: env\(safe-area-inset-top, 0px\)/);
 assert.match(css,/scroll-padding-top: calc\(var\(--reader-toolbar-height\)/);
 assert.match(css,/main \[id\] \{ scroll-margin-top: 8px/);
 assert.match(css,/\.brief-toolbar \{\s*position: sticky;\s*top: 0;/);
});

test('degraded source notice is shown on radar without changing daily briefing content',()=>{
 const real={...local,isDemo:false,sourceHealth:[{id:'deepmind',name:'Google DeepMind',status:'failed',validFetchedCount:0,freshCount:0,retainedCount:1,publishedCount:1,lastValidFetchAt:local.asOf}]};
 const radar=renderDashboard(createView(real,definitions,'Long-term',real.asOf));
 assert.match(radar,/data-radar-source-health/);assert.match(radar,/Google DeepMind/);
 assert.doesNotMatch(renderDashboard(createView(real,definitions,'Daily Briefing',real.asOf),{}),/data-radar-source-health/);
});
