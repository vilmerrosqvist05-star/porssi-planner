// Fetches Finnish day-ahead prices (today + tomorrow when published) and writes prices.json.
// Keeps the old file if the fetch fails or returns less data.
import {readFileSync,writeFileSync} from "node:fs";
const out="prices.json";
let old=null;try{old=JSON.parse(readFileSync(out,"utf8"))}catch{}
const r=await fetch("https://api.spot-hinta.fi/TodayAndDayForward",{headers:{"user-agent":"porssi-planner"}});
if(!r.ok){console.log("fetch failed",r.status);process.exit(0)}
const raw=await r.json();
const seen=new Set(),rows=raw.map(x=>({t:Date.parse(x.DateTime),p:+x.PriceNoTax})).filter(x=>Number.isFinite(x.t)&&Number.isFinite(x.p)&&!seen.has(x.t)&&seen.add(x.t)).sort((a,b)=>a.t-b.t);
if(rows.length<4){console.log("too little data",raw.length);process.exit(0)}
// Expand everything onto a 15-minute grid; a longer slot (e.g. hourly) repeats its price.
const Q=15*60000,prices=[];
for(let i=0;i<rows.length;i++){
  const next=i+1<rows.length?rows[i+1].t:rows[i].t+(rows[i].t-rows[i-1].t);
  const n=Math.round((next-rows[i].t)/Q);
  if(n<1||n>4){console.log("gap in data at",new Date(rows[i].t).toISOString(),"slots:",n);process.exit(0)}
  for(let j=0;j<n;j++)prices.push(rows[i].p);
}
const startIso=raw.find(x=>Date.parse(x.DateTime)===rows[0].t).DateTime;
const doc={start:startIso,stepMin:15,source:"spot-hinta.fi",fetchedAt:new Date().toISOString(),prices};
const end=d=>Date.parse(d.start)+d.prices.length*d.stepMin*60000;
if(old&&end(old)>end(doc)){console.log("existing file is newer, keeping it");process.exit(0)}
writeFileSync(out,JSON.stringify(doc));
console.log("wrote",doc.prices.length,"slots from",doc.start);
