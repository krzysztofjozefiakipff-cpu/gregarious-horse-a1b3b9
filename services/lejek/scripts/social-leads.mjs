const hour = 60 * 60 * 1000;
const searchWindow = 30 * 24 * hour;
const facebookId = /^(?:[0-9]+|pfbid[a-zA-Z0-9]+)$/;
const facebookPostPath = /^\/(?:groups\/[^/]+\/(?:posts|permalink)|[^/]+\/(?:posts|videos)|reel)\/([^/]+)$/;

function canonicalFacebook(url) {
  const params = new URLSearchParams();
  const path = url.pathname.replace(/\/$/,'');
  const post = path.match(facebookPostPath);
  if (post) {
    if (!facebookId.test(post[1])) return null;
  } else if (['/permalink.php','/story.php'].includes(path)) {
    const story = url.searchParams.get('story_fbid') ?? '';
    const owner = url.searchParams.get('id') ?? '';
    if (!facebookId.test(story) || !/^[0-9]+$/.test(owner)) return null;
    params.set('story_fbid',story);
    params.set('id',owner);
    url.pathname = '/permalink.php';
  } else {
    return null;
  }
  for (const name of ['comment_id','reply_comment_id']) {
    if (!url.searchParams.has(name)) continue;
    const values = url.searchParams.getAll(name);
    if (values.length!==1 || !/^[0-9]+$/.test(values[0])) return null;
    params.set(name,values[0]);
  }
  if (post && params.has('comment_id')) {
    url.pathname = path.replace(/^(\/groups\/[^/]+)\/permalink\//,'$1/posts/');
  }
  url.hostname = 'facebook.com';
  url.search = params.toString();
  url.hash = '';
  url.pathname = url.pathname.replace(/\/$/,'');
  return url.href;
}

function facebookComment(url) {
  return url.hostname==='facebook.com' &&
    (url.searchParams.has('comment_id') || url.searchParams.has('reply_comment_id'));
}

const canonicalPost = value => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^(www|m|old)\./, '');
    if (host==='facebook.com' || host==='mbasic.facebook.com') return canonicalFacebook(url);
    const allowed = {
      'reddit.com': /^\/r\/[^/]+\/comments\/[a-z0-9]+/,
      'x.com': /^\/[^/]+\/status\/\d+/,
      'twitter.com': /^\/[^/]+\/status\/\d+/,
      'bsky.app': /^\/profile\/[^/]+\/post\/[a-z0-9]+/,
      'wykop.pl': /^\/wpis\/\d+/,
      'biznesoferty.pl': /^\/o\/[^/]+(?:,|%2C)\d+\.html$/i,
      'lento.pl': /^\/[^/]+,\d+\.html$/,
      'forum.ithardware.pl': /^\/topic\/\d+-/,
      'forum.purepc.pl': /^\/topic\/\d+-/,
      'forumsamochodowe.pl': /^\/[^/]+-vt\d+(?:-\d+)?\.htm/,
      'forum.autokacik.pl': /^\/topic\/\d+-/,
      'forum.jaecoo-klub.pl': /^\/d\/\d+(?:-[^/]+)?(?:\/\d+)?\/?$/,
      'forum.toyotaklub.org.pl': /^\/index\.php$/,
      'forum.skodaclub.pl': /^\/[^/]+\/[^/]+-t\d+(?:-\d+)?\.html$/,
    };
    if (!Object.hasOwn(allowed,host) || !allowed[host].test(url.pathname)) return null;
    url.hostname = host === 'twitter.com' ? 'x.com' : host;
    const original = url.searchParams;
    const direct = new URLSearchParams();
    if (host==='forum.toyotaklub.org.pl') {
      const topic = original.get('topic')??'';
      if (!/^\d+(?:\.(?:\d+|msg\d+))?$/.test(topic)) return null;
      direct.set('topic',topic);
    }
    if (['forum.autokacik.pl','forum.ithardware.pl','forum.purepc.pl'].includes(host)&&/^\d+$/.test(original.get('comment')??'')) {
      direct.set('comment',original.get('comment'));
      direct.set('do','findComment');
    }
    url.search = direct.toString();
    if (!['forum.toyotaklub.org.pl','forum.autokacik.pl'].includes(host)||!/^#(?:msg|comment-)\d+$/.test(url.hash)) url.hash = '';
    url.pathname = url.pathname.replace(/\/$/,'');
    return url.href;
  } catch { return null; }
};

