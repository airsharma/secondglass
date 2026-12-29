{
const $=s=>document.querySelector(s),view=$('#view'),dlg=$('#dlg'),toast=$('#toast');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STY={red:'Red',white:'White',rose:'Rosé',sparkling:'Sparkling',orange:'Orange',sweet:'Sweet or fortified'};
const TIER={yes:{t:'Yes, pour me another',s:'Loved it',hi:10,lo:6.7,fill:.78},maybe:{t:'Maybe',s:'It was fine',hi:6.7,lo:3.4,fill:.42},no:{t:'No thanks',s:'Not for me',hi:3.4,lo:0,fill:.1}};
const TO=['yes','maybe','no'];
const TAGS=['Cherry','Blackberry','Citrus','Stone fruit','Floral','Mineral','Oaky','Buttery','Earthy','Spicy','Smoky','Crisp','Silky','Bold','Tannic','Funky'];
$('#grapes').innerHTML=['Cabernet Sauvignon','Merlot','Pinot Noir','Syrah','Grenache','Malbec','Zinfandel','Sangiovese','Nebbiolo','Barbera','Tempranillo','Cabernet Franc','Gamay','Chardonnay','Sauvignon Blanc','Riesling','Pinot Grigio','Chenin Blanc','Grüner Veltliner','Albariño','Viognier','Gewürztraminer','Assyrtiko','Glera','Red blend','White blend','Champagne blend'].map(x=>`<option value="${x}">`).join('');
$('#regions').innerHTML=['Bordeaux, France','Burgundy, France','Champagne, France','Rhône, France','Loire, France','Provence, France','Beaujolais, France','Alsace, France','Tuscany, Italy','Piedmont, Italy','Veneto, Italy','Sicily, Italy','Rioja, Spain','Ribera del Duero, Spain','Rías Baixas, Spain','Douro, Portugal','Mosel, Germany','Wachau, Austria','Santorini, Greece','Napa Valley, California','Sonoma, California','Paso Robles, California','Willamette Valley, Oregon','Columbia Valley, Washington','Finger Lakes, New York','Mendoza, Argentina','Maipo Valley, Chile','Barossa, Australia','Marlborough, New Zealand','Stellenbosch, South Africa'].map(x=>`<option value="${x}">`).join('');

/* ---------- state ---------- */
let S={tab:'list',q:'',style:'',sort:'rank',sheet:null,occ:''};
let mine=[],people={},names={},me=null,myName='',assets=null,sample=null,canPic=false,mode='wait',slow=false,joinOk='',last='',writes=0;
let canWeb=false,shot=null,menuPic=null,picks=null,busy='',friend=null;
const uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2);
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const day=s=>{const [y,m,d]=String(s||'').split('-').map(Number);return y?new Date(y,m-1,d||1).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):''};
// Best first: by tier, then by rank inside the tier. Scores spread evenly across the tier's range.
function ranked(all){const out=[];for(const t of TO){const w=all.filter(x=>x.tier===t).sort((a,b)=>a.rank-b.rank),T=TIER[t];w.forEach((x,i)=>out.push({...x,score:T.hi-(T.hi-T.lo)*(i+.5)/w.length}))}return out.map((x,i)=>({...x,no:i+1}))}
const wants=all=>all.filter(x=>!x.tier).sort((a,b)=>(b.at||0)-(a.at||0));
const f1=n=>n.toFixed(1),title=w=>w.name+(w.vintage?' '+w.vintage:'');
const crowd=w=>w.crowd?`Crowd rating ${w.crowd} of 5`+(w.crowdBy?' on '+w.crowdBy:''):'';
const sub=w=>[w.producer,w.grape,w.region].filter(Boolean).join(', ');
const glass=(w,txt='')=>`<span class="g ${STY[w.style]?w.style:'red'}">${esc(txt)}</span>`;

/* ---------- saving ---------- */
let token='';try{token=localStorage.getItem('sg-token')||''}catch{}
async function api(path,{method='GET',body,raw}={}){let r;
  try{r=await fetch('/api/'+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(raw?{'content-type':'image/jpeg'}:body?{'content-type':'application/json'}:{})},body:raw||(body?JSON.stringify(body):undefined)})}
  catch{throw {offline:true,message:"Can't reach the app. Check your connection."}}
  const d=await r.json().catch(()=>null);
  if(r.status===401&&path!=='join'){signOut();throw {signedOut:true,message:'Sign in again.'}}
  if(!r.ok)throw {status:r.status,message:d?.error||'Something went wrong. Try again.'};
  return d}
async function put(w){const {score,no,...d}=w;writes++;const r=await api('wines/'+encodeURIComponent(d.id),{method:'PUT',body:d});writes++;
  mine=[...mine.filter(x=>x.id!==d.id),r.wine];people[me]=mine;draw()}
