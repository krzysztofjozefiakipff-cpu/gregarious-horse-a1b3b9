// Standalone research tool; no production imports, database or deployment.
import assert from 'node:assert/strict';
const canonical = raw => {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)) return null;
    const m = u.pathname.match(/^\/groups\/([\w.-]+)\/(?:posts|permalink)\/(\d+|pfbid[A-Za-z0-9]+)\/?$/);
    return m ? 'https://www.facebook.com/groups/'+m[1]+'/posts/'+m[2]+'/' : null;
  } catch { return null; }
};
const providers = {
  brave: {key:'BRAVE_SEARCH_API_KEY', run: async(q,key)=>{
    const u=new URL('https://api.search.brave.com/res/v1/web/search');
    u.search=new URLSearchParams({q,country:'PL',search_lang:'pl',count:'20',freshness:'pm'});
    const j=await request(u,{headers:{'X-Subscription-Token':key,Accept:'application/json'}});
    return (j.web?.results??[]).map(r=>({url:r.url,snippet:r.description}));
  }},
  exa: {key:'EXA_API_KEY',run:async(q,key)=>{
    const j=await request('https://api.exa.ai/search',{method:'POST',headers:{'x-api-key':key,'Content-Type':'application/json'},body:JSON.stringify({query:q,type:'auto',numResults:10,includeDomains:['facebook.com'],startPublishedDate:new Date(Date.now()-30*86400000).toISOString()})});
    return (j.results??[]).map(r=>({url:r.url,snippet:r.title}));
  }}
};
async function request(url,opts){
  const r=await fetch(url,{...opts,signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!r.ok) throw new Error('HTTP '+r.status);
  return r.json();
}
if(process.argv.includes('--self-test')){
  assert.equal(canonical('https://m.facebook.com/groups/test/permalink/123/?ref=share'),'https://www.facebook.com/groups/test/posts/123/');
  for(const u of ['https://facebook.com/groups/test','https://facebook.com/share/g/123','https://facebook.com.evil.test/groups/test/posts/123','https://facebook.com/groups/test/posts/123/extra','http://facebook.com/groups/test/posts/123']) assert.equal(canonical(u),null);
  console.log('PASS: 6 URL validation cases'); 
} else {
  const queries=['OMODA 5 "szukam oferty"','OMODA 7 "kupię"','JAECOO 7 "poproszę o ofertę"','JAECOO 8 "leasing"','JAECOO 5 "od ręki"','OMODA JAECOO "szukam"'];
  for(const [name,p] of Object.entries(providers)){
    const key=process.env[p.key];
    if(!key){console.log(JSON.stringify({provider:name,status:'missing_key'}));continue;}
    if(process.env.PILOT_AUTHORIZED!=='yes'){console.log(JSON.stringify({provider:name,status:'authorization_required'}));continue;}
    const seen=new Set();
    for(const q of queries){
      try{
        const rows=await p.run('site:facebook.com/groups '+q,key);
        const links=[...new Set(rows.map(r=>canonical(r.url)).filter(Boolean))];
        links.forEach(u=>seen.add(u));
        console.log(JSON.stringify({provider:name,query:q,status:'ok',results:rows.length,candidates:links,verification:'unverified_index_only'}));
      }catch(e){console.log(JSON.stringify({provider:name,query:q,status:'error',error:/^HTTP \d+$/.test(e.message)?e.message:'request_failed'}));}
    }
    console.log(JSON.stringify({provider:name,uniqueCandidates:seen.size,verifiedLeads:0}));
  }
}