function readSearchObjects(text) {
  const values = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index=0;index<text.length;index++) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char==='\\') escaped = true;
      else if (char==='"') quoted = false;
      continue;
    }
    if (!depth) {
      if (char==='{') {start=index;depth=1;}
      continue;
    }
    if (char==='"') quoted = true;
    else if (char==='{') depth++;
    else if (char==='}'&&--depth===0) {
      try { values.push(JSON.parse(text.slice(start,index+1))); }
      catch { /* An incomplete result is reported separately from a confirmed zero. */ }
    }
  }
  return values;
}

function readSearchAnswer(answer,now) {
  const evidence = new Set([
    ...(answer.citations??[]).map(item=>item.url),...(answer.opened??[])
  ].map(canonicalPost).filter(Boolean));
  const objects = readSearchObjects(answer.text);
  const rows = objects.flatMap(row=>Array.isArray(row.results)?row.results:[row]);
  const leads = new Map();
  for (const row of rows) {
    if (!row||typeof row!=='object') continue;
    const url = canonicalPost(row.url);
    const date = typeof row.publishedAt==='string'?Date.parse(row.publishedAt):NaN;
    if (!url || !evidence.has(url) || !Number.isFinite(date) || date > now || date < now - searchWindow) continue;
    const comment = facebookComment(new URL(url));
    if (row.kind==='comment' && !comment) continue;
    const clean = value => typeof value === 'string' ? value.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'').replace(/(?:\+?\d[ ().-]*){9,}/g,'').trim().slice(0,320) : '';
    const details = Object.fromEntries(['model','budget','location','need'].map(key => [key,clean(row[key])]));
    if (comment) details.kind = 'comment';
    if (details.need) leads.set(url,{url,publishedAt:new Date(date).toISOString(),details});
  }
  const confirmedEmpty = answer.searchCalls!==0&&objects.some(row=>
    row.noResults===true||(row.status==='no_results'&&Array.isArray(row.results)&&!row.results.length));
  return {leads:[...leads.values()].slice(0,10),confirmedEmpty};
}

export function parseSocialLeads(answer,now) {
  return readSearchAnswer(answer,now).leads;
}

const brandModels = {
  OMODA:'Omoda 5, Omoda 5 HEV, Omoda 5 EV, Omoda 7, Omoda 7 SHS, Omoda 9, Omoda 9 SHS',
  JAECOO:'Jaecoo 5, Jaecoo 7, Jaecoo 7 HEV, Jaecoo 7 SHS, Jaecoo 8, J7 SHS, J8',
};

const searchScopes = [
  {name:'Facebook',domains:['facebook.com'],instructions:`Najpierw szukaj w publicznie indeksowanych grupach Facebooka. Osobno wyszukaj site:facebook.com/groups nazwę marki, nazwy modeli i frazy zakupowe. Dopiero potem sprawdź publiczne strony Facebooka. Szukaj krótkich komentarzy typu „macie od ręki?” lub „poproszę o ofertę”, również gdy model wynika z tematu posta. Dla komentarza sprawdź jego własną datę i zwróć bezpośredni adres z comment_id lub reply_comment_id. Sam adres posta nie jest dowodem dla komentarza.`},
  {name:'Ogłoszenia kupujących',instructions:`Szukaj w publicznych serwisach ogłoszeniowych i ofertach biznesowych, w tym site:biznesoferty.pl/o i site:lento.pl. Szukaj ogłoszeń dodanych przez kupującego: „kupię”, „szukam leasingu”, „poszukuję dostawcy”, „proszę o ofertę”, oraz marek i modeli. Otwórz konkretne ogłoszenie i sprawdź jego datę, bo data strony z listą wyników bywa nowsza. Pomijaj ogłoszenia sprzedających.`},
  {name:'Reddit, X, Bluesky i fora',instructions:`Szukaj niezależnie w Reddit, X, Bluesky i polskich forach (np. Wykop, Forum Samochodowe, Autokącik i fora właścicieli marki). Zmieniaj zapytania między nazwą marki, modelami i frazami zakupowymi. Uwzględnij prośby o konkretną ofertę, ceny, dostępność, leasing, raty lub flotę.`},
];

