const element = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const endpoint = '/api/social-leads?' + query;
const panelRoute = route => '/daily.html?' + query + '#' + route;
const navigation = element('navigation');
navigation.querySelector('a').href = panelRoute('wiecej');
if (['seller','manager'].includes(query.get('role'))) {
  renderPanelTabs(navigation,query.get('role'),'wiecej',panelRoute);
}

async function api(options,url=endpoint) {
  const response = await fetch(url,options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error||'Nie udało się połączyć z aplikacją.');
  return data;
}

function renderSeller({brands,items},status=element('status')) {
  const latest = brands.map(row=>row.checked_at).filter(Boolean).sort().at(-1);
  const results = items.length ? 'Zapytania z ostatnich 30 dni.'
    : latest ? 'Brak zweryfikowanych zapytań z ostatnich 30 dni.' : 'Oczekiwanie na pierwsze wyszukiwanie.';
  const updated = latest ? ' Ostatnie wyszukiwanie: '+new Date(latest).toLocaleString('pl-PL')+'.' : '';
  status.textContent = brands.length
    ? `Marki: ${brands.map(row=>row.brand).join(', ')}. ${results}${updated}`
    : 'Kierownik nie przypisał jeszcze marek.';
  for (const item of items) {
    const card = document.createElement('article');
    const title = document.createElement('h2');
    title.textContent = item.model || item.brand;
    const meta = document.createElement('p');
    meta.textContent = [new Date(item.published_at).toLocaleString('pl-PL'),new URL(item.url).hostname,item.budget,item.location].filter(Boolean).join(' · ');
    const description = document.createElement('p');
    description.textContent = item.need;
    const link = document.createElement('a');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.kind==='comment' ? 'Otwórz komentarz na Facebooku' : 'Otwórz oryginalny post';
    card.append(title,meta,description,link);
    element('items').append(card);
  }
}

function renderOwnLeads(own) {
  element('items').replaceChildren();
  if (own) {
    const heading = document.createElement('h2');
    heading.textContent = 'Moje zapytania';
    const ownStatus = document.createElement('p');
    element('items').append(heading,ownStatus);
    renderSeller(own,ownStatus);
  }
}

function renderManager({team}) {
  element('status').textContent = team.length ? 'Przypisz marki handlowcom swojego salonu.' : 'Brak handlowców w przypisanych salonach.';
  if (!team.length) return;
  const select = element('person');
  const input = element('brands');
  const phraseInput = element('phrases');
  const form = element('assignment');
  for (const person of team) select.add(new Option([person.name,person.salon].join(' · '),person.id));
  const selected = () => team.find(person=>String(person.id)===select.value);
  const update = () => {
    input.value = selected().brands.join(', ');
    phraseInput.value = selected().phrases.join(', ');
  };
  select.addEventListener('change',update);
  update();
  form.hidden = false;
  const button = form.querySelector('button');
  button.disabled = query.has('podglad');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const person = selected();
    const brands = input.value.split(',').map(brand=>brand.trim()).filter(Boolean);
    const phrases = phraseInput.value.split(',').map(phrase=>phrase.trim()).filter(Boolean);
    button.disabled = true;
    select.disabled = true;
    try {
      await api({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({person:person.id,brands,phrases})});
      person.brands = [...new Set(brands.map(brand=>brand.toUpperCase()))];
      person.phrases = [...new Set(phrases.map(phrase=>phrase.toLocaleLowerCase('pl-PL')))];
      update();
      element('status').textContent = 'Zapisano marki i frazy.';
      refreshResults();
    } catch(error) { element('status').textContent = error.message; }
    finally { button.disabled = false; select.disabled = false; }
  });
}

const button = element('search');
const searchStatus = element('search-status');
const scanList = element('scan-list');
let submitting = false;
let refreshing = false;
let scanSignature;
let resultSignature;
let initialLoad = true;
let fleetSignature;

const formatDate = value => new Date(value).toLocaleString('pl-PL',{
  dateStyle:'short',timeStyle:'short',timeZone:'Europe/Warsaw'
});

