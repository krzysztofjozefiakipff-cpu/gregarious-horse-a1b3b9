'use strict';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
const role=query.get('role');
const roleQuery=role?new URLSearchParams({role}).toString():'';
const endpoint='/api/social-leads'+(roleQuery?'?'+roleQuery:'');
$('back').href='/daily.html'+(roleQuery?'?'+roleQuery:'')+'#wiecej';

function node(tag,text) {
  const element=document.createElement(tag);
  element.textContent=text;
  return element;
}

async function request(options) {
  const response=await fetch(endpoint,{cache:'no-store',...options});
  const payload=await response.json();
  if (!response.ok) throw Error(payload.error||'Błąd połączenia.');
  return payload;
}

async function setAccess(person,input) {
  const enabled=input.checked;
  input.disabled=true;
  try {
    await request({method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({person:person.id,salon:person.salon,enabled})});
    $('permission-status').textContent=enabled?'Dostęp przyznany.':'Dostęp odebrany.';
  } catch (error) {
    input.checked=!enabled;
    $('permission-status').textContent=error.message;
  } finally {
    input.disabled=false;
  }
}

async function load() {
  const {leads,team,lastSuccess}=await request();
  const status=lastSuccess
    ? 'Ostatnie sprawdzenie · '+new Date(lastSuccess).toLocaleString('pl-PL')
    : 'Pierwsze sprawdzenie źródeł jeszcze się nie zakończyło.';
  $('status').textContent=lastSuccess&&!leads.length?status+' · Brak zweryfikowanych zapytań.':status;
  $('results').replaceChildren(...leads.map(lead=>{
    const card=node('article','');
    const url=new URL(lead.url);
    const link=node('a','Otwórz oryginalny post ↗');
    link.href=url.href;
    link.target='_blank';
    link.rel='noopener noreferrer';
    card.append(node('h2',lead.published+' · '+url.hostname.replace(/^www\./,'')),node('p',lead.summary),link);
    return card;
  }));
  $('permissions').hidden=!team;
  if (!team) return;
  $('team').replaceChildren(...team.map(person=>{
    const label=node('label','');
    const input=node('input','');
    input.type='checkbox';
    input.checked=Boolean(person.enabled);
    input.addEventListener('change',()=>setAccess(person,input));
    label.append(input,node('span',person.name+' · '+person.salon));
    return label;
  }));
  if (!team.length) $('team').textContent='Brak handlowców w przypisanych salonach.';
}

load().catch(error=>{$('status').textContent=error.message;});
