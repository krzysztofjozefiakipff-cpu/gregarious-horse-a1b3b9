async function handleSocialLeads(request,url,db,user,allowed,sellerCondition) {
  if (!allowed) return json({error:'Kierownik salonu przyznaje dostęp do leadów.'},403);
  const scope=`(accounts.salon=? OR accounts.salon IN (SELECT salon FROM manager_salons WHERE manager=?))
    AND ${sellerCondition} AND NOT EXISTS (SELECT 1 FROM archived_users WHERE email=accounts.email)`;
  if (request.method==='GET') {
    const leads=await list(db,'SELECT url,published,summary FROM social_leads ORDER BY published DESC LIMIT 100');
    const scan=await db.prepare('SELECT last_success AS lastSuccess FROM social_lead_scan WHERE id=1').bind().first();
    const team=user.role==='manager'?await list(db,`SELECT accounts.id,name,accounts.salon,la.person IS NOT NULL AS enabled
      FROM accounts LEFT JOIN social_lead_access la ON la.person=accounts.id AND la.salon=accounts.salon
      WHERE ${scope} ORDER BY accounts.salon,name`,user.salon,user.id):null;
    return json({leads,team,lastSuccess:scan?.lastSuccess??null});
  }
  if (request.method!=='POST'||user.role!=='manager'||request.headers.get('Origin')!==url.origin||
      request.headers.get('Content-Type')?.split(';')[0]!=='application/json') {
    return json({error:'Dostęp do leadów zmienia kierownik salonu.'},403);
  }
  const body=await request.json().catch(()=>null);
  if (!Number.isSafeInteger(body?.person)||typeof body.enabled!=='boolean'||typeof body.salon!=='string') {
    return json({error:'Wybierz handlowca i salon.'},400);
  }
  const statement=body.enabled
    ?`INSERT INTO social_lead_access(person,salon)
      SELECT id,salon FROM accounts WHERE id=? AND salon=? AND ${scope}
      ON CONFLICT(person,salon) DO UPDATE SET salon=excluded.salon RETURNING person`
    :`DELETE FROM social_lead_access WHERE (person,salon) IN (
      SELECT id,salon FROM accounts WHERE id=? AND salon=? AND ${scope}) RETURNING person`;
  const changed=await db.prepare(statement).bind(body.person,body.salon,user.salon,user.id).first();
  return changed?json({enabled:body.enabled}):json({error:'Odśwież listę handlowców i sprawdź przypisanie do salonu.'},409);
}
