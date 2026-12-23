// Takes the Aspire demo data out again (everything whose id starts with
// "aspire-demo-") and reloads. The three switches are left as they are.
(async () => {
  const P = 'aspire-demo-';
  const mine = (id) => String(id).startsWith(P) || String(id).startsWith('do:' + P);
  for (const key of ['day-planner-goals', 'day-planner-projects', 'day-planner-tasks']) {
    try { localStorage.setItem(key, JSON.stringify((JSON.parse(localStorage.getItem(key)) || []).filter((r) => !mine(r.id)))); } catch { /* left as it is */ }
  }
  try {
    const wishes = JSON.parse(localStorage.getItem('day-planner-wishes')) || {};
    for (const id of Object.keys(wishes)) if (mine(id)) delete wishes[id];
    localStorage.setItem('day-planner-wishes', JSON.stringify(wishes));
  } catch { /* left as it is */ }
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('dayglance-jobo', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const get = store.get('records');
    get.onsuccess = () => { if (Array.isArray(get.result)) store.put(get.result.filter((r) => !mine(r.id)), 'records'); };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  location.reload();
})();
