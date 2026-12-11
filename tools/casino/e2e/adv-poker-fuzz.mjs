// tools/casino/e2e/adv-poker-fuzz.mjs: random 5/6/7-card hands ranked by casino_holdem_rank7 (SQL), holdemLogic.rank7 (JS)
// and a brute-force best-of-21 reference; random 5-card hands by casino_vp_rank vs pokerLogic.rankHand. Needs a local
// Postgres with the casino migrations (CASINO_PG, default the local Supabase stack). node adv-poker-fuzz.mjs [N]

import { rank7 } from '../../../js/casino/holdemLogic.js';
import { rankHand } from '../../../js/casino/pokerLogic.js';
import { execFileSync } from 'node:child_process';
const N = Number(process.argv[2] || 20000);
const rnd = (k) => { const d=[...Array(52).keys()]; for (let i=51;i>0;i--){const j=Math.floor(Math.random()*(i+1));[d[i],d[j]]=[d[j],d[i]];} return d.slice(0,k); };
// bias: also generate flush-heavy / pair-heavy hands
function biased(k){ const mode=Math.random(); if(mode<0.5) return rnd(k);
  const out=new Set(); const suit=Math.floor(Math.random()*4); const ranks=[...Array(13).keys()].sort(()=>Math.random()-.5);
  while(out.size<k){ let c; if(mode<0.75) c = suit*13 + Math.floor(Math.random()*13); else c = ranks[Math.floor(Math.random()*4)] + 13*Math.floor(Math.random()*4); if (Math.random()<0.3) c=Math.floor(Math.random()*52); out.add(c);} return [...out]; }
const hands7 = Array.from({length:N}, () => biased(7));
const hands5 = Array.from({length:N}, () => biased(5));
// also include sub-7 sizes for rank7 (5 and 6 cards)
const handsX = Array.from({length:2000}, () => biased(5 + Math.floor(Math.random()*3)));
const all7 = hands7.concat(handsX);
const sql = `select string_agg(public.casino_holdem_rank7(h::int[])::text, ',' order by i) from (values ${all7.map((h,i)=>`(${i},'{${h}}')`).join(',')}) v(i,h);
select string_agg(public.casino_vp_rank(h::int[])::text, ',' order by i) from (values ${hands5.map((h,i)=>`(${i},'{${h}}')`).join(',')}) v(i,h);`;
const out = execFileSync('psql', [process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres','-tA','-f','-'], { input: sql, encoding: 'utf8', maxBuffer: 1<<28 }).trim().split('\n');
const s7 = out[0].split(',').map(Number), s5 = out[1].split(',').map(Number);
let bad=0; all7.forEach((h,i)=>{ const j=rank7(h); if(j!==s7[i]){ if(bad++<10) console.log('rank7 MISMATCH',h,j,s7[i]); }});
let bad5=0; hands5.forEach((h,i)=>{ const j=rankHand(h); if(j!==s5[i]){ if(bad5++<10) console.log('vp MISMATCH',h,j,s5[i]); }});
// independent brute-force reference for rank7: best of all 5-card combos using a simple evaluator
function eval5(c){ const v=c.map(x=>x%13===0?14:x%13+1).sort((a,b)=>b-a); const su=c.map(x=>Math.floor(x/13));
 const fl=su.every(s=>s===su[0]); const cnt={}; v.forEach(x=>cnt[x]=(cnt[x]||0)+1);
 const groups=Object.entries(cnt).map(([r,n])=>[n,+r]).sort((a,b)=>b[0]-a[0]||b[1]-a[1]);
 const uniq=[...new Set(v)]; let st=0; if(uniq.length===5){ if(uniq[0]-uniq[4]===4) st=uniq[0]; else if(uniq.join()==='14,5,4,3,2') st=5; }
 const enc=(cat,arr)=>{let s=cat; for(let i=0;i<5;i++) s=s*15+(arr[i]||0); return s;};
 if(st&&fl) return enc(8,[st]); if(groups[0][0]===4) return enc(7,[groups[0][1],groups[1][1]]);
 if(groups[0][0]===3&&groups[1][0]===2) return enc(6,[groups[0][1],groups[1][1]]); if(fl) return enc(5,v);
 if(st) return enc(4,[st]); if(groups[0][0]===3) return enc(3,[groups[0][1],groups[1][1],groups[2][1]]);
 if(groups[0][0]===2&&groups[1][0]===2) return enc(2,[groups[0][1],groups[1][1],groups[2][1]]);
 if(groups[0][0]===2) return enc(1,[groups[0][1],groups[1][1],groups[2][1],groups[3][1]]); return enc(0,v); }
function best(c){ let b=0; const n=c.length; for(let a=0;a<n;a++)for(let b1=a+1;b1<n;b1++)for(let c1=b1+1;c1<n;c1++)for(let d=c1+1;d<n;d++)for(let e=d+1;e<n;e++){const s=eval5([c[a],c[b1],c[c1],c[d],c[e]]); if(s>b)b=s;} return b; }
let badRef=0; all7.forEach((h,i)=>{ if (h.length<5) return; const r=best(h); if(r!==s7[i]){ if(badRef++<10) console.log('REF MISMATCH',h,'ref',r,'sql',s7[i]); }});
if (bad || badRef || bad5) process.exitCode = 1;
console.log(`rank7 JS vs SQL: ${all7.length} hands, ${bad} mismatches; brute-force ref vs SQL: ${badRef} mismatches; VP JS vs SQL: ${hands5.length} hands, ${bad5} mismatches`);
const cats={}; s7.forEach(s=>{const c=Math.floor(s/759375); cats[c]=(cats[c]||0)+1}); console.log('category coverage',cats);
const vc={}; s5.forEach(s=>vc[s]=(vc[s]||0)+1); console.log('vp coverage',vc);