async function drop(id){writes++;await api('wines/'+encodeURIComponent(id),{method:'DELETE'});writes++;mine=mine.filter(x=>x.id!==id);people[me]=mine;draw()}
function signOut(){token='';try{localStorage.removeItem('sg-token')}catch{}mine=[];people={};names={};me=null;last='';joinOk='';mode='join';if(dlg.open)dlg.close();draw()}
let tt;function say(msg,act,fn){toast.innerHTML=`<span>${esc(msg)}</span>${act?`<button>${esc(act)}</button>`:''}`;if(act)toast.querySelector('button').onclick=()=>{toast.classList.remove('on');fn()};try{toast.classList.remove('on')}catch{}toast.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>{try{toast.classList.remove('on')}catch{}},act?7000:3500)}
const oops=()=>say("That didn't save. Check your connection and try again.");

/* ---------- screens ---------- */
const connecting=()=>`<div class="empty"><span class="g rose"></span><p>${slow?'Still connecting to your list. Check your signal.':'Opening your list'}</p></div>`;
const rowsHTML=ws=>ws.map(w=>`<button class="row" data-open="${esc(w.id)}"><span class="no">${w.no}</span>${glass(w,f1(w.score))}<span><b>${esc(title(w))}</b><span class="dim small clip">${esc(sub(w)||STY[w.style])}</span></span></button>`).join('');
function filtered(){const q=S.q.trim().toLowerCase();let r=ranked(mine).filter(w=>(!S.style||w.style===S.style)&&(!q||[w.name,w.producer,w.grape,w.region,w.vintage,w.note,...(w.tags||[])].join(' ').toLowerCase().includes(q)));
  if(S.sort==='new')r.sort((a,b)=>(b.date||'').localeCompare(a.date||'')||b.at-a.at);if(S.sort==='price')r.sort((a,b)=>(a.price||a.market||1e9)-(b.price||b.market||1e9));return r}
