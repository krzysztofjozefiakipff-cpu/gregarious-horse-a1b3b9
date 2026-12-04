const hour = 60 * 60 * 1000;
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
      'forumsamochodowe.pl': /^\/[^/]+-vt\d+(?:-\d+)?\.htm/,
      'forum.autokacik.pl': /^\/topic\/\d+-/,
    };
    if (!Object.hasOwn(allowed,host) || !allowed[host].test(url.pathname)) return null;
    url.hostname = host === 'twitter.com' ? 'x.com' : host;
    url.search = '';
    url.hash = '';
    url.pathname = url.pathname.replace(/\/$/,'');
    return url.href;
  } catch { return null; }
};

export function parseSocialLeads(answer, now) {
  const cited = new Set(answer.citations.map(item => canonicalPost(item.url)).filter(Boolean));
  const lines = answer.text.split('\n').map(line => line.trim()).filter(line => line.startsWith('{') && line.endsWith('}'));
  const leads = new Map();
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      const url = canonicalPost(row.url);
      const date = Date.parse(row.publishedAt);
      if (!url || !cited.has(url) || !Number.isFinite(date) || date > now || date < now - 72 * hour) continue;
      const comment = facebookComment(new URL(url));
      if (row.kind==='comment' && !comment) continue;
      const clean = value => typeof value === 'string' ? value.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'').replace(/(?:\+?\d[ ().-]*){9,}/g,'').trim().slice(0,320) : '';
      const details = Object.fromEntries(['model','budget','location','need'].map(key => [key,clean(row[key])]));
      if (comment) details.kind = 'comment';
      if (details.need) leads.set(url,{url,publishedAt:new Date(date).toISOString(),details});
    } catch { /* Skip malformed search results. */ }
  }
  return [...leads.values()].slice(0,10);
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
  try {
    const phrases = db.prepare(`SELECT p.phrase FROM social_lead_phrases p
      JOIN social_lead_brands b ON b.person=p.person
      JOIN accounts a ON a.id=p.person
      WHERE b.brand=? AND NOT EXISTS (SELECT 1 FROM archived_users u WHERE u.email=a.email)
      GROUP BY p.phrase ORDER BY count(*) DESC,p.phrase LIMIT 30`).all(brand).map(row=>row.phrase);
    const extraTerms = phrases.length
      ? ' Użyj także tych dodatkowych fraz jako alternatywnych haseł w połączeniu z marką lub modelem: '+JSON.stringify(phrases)+'.'
      : '';
    const answer = await search(`
Szukaj polskojęzycznych zapytań kupujących w Polsce dla marki "${brand}", opublikowanych w ciągu 72 godzin przed ${new Date(now).toISOString()}.
Zacznij od publicznie indeksowanych grup Facebooka (site:facebook.com/groups), następnie sprawdź komentarze pod postami grup i publicznych stron Facebooka. Szukaj też fraz zakupowych w komentarzach, np. "poproszę o ofertę", "szukam leasingu", "macie od ręki?", "ile wynosi rata?". Spróbuj wyszukiwań łączących nazwę marki lub modelu z tymi frazami i identyfikatorem comment_id. Model może wynikać z tematu posta, jeśli komentarz jednoznacznie dotyczy tego modelu. Następnie sprawdź Reddit, X, Bluesky i polskie fora motoryzacyjne.
Przyjmuj tylko publiczne treści o wyraźnej intencji zakupu nowego auta, dostępności od ręki, ratach, leasingu lub zakupie flotowym. Zweryfikuj treść i datę na oryginalnym źródle. Dla komentarza sprawdź datę samego komentarza i wymagaj oryginalnego bezpośredniego linku z comment_id lub reply_comment_id. Sam link do posta nie wystarcza do zgłoszenia komentarza. Nie zgaduj linków ani dat. Dwa niezależne zapytania pod jednym postem traktuj osobno. Odrzuć reklamy, auta używane, ogólne dyskusje i treści bez potwierdzonej daty.
Nie podawaj telefonów, e-maili ani tożsamości autorów. Dla każdego trafienia podaj w osobnej linii obiekt JSON z polami url, kind (post albo comment), publishedAt (ISO 8601), model, budget, location, need. Bez numerowania. Podaj cytowanie do tego samego oryginalnego linku w oddzielnej linii. Maksymalnie 10 wyników. Gdy wyszukiwanie się zakończyło i nie ma żadnego zweryfikowanego wyniku, zwróć osobną linię {"noResults":true}.${extraTerms}`);
    const save = db.prepare('INSERT OR IGNORE INTO social_leads(brand,url,published_at,details) VALUES (?,?,?,?)');
    const leads = parseSocialLeads(answer,now);
    if (!leads.length&&!answer.text.split('\n').some(line=>/^\s*\{\s*"noResults"\s*:\s*true\s*\}\s*$/.test(line))) {
      throw new Error('Unconfirmed search response');
    }
    const finished = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      let added = 0;
      for (const lead of leads) added += save.run(brand,lead.url,lead.publishedAt,JSON.stringify(lead.details)).changes;
      db.prepare('UPDATE social_lead_scans SET checked_at=? WHERE brand=?').run(finished,brand);
      progress.run(brand,'done',finished,leads.length,added);
      db.prepare('DELETE FROM social_leads WHERE published_at<?').run(new Date(now-30*24*60*60*1000).toISOString());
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
