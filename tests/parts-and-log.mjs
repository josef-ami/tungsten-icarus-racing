const {size,reduce,go,js,shot,log,done,sleep,send,onFetch}=await import('./chrome.mjs');
import {readFileSync} from 'node:fs';
const ok=(n,v)=>console.log(v===true?'PASS':'FAIL',n,v===true?'':JSON.stringify(v));
await size(1440,900);await reduce(true);await go('',900);
ok('reduced motion shows finished car',await js(`!document.documentElement.className&&getComputedStyle(document.querySelector('#detail')).opacity==='1'&&getComputedStyle(document.querySelector('.r2')).opacity==='1'`));
ok('percent',await js(`document.querySelector('[data-percent]').textContent==='0%'`));
// pick each part
console.log('READ parts',await js(`[...document.querySelectorAll('#parts button')].map(b=>{b.focus();b.click();return b.textContent+': '+document.querySelector('#parts p:not([hidden])').textContent+' '+(document.querySelector('#pick g.on')?getComputedStyle(document.querySelector('#pick g.on .line')).stroke:'none')}).join('|')`));
await js(`document.querySelector('#car').scrollIntoView({behavior:'instant'})`);await shot('wings');
// real click on the drawing: a front tyre edge
await js(`(()=>{const p=document.querySelector('#pick');const m=p.getScreenCTM();window.P=[m.a*-720+m.e,m.d*545+m.f]})()`);
const P=await js('P');for(const type of['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,x:P[0],y:P[1],button:'left',clickCount:1});
ok('clicking the tyre picks Wheels',await js(`document.querySelector('[aria-expanded=true]').textContent==='Wheels'`));
await go('log.html#2026-12-27',900);ok('log link target',await js(`!!document.querySelector('#\\\\32 026-12-27:target,.entry[id="2026-12-27"]')`));
const b64=s=>Buffer.from(s).toString('base64');
onFetch(p=>{const u=p.request.url,give=s=>send('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,body:b64(s)});
 if(u.includes('parts.json'))return give(readFileSync(new URL('../data/parts.json',import.meta.url),'utf8').replace('"designed"','"built"'));
 if(u.includes('log.md'))return give('## 2026-12-28\nSecond.\nrun: https://josef-ami.github.io/mach-daemon-web/#/run/abc\n\n## 2026-12-28\nFirst <b>x</b>.\n\n## 2026-12-27\nNothing built yet.\nrun: https://evil.example/#/run/1\n');
 return send('Fetch.continueRequest',{requestId:p.requestId})});
await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});await go('?built',900);
ok('one part built is 17%',(await js(`document.querySelector('[data-percent]').textContent`))==='17%');
const got=await js(`[...document.querySelectorAll('.entry')].map(e=>e.querySelector('a').hash+' '+e.querySelector('p').textContent+' '+(e.querySelector('.run')?.href||'-')).join('|')`);
ok('log order, links, plain text, only Mach Daemon run links',got==='#2026-12-28-2 Second. https://josef-ami.github.io/mach-daemon-web/#/run/abc|#2026-12-28 First <b>x</b>. -|#2026-12-27 Nothing built yet. -'||got);
console.log(log);done();
