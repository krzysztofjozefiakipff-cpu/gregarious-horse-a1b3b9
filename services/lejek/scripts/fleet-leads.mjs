const day = 86400000;
const endpoint = 'https://ezamowienia.gov.pl/mo-board/api/v1/notice';

export async function fetchFleetLeads(now=Date.now(),fetchNotice=fetch) {
  const oldest = now-30*day;
  const notices = new Map();
  async function load(from,to) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      noticeType:'ContractNotice',cpvCode:'3411',orderObject:'samochod',PageSize:'100',
      publicationDateFrom:new Date(from).toISOString(),publicationDateTo:new Date(to).toISOString()
    }).toString();
    const response = await fetchNotice(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
    if (!response.ok) throw new Error('BZP HTTP '+response.status);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Unexpected BZP data');
    if (rows.length>=100) {
      if (to-from<day) throw new Error('BZP page limit reached');
      const middle = Math.floor((from+to)/2);
      await load(from,middle);
      await load(middle,to);
      return;
    }
    for (const row of rows) {
      const published = Date.parse(row?.publicationDate);
      const deadline = Date.parse(row?.submittingOffersDate);
      const title = typeof row?.orderObject==='string'?row.orderObject.replace(/\s+/g,' ').trim():'';
      if (row?.noticeType!=='ContractNotice'||!/^\d{4}\/BZP \d{8}\/\d{2}$/.test(row.noticeNumber)||
          !(published>=oldest&&published<=now&&deadline>now)||!title||/\bużywan\p{L}*|\bpowypadkow\p{L}*|\bambulans\p{L}*/iu.test(title.replace(/nieużywan\p{L}*/giu,''))) continue;
      const buyer = typeof row.organizationName==='string'?row.organizationName.trim().slice(0,200):'';
      const city = typeof row.organizationCity==='string'?row.organizationCity.trim().slice(0,100):'';
      notices.set(row.noticeNumber,[row.noticeNumber,title.slice(0,300),buyer,city,new Date(published).toISOString(),new Date(deadline).toISOString()]);
    }
  }
  for (let from=oldest;from<now;from+=7*day) await load(from,Math.min(from+7*day,now));
  return [...notices.values()];
}

export async function refreshFleetLeads(database,now=Date.now(),fetchNotice=fetch) {
  try {
    const notices = await fetchFleetLeads(now,fetchNotice);
    const insert = database.prepare('INSERT INTO fleet_leads VALUES (?,?,?,?,?,?)');
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec('DELETE FROM fleet_leads');
      for (const row of notices) insert.run(...row);
      database.prepare(`INSERT INTO fleet_lead_scan(id,checked_at,failed) VALUES (1,?,0)
        ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,failed=0`).run(new Date(now).toISOString());
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    database.exec('INSERT INTO fleet_lead_scan(id,failed) VALUES (1,1) ON CONFLICT(id) DO UPDATE SET failed=1');
    throw error;
  }
}