function describeScan(scan,available,now) {
  if (!available) return 'Wyszukiwarka chwilowo niedostępna';
  if (scan.state==='running'&&scan.next_at>now) return 'Wyszukiwanie w toku od '+formatDate(scan.changed_at);
  if (!scan.next_at||scan.next_at<=now) return 'Oczekuje na wyszukiwanie';
  if (scan.state==='failed') {
    return 'Wyszukiwanie nie powiodło się '+formatDate(scan.changed_at)+'. Ponowna próba: '+formatDate(scan.next_at);
  }
  if (scan.state==='done') {
    const summary = scan.result_count===0 ? 'Brak zweryfikowanych zapytań'
      : 'Znaleziono: '+scan.result_count+' · Nowe: '+scan.new_count;
    const coverage = scan.unavailable_sources ? ' Część źródeł niepotwierdzona: '+scan.unavailable_sources+'.' : '';
    return 'Zakończono '+formatDate(scan.changed_at)+'. '+summary+'.'+coverage+' Kolejne: '+formatDate(scan.next_at);
  }
  return 'Ostatnie sprawdzenie: '+(scan.checked_at?formatDate(scan.checked_at):'brak')+
    '. Kolejne: '+formatDate(scan.next_at);
}

function renderScanStatuses(data) {
  const {scans,searchAvailable} = data;
  button.disabled = submitting||query.has('podglad')||!searchAvailable||!scans.length;
  const now = Date.now();
  const messages = scans.length ? scans.map(scan=>[scan.brand,describeScan(scan,searchAvailable,now)])
    : [[null,'Brak marek przypisanych do wyszukiwania.']];
  const signature = JSON.stringify(messages);
  if (signature===scanSignature) return;
  scanSignature = signature;
  scanList.replaceChildren(...messages.map(([brand,message])=>{
    const row = document.createElement('li');
    if (brand) {
      const title = document.createElement('strong');
      title.textContent = brand;
      row.append(title,' · ');
    }
    row.append(message);
    return row;
  }));
}

function renderFleet(fleet) {
  const signature = JSON.stringify(fleet);
  if (signature===fleetSignature) return;
  fleetSignature = signature;
  element('fleet').hidden = !fleet;
  if (!fleet) return;
  const {status,items} = fleet;
  const checked = status?.checked_at ? ' Sprawdzono: '+formatDate(status.checked_at)+'.' : '';
  element('fleet-status').textContent = (status?.failed
    ? 'Nie udało się odświeżyć BZP. Pokazujemy ostatnio pobrane ogłoszenia.'
    : !status?.checked_at ? 'Oczekiwanie na pierwsze pobranie z BZP.'
      : (items.length?'Przed ofertą sprawdź parametry, aktualny termin i wymagania zamawiającego.':'Brak ogłoszeń z przyszłym terminem wg BZP.'))+checked;
  element('fleet-items').replaceChildren(...items.map(item=>{
    const card = document.createElement('article');
    const title = document.createElement('h2');
    title.textContent = item.title;
    const meta = document.createElement('p');
    meta.textContent = [item.buyer,item.city,'Termin wg ogłoszenia: '+formatDate(item.deadline)].filter(Boolean).join(' · ');
    const link = document.createElement('a');
    link.href = 'https://ezamowienia.gov.pl/mo-client-board/bzp/notice-details/'+encodeURIComponent(item.notice_number);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Otwórz ogłoszenie BZP';
    card.append(title,meta,link);
    return card;
  }));
}

async function refreshResults() {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await api();
    element('refresh-error').textContent = '';
    if (initialLoad) {
      renderPanelTabs(navigation,data.role,'wiecej',panelRoute);
      if (data.role==='manager') renderManager(data);
      initialLoad = false;
    }
    renderScanStatuses(data);
    renderFleet(data.fleet);
    const results = data.role==='manager'?data.own:{brands:data.brands,items:data.items};
    const signature = JSON.stringify(results);
    if (signature===resultSignature) return;
    resultSignature = signature;
    if (data.role==='manager') renderOwnLeads(results);
    else {
      element('items').replaceChildren();
      renderSeller(results);
    }
  } catch(error) {
    element(initialLoad?'status':'refresh-error').textContent = error.message;
  } finally { refreshing = false; }
}

button.addEventListener('click',async ()=>{
  submitting = true;
  button.disabled = true;
  searchStatus.textContent = 'Zlecanie wyszukiwania…';
  try {
    const {queued} = await api({method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},
      '/api/social-leads/search?'+query);
    searchStatus.textContent = queued
      ? 'Dodano wyszukiwanie do kolejki.'
      : 'Marki były właśnie sprawdzane lub już czekają na wyszukiwanie.';
  } catch(error) { searchStatus.textContent = error.message; }
  finally {
    submitting = false;
    button.disabled = false;
    refreshResults();
  }
});

refreshResults();
setInterval(()=>{if (!document.hidden) refreshResults();},5000);
document.addEventListener('visibilitychange',()=>{if (!document.hidden) refreshResults();});
