import {createWebAssistant} from './assistant.mjs';

const key = process.env.OPENAI_API_KEY?.trim();
if (!key) {
  console.log('Social search probe: API key unavailable');
  process.exitCode = 1;
} else {
  const cases = [
    {
      name:'public-forum',
      domain:'forum.jaecoo-klub.pl',
      query:'Znajdź publiczny wątek „Jak negocjować cenę J7 - gratis, rabaty, doświadczenia” na forum.jaecoo-klub.pl. Otwórz oryginał. Zwróć JSON z polem status i cytowanie oryginalnego wątku.',
      matches:url=>url.hostname==='forum.jaecoo-klub.pl'&&/^\/d\/47(?:-|\/|$)/.test(url.pathname)
    },
    {
      name:'facebook-group-posts',
      domain:'facebook.com',
      query:'Użyj kilku zapytań site:facebook.com/groups z hasłami JAECOO 7, OMODA 5 i OMODA JAECOO Polska. Znajdź dowolny publicznie dostępny oryginalny post w grupie o tych markach, bez ograniczenia daty. Otwórz treść posta. Zwróć JSON z polem status i dołącz cytowanie do bezpośredniego adresu posta. Adres samej grupy nie jest wynikiem.',
      matches:url=>/(^|\.)facebook\.com$/.test(url.hostname)&&/^\/groups\/[^/]+\/(?:posts|permalink)\//.test(url.pathname)
    },
  ];

  await Promise.all(cases.map(async check=>{
    let http = 0;
    let code = '';
    const allowedErrors = ['invalid_api_key','insufficient_quota','model_not_found','invalid_request_error',
      'rate_limit_exceeded','unsupported_country_region_territory','missing_scope','billing_hard_limit_reached'];
    const search = createWebAssistant({key,fetchResponse:async (...args)=>{
      const response = await fetch(...args);
      http = response.status;
      if (!response.ok) {
        const {error} = await response.clone().json().catch(()=>({}));
        code = allowedErrors.includes(error?.code)?error.code:allowedErrors.includes(error?.type)?error.type:'other';
      }
      return response;
    }});
    try {
      const result = await search(check.query,{socialLeads:true,domains:[check.domain]});
      const match = url=>{
        try { return check.matches(new URL(url)); }
        catch { return false; }
      };
      console.log('Social search probe '+check.name+': HTTP '+http+
        ', calls='+result.searchCalls+', original_cited='+result.citations.some(item=>match(item.url))+
        ', original_opened='+result.opened.some(match));
    } catch {
      console.log('Social search probe '+check.name+': HTTP '+http+', failed'+(code?' ('+code+')':''));
      process.exitCode = 1;
    }
  }));
}
