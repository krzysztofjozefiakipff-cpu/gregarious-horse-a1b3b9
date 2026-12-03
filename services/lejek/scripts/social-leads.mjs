const hour=3_600_000;

function publicPost(value) {
  try {
    const url=new URL(value);
    if (url.protocol!=='https:'||url.port||url.username||url.password) return null;
    const host=url.hostname.replace(/^(www\.|m\.|old\.)/,'');
    const path=url.pathname;
    const routes={
      'facebook.com': /^\/groups\/[^/]+\/(?:posts|permalink)\/\d+\/?$/,
      'reddit.com': /^\/r\/[^/]+\/comments\/[a-z\d]+(?:\/|$)/i,
      'x.com': /^\/[^/]+\/status\/\d+\/?$/,
      'bsky.app': /^\/profile\/[^/]+\/post\/[\w.-]+\/?$/,
      'forum.autokacik.pl': /^\/topic\/\d+/,
      'forum.autocentrum.pl': /^\/.*\d/
    };
    if (!Object.hasOwn(routes,host)||!routes[host].test(path)) return null;
    const canonicalHost=host==='facebook.com'||host==='reddit.com'?'www.'+host:host;
    return 'https://'+canonicalHost+path.replace(/\/$/,'');
  } catch { return null; }
}

export async function scanSocialLeads(db,search,now=new Date()) {
  const stamp=now.toISOString();
  const recent=new Date(+now-72*hour).toISOString().slice(0,10);
  const claim=db.prepare(`INSERT INTO social_lead_scan(id,next_attempt) VALUES(1,?)
    ON CONFLICT(id) DO UPDATE SET next_attempt=excluded.next_attempt
    WHERE social_lead_scan.next_attempt<=? RETURNING id`).get(new Date(+now+3*hour).toISOString(),stamp);
  if (!claim) return;

  try {
    const answer=await search(`Wyszukaj publicznie indeksowane posty z Polski od ${recent}. Szukaj w grupach facebook.com/groups,
      następnie w serwisach reddit.com, x.com, bsky.app, forum.autokacik.pl i forum.autocentrum.pl.
      Znajdź tylko osoby szukające konkretnej oferty na nowe auto, auta od ręki, leasingu, rat lub zakupu flotowego.
      Wszystkie marki, priorytet OMODA i JAECOO. Pomiń reklamy, ogłoszenia sprzedaży i wpisy bez daty.
      Zweryfikuj datę i intencję zakupu w źródle. Przy każdym wyniku zacytuj bezpośredni adres postu.
      Zwróć samą tablicę JSON do 8 rekordów z polami url, published (YYYY-MM-DD) i summary (max 240 znaków).
      W opisie podaj model, potrzebę, budżet, finansowanie oraz miasto, jeśli podano.
      Pomiń nazwiska, telefony i maile. Brak potwierdzonych wyników oznacza pustą tablicę [].`);
    const match=answer.text.match(/\[[\s\S]*\]/);
    const items=JSON.parse(match?.[0]??'null');
    if (!Array.isArray(items)) throw Error('Invalid search result');
    const cited=new Set(answer.citations.map(item=>publicPost(item.url)).filter(Boolean));
    const insert=db.prepare('INSERT OR IGNORE INTO social_leads(url,published,summary) VALUES(?,?,?)');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of items.slice(0,8)) {
        const url=publicPost(item?.url);
        const day=item?.published;
        const summary=typeof item?.summary==='string'?item.summary.trim():'';
        if (!url||!cited.has(url)||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||
            !Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||
            day<recent||day>stamp.slice(0,10)||!summary||summary.length>240||
            /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\d[ .-]?){9}/i.test(summary)) continue;
        insert.run(url,day,summary);
      }
      db.prepare('DELETE FROM social_leads WHERE published<?').run(new Date(+now-30*24*hour).toISOString().slice(0,10));
      db.prepare('UPDATE social_lead_scan SET last_success=? WHERE id=1').run(stamp);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    db.prepare('UPDATE social_lead_scan SET next_attempt=? WHERE id=1').run(new Date(+now+hour).toISOString());
    throw error;
  }
}
