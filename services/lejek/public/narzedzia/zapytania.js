const element = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const endpoint = '/api/social-leads?' + query;
element('back').href = '/daily.html?' + query + '#wiecej';

async function api(options) {
  const response = await fetch(endpoint,options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error||'Nie udało się połączyć z aplikacją.');
  return data;
}

function renderSeller({brands,items},status=element('status')) {
  status.textContent = brands.length
    ? `Marki: ${brands.map(row=>row.brand).join(', ')}. ${items.length ? 'Zapytania z ostatnich 72 godzin.' : 'Brak zweryfikowanych zapytań z ostatnich 72 godzin.'}`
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
    link.textContent = 'Otwórz oryginalny post';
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
  const form = element('assignment');
  for (const person of team) select.add(new Option([person.name,person.salon].join(' · '),person.id));
  const selected = () => team.find(person=>String(person.id)===select.value);
  const update = () => { input.value = selected().brands.join(', '); };
  select.addEventListener('change',update);
  update();
  form.hidden = false;
  const button = form.querySelector('button');
  button.disabled = query.has('podglad');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const person = selected();
    const brands = input.value.split(',').map(brand=>brand.trim()).filter(Boolean);
    button.disabled = true;
    select.disabled = true;
    try {
      await api({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({person:person.id,brands})});
      person.brands = [...new Set(brands.map(brand=>brand.toUpperCase()))];
      update();
      if (own) {
        const updated = await api();
        renderOwnLeads(updated.own);
      }
      element('status').textContent = 'Zapisano marki. Nowe zapytania pojawią się po automatycznym wyszukiwaniu.';
    } catch(error) { element('status').textContent = error.message; }
    finally { button.disabled = false; select.disabled = false; }
  });
}

api().then(data=>data.role==='manager'?renderManager(data):renderSeller(data))
  .catch(error=>{element('status').textContent=error.message;});