function rows(){const e=$('#rows');if(!e)return;const r=filtered();e.innerHTML=rowsHTML(r)||`<div class="empty"><p>No wines match. Clear the search or pick another style.</p></div>`}
const GL='<path d="M3.700 8h16.600c.5 7-1.700 11.300-8.300 12-6.600-.7-8.800-5-8.300-12z" fill="var(--pour)"/><path d="M4 2h16c2 10 0 17-8 18C4 19 2 12 4 2zM12 20v14M6 35h12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const LOGO=`<svg viewBox="0 0 60 46" role="img" aria-label="Two glasses of red wine"><g transform="translate(5 5) rotate(-9 12 20)">${GL}</g><g transform="translate(31 5) rotate(9 12 20)">${GL}</g></svg>`;
const head=(h,extra='')=>`<div class="band"><div class="top"><h1>${h==='Second Glass'?LOGO:''}${h}</h1></div>${extra}</div>`;
const V={
list(){if(mode==='wait')return head('Second Glass')+connecting();const r=ranked(mine);
  if(!r.length)return head('Second Glass')+`<div class="empty"><span class="g red"></span><h2>Log the last wine you remember</h2><p class="dim">Say if you'd pour a second glass, then choose between pairs. Your ranked list builds itself.</p><button class="btn" data-act="log">Log a wine</button></div>`+note();
  const [a,b,c]=r,mini=w=>w?`<button data-open="${esc(w.id)}">${glass(w,f1(w.score))}<span class="clip">${esc(title(w))}</span></button>`:'';
  return head('Second Glass',`<button class="podium" data-open="${esc(a.id)}">${glass(a,f1(a.score))}<span><span class="small">Your top wine</span><h2 class="clip" style="-webkit-line-clamp:4">${esc(title(a))}</h2><span class="small clip">${esc(sub(a))}</span></span></button>${b?`<div class="run">${mini(b)}${mini(c)}</div>`:''}`)+
  `<div class="tools"><input id="q" type="search" placeholder="Search ${r.length} ${r.length===1?'wine':'wines'}" aria-label="Search your wines" value="${esc(S.q)}"><select id="sort" aria-label="Sort by"><option value="rank">Best first</option><option value="new">Newest</option><option value="price">Lowest price</option></select></div>
  <div class="chips">${[['','All'],...Object.entries(STY)].filter(([k])=>!k||r.some(w=>w.style===k)).map(([k,v])=>`<button class="chip" data-style="${k}" aria-pressed="${S.style===k}">${v}</button>`).join('')}</div><div id="rows"></div>`+note()},
next(){if(mode==='wait')return head('Try next')+connecting();const w=wants(mine);
  const ask=sample?`<div class="ask"><h2>Pick a bottle for me</h2><input id="occ" aria-label="Meal or occasion" placeholder="Roast chicken, under $30" value="${esc(S.occ)}">${canPic?`<label class="btn alt pic"><input type="file" accept="image/*" id="menu">${menuPic?'Wine list photo added':'Add a photo of a wine list'}</label>`:''}<button class="btn" data-act="suggest" ${busy?'disabled':''}>${busy==='suggest'?'Choosing bottles':'Suggest three wines'}</button><p class="small dim">Claude chooses from your rankings. Predicted scores are guesses.</p></div>`:'';
  const got=picks?picks.map((p,i)=>`<div class="pick">${glass(p,p.guess!=null?f1(p.guess):'')}<div><b>${esc(title(p))}</b><p class="dim small">${esc(sub(p))}</p><p style="margin-top:6px">${esc(p.why)}</p><button class="chip" data-save="${i}" ${p.saved?'disabled':''}>${p.saved?'Saved':'Save to try'}</button></div></div>`).join(''):'';
  return head('Try next')+ask+got+(w.length?`<div class="pad" style="padding-bottom:6px"><h2>Want to try</h2></div>`+w.map(x=>`<div class="row n">${glass(x)}<button data-open="${esc(x.id)}"><b>${esc(title(x))}</b><span class="dim small clip">${esc(sub(x)||STY[x.style])}</span>${x.crowd?`<span class="small">${esc(crowd(x))}</span>`:''}</button><button class="chip" data-tried="${esc(x.id)}">Tried it</button></div>`).join(''):`<div class="empty"><h2>Nothing saved to try</h2><p class="dim">Save a bottle someone mentions, then rank it once you've had it.</p></div>`)+`<div class="pad"><button class="btn alt wide" data-act="want">Add a wine to try</button></div>`},
friends(){if(mode==='wait')return head('Friends')+connecting();const ids=Object.keys(people).filter(i=>i!==me&&people[i].length);
  if(!ids.length)return head('Friends')+`<div class="empty"><span style="display:flex">${['red','white','rose'].map((s,i)=>`<span class="g ${s}" style="--s:96px;margin-left:${i?-22:0}px"></span>`).join('')}</span><h2>Drink with friends</h2><p class="dim">Send friends this app's web address and the invite code. Their rankings show up here with how closely your tastes match.</p><p class="small dim">Everyone with the invite code can see your wines and notes.</p></div>`;
  const nm=i=>esc(names[i]||'Someone'),feed=ids.flatMap(i=>ranked(people[i]).map(w=>({...w,by:i}))).sort((a,b)=>b.at-a.at).slice(0,30);
  return head('Friends')+`<div class="pad" style="padding-bottom:4px"><h2>Taste match</h2></div>`+ids.map(i=>{const m=match(people[i]);return `<button class="row n" data-friend="${esc(i)}">${glass(ranked(people[i])[0]||people[i][0],m==null?'':m)}<span><b>${nm(i)}</b><span class="dim small">${m==null?'No wines in common yet':m+'% match'}</span></span><span class="dim small">${people[i].filter(w=>w.tier).length} ranked</span></button>`}).join('')+
  `<div class="pad" style="padding-bottom:4px"><h2>Latest pours</h2></div>`+feed.map(w=>`<div class="row n">${glass(w,f1(w.score))}<span><b>${esc(title(w))}</b><span class="dim small">${nm(w.by)}, ${esc(day(w.date))}</span>${w.note?`<span class="small clip">${esc(w.note)}</span>`:''}</span><button class="chip" data-copy="${esc(w.by)}|${esc(w.id)}" aria-label="Save ${esc(w.name)} to try">Save</button></div>`).join('')},
taste(){if(mode==='wait')return head('My taste')+connecting();const r=ranked(mine);if(r.length<3)return head('My taste')+`<div class="empty"><span class="g white"></span><h2>Rank ${3-r.length} more to see your taste</h2><p class="dim">Your favorite grapes, regions and price range show up here.</p><button class="btn" data-act="log">Log a wine</button>${dl()}</div>`;
  const avg=a=>a.reduce((s,w)=>s+w.score,0)/a.length,by=k=>{const m=new Map;r.forEach(w=>{const v=k(w);if(v)m.set(v,[...(m.get(v)||[]),w])});return [...m].map(([n,a])=>({n,c:a.length,s:avg(a)}))};
  const bars=(h,d)=>d.length?`<section class="pad"><h2>${h}</h2><div class="bars">${d.map(x=>`<div class="bar"><div><span>${esc(x.n)} <span class="dim small">${x.c} ${x.c===1?'wine':'wines'}</span></span><span>${f1(x.s)}</span></div><i style="width:${Math.max(2,x.s*10)}%"></i></div>`).join('')}</div></section>`:'';
  const top=a=>a.sort((x,y)=>y.s-x.s||y.c-x.c).slice(0,6),band=p=>p<15?'Under $15':p<30?'$15 to $29':p<60?'$30 to $59':'$60 and up',pr=by(w=>(w.price||w.market)>0&&band(w.price||w.market)),ord=['Under $15','$15 to $29','$30 to $59','$60 and up'];
  const g=top(by(w=>w.grape)),lead=g.find(x=>x.c>1)||g[0];
  return head('My taste',`<h2 style="margin-top:14px">${lead?`${esc(lead.n)} is your best bet`:`${r.length} wines ranked`}</h2><div class="fig"><div><strong>${r.length}</strong>ranked</div><div><strong>${new Set(r.map(w=>w.region).filter(Boolean)).size}</strong>regions</div><div><strong>${r.filter(w=>w.tier==='yes').length}</strong>second glasses</div></div>`)+
  bars('Grapes by average score',g)+bars('Regions by average score',top(by(w=>w.region)))+bars('Styles by average score',top(by(w=>STY[w.style])))+bars('Does spending more help?',pr.sort((a,b)=>ord.indexOf(a.n)-ord.indexOf(b.n)))+`<div class="pad" style="display:grid;gap:12px">${dl()}<button class="btn alt wide" data-act="copy">Copy my ranked list</button></div>`}
};
const dl=()=>(mine.length?'<button class="btn alt wide" data-act="csv">Download my wines as a spreadsheet</button>':'')+`<button class="btn alt wide" data-act="out">Sign out ${esc(myName)}</button>`;
async function saveCsv(){const f=new File([csv()],'Second Glass wines.csv',{type:'text/csv'});
  if(matchMedia('(pointer:coarse)').matches)try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return}}catch(e){if(e&&e.name==='AbortError')return}
  const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
