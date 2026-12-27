const {size,reduce,go,js,shot,log,done,send,onFetch,sleep}=await import('./chrome.mjs');import {readFileSync} from 'node:fs';
const club=JSON.parse(readFileSync(new URL('../data/club.json',import.meta.url)));let mode,hdr;const id='00000000-0000-0000-0000-00000000c1b2';
const ok=(n,v,x)=>console.log(v?'PASS':'FAIL',n,x??'');
onFetch(p=>{const u=p.request.url,give=(o,c=200)=>send('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:c,responseHeaders:[{name:'Access-Control-Allow-Origin',value:'*'},{name:'Access-Control-Allow-Headers',value:'*'}],body:Buffer.from(JSON.stringify(o)).toString('base64')});
 if(u.includes('club.json'))return mode==='soon'?send('Fetch.continueRequest',{requestId:p.requestId}):give({...club,clubId:id,lastKm:123});
 if(u.includes('supabase')){if(p.request.method==='OPTIONS')return give('');hdr=Object.keys(p.request.headers).map(s=>s.toLowerCase());
  if(mode==='down')return send('Fetch.failRequest',{requestId:p.requestId,errorReason:'ConnectionRefused'});if(mode==='slow')return;
  return mode==='500'?give({},500):give({null:null,neg:-5,text:'7000',ok:1234567}[mode])}
 return send('Fetch.continueRequest',{requestId:p.requestId})});
await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});await reduce(true);await size(390,844);
const count=()=>js(`document.querySelector('#count').textContent`);
mode='soon';await go('?soon',700);ok('soon: text, no link, no Android line',await js(`document.querySelector('#join').textContent==='Opens when the app does.'&&!document.querySelector('#fly a')&&!document.querySelector('#fly').textContent.includes('Android')`));
for(const m of['null','neg','text','500','down']){mode=m;await go('?'+m,600);const c=await count();ok(m,c==='123 of 4,620 km',c)}
mode='slow';await go('?slow',9000);ok('timeout',(await count())==='123 of 4,620 km');
mode='ok';await go('?ok',600);ok('ok',(await count())==='1,234 of 4,620 km');
ok('apikey only',hdr.includes('apikey')&&!hdr.includes('authorization'));
ok('join link',await js(`document.querySelector('#join a').href==='https://josef-ami.github.io/mach-daemon-web/#/club/${id}'&&document.querySelector('#fly').textContent.includes('Android only for now.')`));
await js(`localStorage.setItem('club-km-${id}',JSON.stringify({at:0,km:1234.5}))`);mode='down';await go('?old',600);ok('old number kept when server fails',(await count())==='1,234 of 4,620 km');
for(const w of[360,390,768,1440]){await size(w,w<700?800:900);for(const m of['soon','ok']){mode=m;await go('?s'+w+m,500);ok(w+' '+m+' no sideways scroll',await js('document.documentElement.scrollWidth<=innerWidth'));await js(`document.querySelector('#fly').scrollIntoView({behavior:'instant'})`);await sleep(100);await shot('fly-'+w+'-'+m)}}
done();
