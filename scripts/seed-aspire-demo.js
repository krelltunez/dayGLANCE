// Aspire demo data (#1686). Paste into the browser console with dayGLANCE open.
// It ADDS to what is there (every id starts with "aspire-demo-"), turns on
// Goals & Projects, Aspire and JOBO on this device, and reloads. Run again,
// it replaces the demo rows it added before.
//
// The levels as they are meant: a wish is why, a goal is an outcome with a
// date, a project is a stage of it, and a task is a thing to do. "Finish the
// first draft" is a project under "Publish my first book", not a goal.
(async () => {
  const P = 'aspire-demo-';
  const now = new Date().toISOString();
  const pad = (n) => String(n).padStart(2, '0');
  const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const inYears = (y, m) => { const d = new Date(); d.setFullYear(d.getFullYear() + y, d.getMonth() + m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; };
  const read = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) ?? empty; } catch { return empty; } };
  const mine = (id) => String(id).startsWith(P) || String(id).startsWith('do:' + P);
  const add = (key, rows) => { localStorage.setItem(key, JSON.stringify([...read(key, []).filter((r) => !mine(r.id)), ...rows])); };

  // Wishes and mottos, after any the notebook already holds.
  const wishes = read('day-planner-wishes', {});
  for (const id of Object.keys(wishes)) if (mine(id)) delete wishes[id];
  let order = Math.max(0, ...Object.values(wishes).map((w) => w.order || 0));
  const line = (id, kind, text) => { wishes[P + id] = { id: P + id, kind, text, order: ++order, createdAt: now, updatedAt: now }; };
  line('w1', 'wish', 'Become a published author');
  line('w2', 'wish', 'Be strong enough to hike hut to hut through the Dolomites with my children when I am sixty');
  line('w3', 'wish', 'Speak Italian');
  line('m1', 'motto', 'Done beats perfect');
  localStorage.setItem('day-planner-wishes', JSON.stringify(wishes));

  const goal = (id, title, color, extra) => ({ id: P + id, title, status: 'active', color, createdAt: now, updatedAt: now, ...extra });
  add('day-planner-goals', [
    goal('book', 'Publish my first book', 'bg-emerald-500', { wishId: P + 'w1', targetDate: inYears(2, 3) }),
    goal('fit', 'Run a half marathon', 'bg-orange-500', { wishId: P + 'w2', targetDate: inYears(0, 9) }),
    goal('walk', 'Walk the whole Alta Via 1', 'bg-orange-500', { wishId: P + 'w2', targetDate: inYears(7, 6) }),
    goal('sail', 'Learn to sail', 'bg-pink-500', {}),   // no wish, no target date
  ]);
  // Projects: the stages of a goal.
  const project = (id, title, goalId, extra) => ({ id: P + id, title, goalId: P + goalId, status: 'active', createdAt: now, updatedAt: now, ...extra });
  add('day-planner-projects', [
    project('p1', 'Plan the book', 'book', { status: 'completed' }),
    project('p2', 'Finish the first draft', 'book', { targetDate: inYears(0, 5) }),
    project('p3', 'Revise with an editor', 'book'),
    project('p4', 'Find an agent', 'book'),
    project('p5', 'Couch to 10K', 'fit'),
    project('p6', 'Weekend hikes with a full pack', 'walk'),
  ]);

  // Tasks: things to do, in a project (and one in none), dated three days back.
  const task = (id, title, projectId) => ({ id: P + id, title, ...(projectId ? { projectId: P + projectId } : {}), date: day(3), startTime: '09:00', duration: 60, completed: true, lastModified: now });
  add('day-planner-tasks', [
    task('t1', 'Write 500 words', 'p2'), task('t2', 'Outline the chapters', 'p1'),
    task('t3', 'Draft the query letter', 'p4'), task('t4', 'Run intervals', 'p5'), task('t5', 'Sort the garage'),
    task('t6', 'Hike the ridge loop', 'p6'),
  ]);

  // JOBO Do records: measured time on those tasks.
  const rec = (n, t, back, start, end) => ({
    id: `do:${P}${n}`, taskId: P + t, timing: 'timed', date: day(back), startTime: start, endDate: day(back), endTime: end,
    title: t, planSnapshot: null, source: 'manual', progress: 'completed', createdAt: now, updatedAt: now, observedAt: now, deleted: false,
  });
  const records = [
    rec(1, 't1', 12, '09:00', '13:00'), rec(2, 't1', 9, '09:00', '11:00'), rec(3, 't1', 4, '07:30', '09:00'),
    rec(4, 't2', 10, '14:00', '15:00'), rec(5, 't3', 6, '09:00', '10:30'), rec(6, 't4', 5, '07:00', '07:30'),
    rec(7, 't4', 2, '07:00', '07:45'), rec(8, 't5', 3, '12:00', '12:45'),   // no project: "outside these goals"
    rec(9, 't3', 75, '09:00', '17:00'),                                    // ~11 weeks back: "This year" only
    rec(10, 't6', 8, '08:00', '12:00'),
  ];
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
    get.onsuccess = () => {
      const held = Array.isArray(get.result) ? get.result : [];
      store.put([...held.filter((r) => !mine(r.id)), ...records], 'records');
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();

  for (const key of ['day-planner-goals-projects-enabled', 'day-planner-aspire-enabled', 'day-planner-jobo-enabled']) localStorage.setItem(key, 'true');
  localStorage.setItem('day-planner-goals-view-mode', 'aspire');
  location.reload();
})();