function csv(){const cell=v=>{v=String(v??'');if(/^[=+\-@\t\r]/.test(v))v="'"+v;return /[",\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
  const rows=[...ranked(mine),...wants(mine)].map(w=>[w.no||'',w.tier?f1(w.score):'',w.tier?TIER[w.tier].t:'Want to try',w.name,w.producer,w.vintage,STY[w.style]||'',w.grape,w.region,w.market,w.marketBy,w.marketUrl,w.price,w.crowd,w.crowdBy,w.date,(w.tags||[]).join('; '),w.note]);
  return '\ufeff'+[['Rank','My score','Second glass?','Wine','Producer','Vintage','Style','Grape','Region','Typical price ($)','Price source','Price link','Price paid ($)','Crowd rating (of 5)','Rating source','Tasted on','Flavors','Notes'],...rows].map(r=>r.map(cell).join(',')).join('\r\n')}
const note=()=>'';
const key=w=>(w.producer+' '+w.name).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,' ').trim();
function match(o){const m=new Map(ranked(mine).map(w=>[key(w),w.score])),d=ranked(o).filter(w=>m.has(key(w))).map(w=>Math.abs(w.score-m.get(key(w))));return d.length?Math.round(100-d.reduce((a,b)=>a+b,0)/d.length*10):null}
const joinView=()=>`<div class="band"><div class="top"><h1>${LOGO}Second Glass</h1></div></div><form class="pad" id="join" style="display:grid;gap:16px"><h2>Sign in</h2><p class="dim">Type your name and the invite code you were given. Use the same name every time, on every device.</p><label class="f">Your name<input id="j-name" autocomplete="given-name" maxlength="40" required></label><label class="f">Invite code<input id="j-code" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" required></label><p id="j-msg" class="small" role="alert"></p><button class="btn wide" id="j-go">Sign in</button></form>`;
function draw(){$('nav').hidden=mode==='join';if(mode==='join'){if(!$('#join'))view.innerHTML=joinView();return}const a=document.activeElement;if(a&&view.contains(a)&&/^(q|occ)$/.test(a.id)){rows();return}
  view.innerHTML=V[S.tab]();const so=$('#sort');if(so)so.value=S.sort;rows();document.querySelectorAll('nav [data-tab]').forEach(b=>b.dataset.tab===S.tab?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'))}

/* ---------- sheets: form, tier, duel, result, detail ---------- */
const blank=()=>({id:uid(),name:'',producer:'',vintage:'',style:'red',grape:'',region:'',price:'',market:'',crowd:'',note:'',tags:[],date:''});
const bar=(l,h,r='')=>`<header><button data-s="${l==='Back'?'back':'close'}">${l}</button><b>${h}</b>${r||'<span style="width:44px"></span>'}</header>`;
const side=f=>`<svg viewBox="0 0 64 64" aria-hidden="true"><clipPath id="c${f*100|0}"><path d="M19 6h26c4 16 1 28-13 29C18 34 15 22 19 6z"/></clipPath><rect x="10" y="${35-29*f}" width="44" height="40" fill="#93183b" clip-path="url(#c${f*100|0})"/><path d="M19 6h26c4 16 1 28-13 29C18 34 15 22 19 6zM32 35v21M21 58h22" fill="none" stroke="currentColor" stroke-width="2.500" stroke-linecap="round"/></svg>`;
const F={
form(s){const w=s.w,x=(k,l,a='')=>`<label class="f">${l}<input id="f-${k}" data-k="${k}" value="${esc(w[k])}" autocomplete="off" ${a}></label>`,ed=s.edit,sc=s.want||(ed&&w.tier);
  return bar('Cancel',ed?'Edit wine':s.want?'Wine to try':'Log a wine')+
  (sample&&canPic||assets?`<label class="btn alt pic"><input type="file" accept="image/*" id="label">${busy==='label'?'Reading the label':shot?'Photo added. Change it':'Add a photo of the label'}</label>`:'')+
  x('name','Wine name','required')+(sample?`<button class="chip" style="justify-self:start;align-self:flex-start" data-s="fill" ${busy?'disabled':''}>${busy==='fill'?'Looking it up':'Fill in the rest from the name'}</button>`:'')+
  `<div class="two">${x('producer','Producer')}${x('vintage','Vintage','inputmode="numeric" maxlength="4"')}</div>
  <div class="f" role="group" aria-label="Style"><div class="chips wrap">${Object.entries(STY).map(([k,v])=>`<button class="chip" data-sty="${k}" aria-pressed="${w.style===k}">${v}</button>`).join('')}</div></div>
  <div class="two">${x('grape','Grape','list="grapes"')}${x('region','Region','list="regions"')}</div>
  <div class="two">${x('market','Typical price ($)','inputmode="decimal"')}${x('price','Price you paid ($)','inputmode="decimal"')}</div>
  ${sample&&canWeb?`<button class="chip" style="align-self:flex-start" data-s="price" ${busy?'disabled':''}>${busy==='price'?'Looking it up':'Look up price and crowd rating'}</button>`:''}${w.crowd&&!sc?`<p class="small dim">Crowd rating found. You'll see it after you rank.</p>`:''}${sc?x('crowd','Crowd rating (out of 5)','inputmode="decimal"')+(w.crowdBy?`<p class="small dim">Rating from ${esc(w.crowdBy)}. Check it before you save.</p>`:''):''}${w.marketBy?`<p class="small dim">Typical price from ${esc(w.marketBy)}. Check it before you save.</p>`:''}
  ${s.want?'':x('date','Tasted on','type="date"')}
  ${s.want?'':`<div class="chips wrap" role="group" aria-label="Flavors">${TAGS.map(t=>`<button class="chip" data-tag="${t}" aria-pressed="${(w.tags||[]).includes(t)}">${t}</button>`).join('')}</div>`}
  <label class="f">Notes<textarea id="f-note" data-k="note" placeholder="${s.want?'Who recommended it?':'Where you had it, who with, what you ate'}">${esc(w.note)}</textarea></label>
  <button class="btn wide" data-s="go" ${busy?'disabled':''}>${ed||s.want?'Save wine':'Next'}</button>`},
tier(s){return bar('Back','')+`<div class="mid"><h1>Would you pour a second glass?</h1><p class="dim">${esc(title(s.w))}</p>${TO.map(t=>`<button class="tier" data-tier="${t}">${side(TIER[t].fill)}<span><h3>${TIER[t].t}</h3><span class="dim">${TIER[t].s}</span></span></button>`).join('')}</div>`},
duel(s){const o=pool(s)[mid(s)];return bar('Back','')+`<div class="mid"><h1>Which did you like more?</h1><div class="duel"><button data-win="new">${glass(s.w)}<b class="clip">${esc(title(s.w))}</b><span class="dim small clip">${esc(sub(s.w))}</span></button><button data-win="old">${glass(o,f1(o.score))}<b class="clip">${esc(title(o))}</b><span class="dim small clip">${esc(sub(o))}</span></button></div><button class="btn alt" data-win="tie">Too close to call</button></div>`},
result(s){const r=ranked(mine),w=r.find(x=>x.id===s.w.id);if(!w)return bar('Close','');return bar('Close','')+`<div class="mid result">${glass(w,f1(w.score))}<h1>${esc(title(w))}</h1><p>Number ${w.no} of ${r.length} on your list</p>${w.crowd?`<p class="dim">${esc(crowd(w))}</p>`:''}<button class="btn" data-s="close">Done</button><button class="btn alt" data-s="another">Log another</button></div>`},
detail(s){const w=ranked(mine).find(x=>x.id===s.id)||mine.find(x=>x.id===s.id);if(!w)return bar('Close','');const d=[['Producer',w.producer],['Style',STY[w.style]],['Grape',w.grape],['Region',w.region],['Typical price',w.market?'$'+w.market:''],['You paid',w.price?'$'+w.price:''],['Crowd rating',w.crowd?crowd(w).slice(13):''],['Tasted',day(w.date)],['Flavors',(w.tags||[]).join(', ')]].filter(x=>x[1]);
  return bar('Close','','<button data-s="edit">Edit</button>')+`<div class="result" style="text-align:center;display:grid;gap:12px">${glass(w,w.tier?f1(w.score):'').replace('class="g','style="--s:150px" class="g')}<h1>${esc(title(w))}</h1><p class="dim">${w.tier?`Number ${w.no} on your list`:'Want to try'}</p></div>${w.photo?`<img class="photo" alt="Your photo of the label" src="/api/photo/${encodeURIComponent(w.photo)}">`:''}<dl>${d.map(x=>`<dt>${x[0]}</dt><dd>${esc(x[1])}</dd>`).join('')}</dl>${w.market&&/^https:\/\//.test(w.marketUrl||'')?`<p class="small dim">Typical price from <a href="${esc(w.marketUrl)}" style="color:var(--wine)">${esc(w.marketBy||'this page')}</a></p>`:''}${w.note?`<p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(w.note)}</p>`:''}<button class="btn wide" data-s="rerank">${w.tier?'Rank it again':'I tried it'}</button><button class="btn alt wide" data-s="del">Delete wine</button>`},
friend(s){const r=ranked(people[s.id]||[]),w=wants(people[s.id]||[]);return bar('Close',esc(names[s.id]||'Someone'))+`<h2>Top wines</h2><div style="margin:0 -18px">${r.map(x=>`<div class="row"><span class="no">${x.no}</span>${glass(x,f1(x.score))}<span><b>${esc(title(x))}</b><span class="dim small">${esc(sub(x))}</span></span></div>`).join('')}</div>${w.length?`<h2>Wants to try</h2>${w.map(x=>`<p><b>${esc(title(x))}</b> <span class="dim">${esc(sub(x))}</span></p>`).join('')}`:''}`}
};
function sheet(s,top=true){S.sheet=s;if(!s){if(dlg.open)dlg.close();shot=null;return}const y=dlg.scrollTop;dlg.innerHTML=`<div class="sheet">${F[s.step](s)}</div>`;if(!dlg.open)dlg.showModal();dlg.scrollTop=top?0:y}
const pool=s=>ranked(mine).filter(x=>x.tier===s.tier&&x.id!==s.w.id),mid=s=>(s.lo+s.hi)>>1;
function step(s){if(s.lo<s.hi)return sheet(s);place(s,s.lo)}
let saving=false;
async function place(s,i){if(saving)return;saving=true;const p=pool(s);let a=p[i-1]?.rank,b=p[i]?.rank,rank=a==null&&b==null?0:a==null?b-1:b==null?a+1:(a+b)/2;
  try{if(a!=null&&b!=null&&!(b-a>1e-7)){for(let j=0;j<p.length;j++)await put({...p[j],rank:j});rank=i-.5}
    const w={...s.w,tier:s.tier,rank,date:s.w.date||today(),at:Date.now()};await photo(w);await put(w);sheet({step:'result',w})}catch{oops()}saving=false}
async function photo(w){if(!shot)return;const b=shot;try{w.photo=(await api('photo',{method:'POST',raw:b})).id;shot=null}catch(e){if(e&&e.signedOut)throw e;say("The photo didn't upload. Your wine is still being saved.")}}
const num=v=>+String(v??'').replace(/[^\d.]/g,'')||'';const clean=w=>({...w,name:w.name.trim(),price:num(w.price),market:num(w.market),crowd:Math.min(5,num(w.crowd))||''});

async function shrink(f){let b;try{b=await createImageBitmap(f,{imageOrientation:'from-image'})}catch{b=await new Promise((res,rej)=>{const i=new Image;i.onload=()=>res(i);i.onerror=rej;i.src=URL.createObjectURL(f)})}
  const k=Math.min(1,1400/Math.max(b.width,b.height)),c=document.createElement('canvas');c.width=b.width*k;c.height=b.height*k;c.getContext('2d').drawImage(b,0,0,c.width,c.height);return new Promise((r,j)=>c.toBlob(x=>x?r(x):j(),'image/jpeg',.85))}
const b64=b=>new Promise((res,rej)=>{const r=new FileReader;r.onload=()=>res(String(r.result).split(',')[1]);r.onerror=rej;r.readAsDataURL(b)});
const aiErr=e=>say((e&&e.message)||"Couldn't get an answer. Try again or fill it in by hand.");
const str=v=>typeof v==='string'||typeof v==='number'?String(v).slice(0,140):'';
async function lookup(kind){const s=S.sheet;if(!s||s.step!=='form')return;busy=kind;sheet(s,false);
  try{const img=kind==='label',r=await api('ai/'+kind,{method:'POST',body:img?{image:await b64(shot)}:{name:s.w.name,producer:s.w.producer,vintage:s.w.vintage}});
    for(const k of ['name','producer','vintage','grape','region']){const v=str(r?.[k]);if(v&&(img||!s.w[k]))s.w[k]=v}if(STY[r?.style])s.w.style=r.style;busy='';if(S.sheet===s){sheet(s,false);say('Filled in. Check the details before you save.')}}
  catch(e){busy='';if(S.sheet===s)sheet(s,false);aiErr(e)}busy=''}
async function priceLookup(){const s=S.sheet;if(!s||s.step!=='form')return;if(!s.w.name.trim()){say('Add the wine name first');return $('#f-name').focus()}busy='price';sheet(s,false);
  try{const r=await api('ai/price',{method:'POST',body:{name:s.w.name,producer:s.w.producer,vintage:s.w.vintage,region:s.w.region}});
    const n=+r?.price,c=+r?.rating,gp=n>0&&n<100000,gc=c>0&&c<=5;busy='';if(gp){s.w.market=Math.round(n*100)/100;s.w.marketBy=str(r.site);s.w.marketUrl=/^https:\/\//.test(r?.url||'')?String(r.url).slice(0,500):''}if(gc){s.w.crowd=Math.round(c*10)/10;s.w.crowdBy=str(r.ratingSite)}
    say(gp?'Price added. Check it before you save.':gc?'Found a rating but no price.':"Couldn't find a price or rating for this wine.")}
  catch(e){busy='';aiErr(e)}if(S.sheet===s)sheet(s,false)}
async function suggest(){busy='suggest';picks=null;document.activeElement?.blur();draw();
  try{const r=ranked(mine),list=(r.length>50?[...r.slice(0,35),...r.slice(-15)]:r).map(w=>`${f1(w.score)} ${title(w)}; ${sub(w)}; ${w.style}; $${w.price||w.market||'?'}; ${(w.tags||[]).join('/')}`).join('\n');
    const out=await api('ai/suggest',{method:'POST',body:{list,occasion:S.occ,image:menuPic?await b64(menuPic):''}});
    picks=(Array.isArray(out?.picks)?out.picks:[]).slice(0,3).map(p=>({name:str(p.name)||'Unnamed wine',producer:str(p.producer),vintage:str(p.vintage),style:STY[p.style]?p.style:'red',grape:str(p.grape),region:str(p.region),why:String(p.why||'').slice(0,300),guess:isFinite(+p.guess)&&p.guess!==''&&p.guess!=null?Math.min(10,Math.max(0,+p.guess)):null}));if(!picks.length)throw 0}catch(e){picks=null;aiErr(e)}busy='';draw()}

/* ---------- events ---------- */
const start=(o={})=>{shot=null;sheet({step:'form',w:blank(),...o})};
const ready=()=>mode!=='wait'||(say('Still opening your list. Try again in a moment.'),false);
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||b.disabled||toast.contains(b))return;const d=b.dataset,s=S.sheet;
  if(d.tab){S.tab=d.tab;document.activeElement?.blur();draw();scrollTo(0,0)}
  else if(d.act==='log'){if(ready())start()}
  else if(d.act==='want')start({want:true})
  else if(d.act==='suggest')suggest()
  else if(d.act==='csv')saveCsv()
  else if(d.act==='out')signOut()
  else if(d.act==='copy')navigator.clipboard.writeText(ranked(mine).map(w=>`${w.no}. ${title(w)} (${f1(w.score)})${sub(w)?' – '+sub(w):''}`).join('\n')).then(()=>say('Copied your list'),()=>say("Copying isn't allowed here"))
  else if(d.style!=null){S.style=d.style;b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b));rows()}
  else if(d.open)sheet({step:'detail',id:d.open})
  else if(d.friend)sheet({step:'friend',id:d.friend})
  else if(d.tried){const w=mine.find(x=>x.id===d.tried);start({w:{...blank(),...w}})}
  else if(d.save){const {why,guess,saved,...p}=picks[d.save];try{await put({...blank(),...p,note:why,at:Date.now()});picks[d.save].saved=1;draw();say('Saved to Want to try')}catch{oops()}}
  else if(d.copy){const [u,i]=d.copy.split('|'),w=people[u].find(x=>x.id===i);try{await put({...blank(),name:w.name,producer:w.producer||'',vintage:w.vintage||'',style:w.style,grape:w.grape||'',region:w.region||'',note:names[u]?'Seen on '+names[u]+"'s list":'',at:Date.now()});say('Saved to Want to try')}catch{oops()}}
  else if(!s)return;
  else if(d.sty){s.w.style=d.sty;b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b))}
  else if(d.tag){const t=s.w.tags=[...(s.w.tags||[])],i=t.indexOf(d.tag);i<0?t.push(d.tag):t.splice(i,1);b.setAttribute('aria-pressed',i<0)}
  else if(d.tier){const n={...s,step:'duel',tier:d.tier,lo:0,past:[]};n.hi=pool(n).length;step(n)}
  else if(d.win){const m=mid(s);if(d.win==='tie')return place(s,m+1);const n={...s,past:[...s.past,[s.lo,s.hi]]};d.win==='new'?n.hi=m:n.lo=m+1;step(n)}
  else if(d.s==='close')sheet(null)
  else if(d.s==='another')start()
  else if(d.s==='back'){if(s.step==='duel'&&s.past.length){const [lo,hi]=s.past.at(-1);sheet({...s,lo,hi,past:s.past.slice(0,-1)})}else if(s.step==='duel')sheet({...s,step:'tier'});else sheet(s.from?{step:'detail',id:s.from}:{...s,step:'form'})}
  else if(d.s==='fill'){if(!s.w.name.trim())return $('#f-name').focus();lookup('fill')}
  else if(d.s==='price')priceLookup()
  else if(d.s==='go'){s.w=clean(s.w);if(!s.w.name){say('Add the wine name first');return $('#f-name').focus()}if(!s.want&&!s.edit)return sheet({...s,step:'tier'});if(saving)return;saving=true;try{const w={...s.w,at:s.w.at||Date.now()};await photo(w);await put(w);sheet(s.edit?{step:'detail',id:w.id}:null);say('Saved')}catch{oops()}saving=false}
  else if(d.s==='edit'){const w=mine.find(x=>x.id===s.id);shot=null;sheet({step:'form',edit:true,want:!w.tier,w:{...blank(),...w}})}
  else if(d.s==='rerank'){const w=mine.find(x=>x.id===s.id);w.tier?sheet({step:'tier',w:{...w},from:w.id}):start({w:{...blank(),...w}})}
  else if(d.s==='del'){const w=mine.find(x=>x.id===s.id);try{await drop(w.id);sheet(null);say('Deleted '+w.name,'Undo',()=>put(w).catch(oops))}catch{oops()}}
});
document.addEventListener('input',e=>{const t=e.target;if(t.dataset.k&&S.sheet?.w){S.sheet.w[t.dataset.k]=t.value;if(t.dataset.k==='market'){delete S.sheet.w.marketBy;delete S.sheet.w.marketUrl}if(t.dataset.k==='crowd')delete S.sheet.w.crowdBy}if(t.id==='q'){S.q=t.value;rows()}if(t.id==='occ')S.occ=t.value});
document.addEventListener('change',async e=>{const t=e.target;if(t.id==='sort'){S.sort=t.value;rows()}
  if((t.id==='label'||t.id==='menu')&&t.files[0]){let p;try{p=await shrink(t.files[0])}catch{return say("That photo couldn't be opened. Try a JPEG or PNG.")}
    if(t.id==='menu'){menuPic=p;draw()}else{shot=p;if(sample&&canPic)lookup('label');else sheet(S.sheet,false)}}});