function searchPrompt({brand,now,phrases,source}) {
  const from = new Date(now-searchWindow).toISOString();
  const to = new Date(now).toISOString();
  const models = brandModels[brand.toUpperCase()];
  return `Znajdź publiczne polskojęzyczne zapytania kupujących w Polsce o nowe auta marki "${brand}", opublikowane między ${from} a ${to}.
${source.instructions}
${models?'Użyj także nazw modeli: '+models+'.':''}
Wypróbuj oddzielnie frazy: „szukam oferty”, „poproszę o ofertę”, „szukam leasingu”, „kupię”, „dostępny od ręki”, „finansowanie”, „ile wynosi rata”. ${phrases.length?'Dodatkowe frazy: '+JSON.stringify(phrases)+'.':''}
Uwzględnij wpis, jeśli autor realnie szuka oferty lub dostępności i bierze pod uwagę tę markę, także gdy porównuje kilka marek. Sprawdź treść, datę publikacji i bezpośredni adres oryginału. Nie podstawiaj daty indeksowania. Pomijaj reklamy, auta używane, ogólne dyskusje i treści bez potwierdzonej daty. Nie zbieraj danych kontaktowych ani tożsamości autorów.
Zwróć jeden obiekt JSON z tablicą results, maksymalnie 10 elementów z polami url, kind (post albo comment na Facebooku), publishedAt (ISO 8601), model, budget, location, need. Dołącz cytowania do konkretnych źródeł obok JSON. Jeśli niczego nie potwierdzisz, zwróć {"status":"no_results","results":[]}. Jeśli źródeł nie da się sprawdzić, zwróć {"status":"unavailable","results":[]}. Dla zakresu Facebooka brak dostępu do konkretnych postów lub komentarzy grup oznacza "unavailable", nawet gdy wyszukiwarka pokazuje publiczne strony lub same profile grup.`;
}

export async function scanSocialLeads(db, search, now = Date.now()) {
  const due = db.prepare(`SELECT DISTINCT b.brand FROM social_lead_brands b
    JOIN accounts a ON a.id=b.person
    LEFT JOIN social_lead_scans s ON s.brand=b.brand
    WHERE NOT EXISTS (SELECT 1 FROM archived_users u WHERE u.email=a.email)
      AND coalesce(s.next_at,0)<=? ORDER BY s.next_at IS NULL,coalesce(s.next_at,0),b.brand LIMIT 1`).get(now);
  if (!due) return;
  const {brand} = due;
  const claim = db.prepare(`INSERT INTO social_lead_scans(brand,next_at) VALUES (?,?)
    ON CONFLICT(brand) DO UPDATE SET next_at=excluded.next_at WHERE next_at<=?`).run(brand,now+hour,now);
  if (!claim.changes) return;
  const progress = db.prepare(`INSERT INTO social_lead_scan_progress(brand,state,changed_at,result_count,new_count)
    VALUES (?,?,?,?,?) ON CONFLICT(brand) DO UPDATE SET state=excluded.state,changed_at=excluded.changed_at,
    result_count=excluded.result_count,new_count=excluded.new_count`);
  progress.run(brand,'running',new Date(now).toISOString(),null,null);
  db.prepare('UPDATE social_lead_scan_progress SET unavailable_sources=NULL WHERE brand=?').run(brand);
  try {
    const phrases = db.prepare(`SELECT p.phrase FROM social_lead_phrases p
      JOIN social_lead_brands b ON b.person=p.person
      JOIN accounts a ON a.id=p.person
      WHERE b.brand=? AND NOT EXISTS (SELECT 1 FROM archived_users u WHERE u.email=a.email)
      GROUP BY p.phrase ORDER BY count(*) DESC,p.phrase LIMIT 30`).all(brand).map(row=>row.phrase);
    const results = [];
    const missed = [];
    for (const source of searchScopes) {
      try {
        const answer = await search(searchPrompt({brand,now,phrases,source}),{socialLeads:true,domains:source.domains});
        const result = readSearchAnswer(answer,now);
        if (!result.leads.length&&!result.confirmedEmpty) missed.push(source.name);
        results.push(...result.leads);
      } catch {
        missed.push(source.name);
      }
    }
    if (missed.length===searchScopes.length) throw new Error('Unconfirmed search response');
    const leads = [...new Map(results.map(lead=>[lead.url,lead])).values()]
      .sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,25);
    const save = db.prepare('INSERT OR IGNORE INTO social_leads(brand,url,published_at,details) VALUES (?,?,?,?)');
    const finished = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      let added = 0;
      for (const lead of leads) added += save.run(brand,lead.url,lead.publishedAt,JSON.stringify(lead.details)).changes;
      db.prepare('UPDATE social_lead_scans SET checked_at=? WHERE brand=?').run(finished,brand);
      progress.run(brand,'done',finished,leads.length,added);
      db.prepare('UPDATE social_lead_scan_progress SET unavailable_sources=? WHERE brand=?')
        .run(missed.join(', '),brand);
      db.prepare('DELETE FROM social_leads WHERE published_at<?').run(new Date(now-searchWindow).toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    db.prepare('UPDATE social_lead_scans SET next_at=? WHERE brand=?').run(Date.now()+15*60*1000,brand);
    progress.run(brand,'failed',new Date().toISOString(),null,null);
    throw error;
  }
}
