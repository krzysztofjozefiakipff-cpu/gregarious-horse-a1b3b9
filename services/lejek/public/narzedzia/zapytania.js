const element = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const endpoint = '/api/social-leads?' + query;
element('back').href = '/daily.html?' + query + '#wiecej';

async function api(options,url=endpoint) {
  const response = await fetch(url,options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error||'Nie udało się połączyć z aplikacją.');
  return data;
}

function renderSeller({brands,items},status=element('status')) {
  const latest = brands.map(row=>row.checked_at).filter(Boolean).sort().at(-1);
  const results = items.length ? 'Zapytania z ostatnich 72 godzin.'
    : latest ? 'Brak zweryfikowanych zapytań z ostatnich 72 godzin.' : 'Oczekiwanie na pierwsze wyszukiwanie.';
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

function renderManager({team,own}) {
  renderOwnLeads(own);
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
      if (own) {
        const updated = await api();
        renderOwnLeads(updated.own);
      }
      element('status').textContent = 'Zapisano marki i frazy.';
    } catch(error) { element('status').textContent = error.message; }
    finally { button.disabled = false; select.disabled = false; }
  });
}

const button = element('search');
const searchStatus = element('search-status');
let refreshTimer;

function refreshResults() {
  api().then(data=>{
    if (data.role==='manager') return renderOwnLeads(data.own);
    element('items').replaceChildren();
    renderSeller(data);
  }).catch(()=>{});
}

button.addEventListener('click',async ()=>{
  button.disabled = true;
  searchStatus.textContent = 'Zlecanie wyszukiwania…';
  try {
    const {queued} = await api({method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},
      '/api/social-leads/search?'+query);
    searchStatus.textContent = queued
      ? 'Wyszukiwanie zlecone. Lista odświeża się automatycznie.'
      : 'Marki były właśnie sprawdzane lub już czekają na wyszukiwanie.';
    clearInterval(refreshTimer);
    refreshTimer = setInterval(refreshResults,10000);
    setTimeout(()=>{clearInterval(refreshTimer);button.disabled=false;searchStatus.textContent='';},60000);
  } catch(error) {
    searchStatus.textContent = error.message;
    button.disabled = false;
  }
});

api().then(data=>{
  if (data.role==='manager') renderManager(data);
  else renderSeller(data);
  button.disabled = query.has('podglad');
}).catch(error=>{element('status').textContent=error.message;});
