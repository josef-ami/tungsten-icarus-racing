const {size,reduce,go,js,shot,log,done,sleep,send,onFetch}=await import('./chrome.mjs');
import {readFileSync} from 'node:fs';
const ok=(n,v)=>console.log(v===true?'PASS':'FAIL',n,v===true?'':JSON.stringify(v));
for(const w of process.argv[4].split(',').map(Number)){await size(w,w<700?760:900);
 for(const p of['','back.html','log.html']){await reduce(true);await go(p,900);
  ok(`${w} ${p||'home'} no sideways scroll`,await js('document.documentElement.scrollWidth<=innerWidth||document.documentElement.scrollWidth'));
  ok(`${w} ${p||'home'} button on screen after scroll`,await js(`(async()=>{scrollTo({top:1e6,behavior:'instant'});await new Promise(r=>setTimeout(r,100));const b=document.querySelector('.bar .back').getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight+1&&b.width>0})()`));
  if(p||w===768)await shot(`p${w}${p.slice(0,3)}`,true)}
 const kb=await go('',900);console.log(w,'home bytes',kb);await shot('f'+w);ok(w+' text clear of car',await js(`(()=>{const a=document.querySelector('.say').getBoundingClientRect(),c=document.querySelector('#detail').getBoundingClientRect();return a.right<=c.left||a.top>=c.bottom||[a.right,c.left,a.top,c.bottom]})()`))}
console.log([...new Set(log)]);done();
