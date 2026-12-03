const hour = 60 * 60 * 1000;
const canonicalPost = value => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.replace(/^(www|m|old)\./, '');
    const allowed = {
      'facebook.com': /^\/groups\/[^/]+\/(?:posts|permalink)\/\d+/,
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
      const clean = value => typeof value === 'string' ? value.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'').replace(/(?:\+?\d[ ().-]*){9,}/g,'').trim().slice(0,320) : '';
      const details = Object.fromEntries(['model','budget','location','need'].map(key => [key,clean(row[key])]));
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
      AND coalesce(s.next_at,0)<=? ORDER BY coalesce(s.next_at,0) LIMIT 1`).get(now);
  if (!due) return;
  const {brand} = due;
  const claim = db.prepare(`INSERT INTO social_lead_scans(brand,next_at) VALUES (?,?)
    ON CONFLICT(brand) DO UPDATE SET next_at=excluded.next_at WHERE next_at<=?`).run(brand,now+hour,now);
  if (!claim.changes) return;
  try {
    const phrases = db.prepare(`SELECT p.phrase FROM social_lead_phrases p
      JOIN social_lead_brands b ON b.person=p.person
      JOIN accounts a ON a.id=p.person
      WHERE b.brand=? AND NOT EXISTS (SELECT 1 FROM archived_users u WHERE u.email=a.email)
      GROUP BY p.phrase ORDER BY count(*) DESC,p.phrase LIMIT 30`).all(brand).map(row=>row.phrase);
    const extraTerms = phrases.length
      ? ' Użyj także tych dodatkowych fraz jako alternatywnych haseł w połączeniu z marką lub modelem: '+JSON.stringify(phrases)+'.'
      : '';
    const answer = await search(`Szukaj nowych polskojęzycznych postów kupujących w Polsce dla marki "${brand}", z ostatnich 72 godzin przed ${new Date(now).toISOString()}. Najpierw site:facebook.com/groups, następnie Reddit, X, Bluesky i polskie fora motoryzacyjne. Uwzględnij modele tej marki, zakup nowego auta, dostępność od ręki, raty, leasing i floty. Zweryfikuj treść, wyraźną intencję zakupu i datę na oryginalnym, publicznym poście. Odrzuć reklamy, rozważania o używanych autach, dyskusje i wpisy bez daty. Nie podawaj telefonów, e-maili ani tożsamości autorów. Dla każdego trafienia podaj w osobnej linii obiekt JSON z polami url, publishedAt (ISO 8601), model, budget, location, need. Bez numerowania. Podaj cytowanie do tego samego oryginalnego linku w oddzielnej linii. Maksymalnie 10 wyników.${extraTerms}`);
    const save = db.prepare('INSERT OR IGNORE INTO social_leads(brand,url,published_at,details) VALUES (?,?,?,?)');
    for (const lead of parseSocialLeads(answer,now)) save.run(brand,lead.url,lead.publishedAt,JSON.stringify(lead.details));
    db.prepare('UPDATE social_lead_scans SET checked_at=? WHERE brand=?').run(new Date(now).toISOString(),brand);
    db.prepare('DELETE FROM social_leads WHERE published_at<?').run(new Date(now-30*24*60*60*1000).toISOString());
  } catch (error) {
    db.prepare('UPDATE social_lead_scans SET next_at=? WHERE brand=?').run(now+15*60*1000,brand);
    throw error;
  }
}