dlg.addEventListener('close',()=>{S.sheet=null;shot=null});

document.addEventListener('submit',async e=>{e.preventDefault();if(e.target.id!=='join')return;
  const name=$('#j-name').value.trim(),code=$('#j-code').value,msg=$('#j-msg'),go=$('#j-go');go.disabled=true;msg.textContent='';
  try{const r=await api('join',{method:'POST',body:{name,code,confirm:joinOk===name.toLowerCase()}});
    if(r.exists){joinOk=name.toLowerCase();msg.textContent=`${r.name} already has a list here. If that's you, tap Sign in again. If not, add a last initial to your name.`;go.disabled=false;return}
    token=r.token;try{localStorage.setItem('sg-token',token)}catch{}mode='wait';slow=false;S.tab='list';draw();await load()}
  catch(err){if($('#j-msg')){$('#j-msg').textContent=err.message;$('#j-go').disabled=false}else say(err.message)}});

/* ---------- loading and staying in sync ---------- */
async function load(){const w=writes,d=await api('state');if(w!==writes||!token)return;
  const j=JSON.stringify(d);if(j===last&&mode==='cloud')return;last=j;
  me=d.me.id;myName=d.me.name;people={};names={};for(const p of d.people){people[p.id]=p.wines;names[p.id]=p.name}
  mine=people[me]||[];people[me]=mine;sample=d.ai||null;canPic=canWeb=!!d.ai;assets=true;mode='cloud';draw()}
const refresh=()=>{if(token&&mode!=='join'&&!document.hidden&&!dlg.open&&!busy)load().catch(()=>{})};
document.addEventListener('visibilitychange',refresh);setInterval(refresh,60000);
async function boot(){if(!token){mode='join';return draw()}draw();
  const wait=setTimeout(()=>{slow=true;if(mode==='wait')draw()},10000);
  try{await load()}catch(e){if(mode==='wait'){slow=true;draw();if(e&&e.message)say(e.message)}}clearTimeout(wait)}
boot();
}
