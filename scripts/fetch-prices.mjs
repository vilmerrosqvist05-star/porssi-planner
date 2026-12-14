// Fetches Finnish day-ahead prices (today + tomorrow when published) and writes prices.json.
// Keeps the old file if the fetch fails or returns less data.
import {readFileSync,writeFileSync} from "node:fs";
const out="prices.json";
let old=null;try{old=JSON.parse(readFileSync(out,"utf8"))}catch{}
const r=await fetch("https://api.spot-hinta.fi/TodayAndDayForward",{headers:{"user-agent":"porssi-planner"}});
if(!r.ok){console.log("fetch failed",r.status);process.exit(0)}
const rows=(await r.json()).map(x=>({t:x.DateTime,p:+x.PriceNoTax})).filter(x=>x.t&&Number.isFinite(x.p)).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
if(rows.length<4){console.log("too little data");process.exit(0)}
const step=(Date.parse(rows[1].t)-Date.parse(rows[0].t))/60000;
for(let i=1;i<rows.length;i++)if(Date.parse(rows[i].t)-Date.parse(rows[i-1].t)!==step*60000){console.log("gap in data");process.exit(0)}
const doc={start:rows[0].t,stepMin:step,source:"spot-hinta.fi",fetchedAt:new Date().toISOString(),prices:rows.map(x=>x.p)};
const end=d=>Date.parse(d.start)+d.prices.length*d.stepMin*60000;
if(old&&end(old)>end(doc)){console.log("existing file is newer, keeping it");process.exit(0)}
writeFileSync(out,JSON.stringify(doc));
console.log("wrote",doc.prices.length,"slots from",doc.start);
