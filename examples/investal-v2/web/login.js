const f = document.getElementById('f');
f.onsubmit = async (e) => {
  e.preventDefault();
  const r = await fetch('/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swarm': '1' }, body: JSON.stringify(Object.fromEntries(new FormData(f))) });
  if (!r.ok) { document.getElementById('err').textContent = (await r.json()).error; return; }
  const next = new URLSearchParams(location.search).get('next');
  location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
};
