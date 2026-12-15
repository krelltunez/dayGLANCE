// dayGLANCE Demo Seed Data, Japanese
// The Japanese store screenshots' data: the same persona and the same day as
// seed-demo-data.js (a solo indie developer working from home), written in
// Japanese, plus a month of work around today so the month views are full.
// Tags are Japanese too (#仕事, #健康 ...), and the frames' tag affinities
// follow them. Paste into the browser console, or let
// gen-appstore-screenshots.mjs evaluate it; seed-backup-ja.mjs wraps the same
// data as a backup file to restore on a device.

(() => {
  const TODAY = new Date();
  const TOMORROW = new Date(TODAY);
  TOMORROW.setDate(TOMORROW.getDate() + 1);

  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const today = fmt(TODAY);
  const tomorrow = fmt(TOMORROW);
  const now = new Date().toISOString();

  let idCounter = 0;
  const uid = () => `demo-${Date.now()}-${++idCounter}`;

  // ── Areas ────────────────────────────────────────────────────────────
  const areaAppDev = { id: uid(), name: 'アプリ開発', color: 'bg-indigo-500', order: 0, createdAt: now, updatedAt: now };
  const areas = [areaAppDev];

  // ── Goals ────────────────────────────────────────────────────────────
  const goalLaunch = {
    id: uid(),
    title: 'クライアント向けSaaS v2.0をリリース',
    description: '課金・認証・APIのマイルストーンを本番に出し、クライアントに引き渡す。',
    status: 'active', color: 'bg-blue-500', areaId: areaAppDev.id, targetDate: '2026-06-30',
    createdAt: now, updatedAt: now,
  };
  const goalBrand = {
    id: uid(),
    title: '個人開発者としての発信を強化',
    description: '記事・登壇・デモを通じて、プロダクト志向の個人開発者として信頼を築く。',
    status: 'active', color: 'bg-purple-500', areaId: areaAppDev.id, targetDate: '2026-12-31',
    createdAt: now, updatedAt: now,
  };
  const goals = [goalLaunch, goalBrand];

  // ── Projects ──────────────────────────────────────────────────────────
  const project = (title, description, goalId) => ({ id: uid(), title, description, status: 'active', goalId, createdAt: now, updatedAt: now });
  const projBilling = project('課金機能の実装', 'サブスクリプションのライフサイクルを、Stripeのwebhookで処理する。', goalLaunch.id);
  const projApiDocs = project('APIドキュメント', '/usersと/projectsのOpenAPI仕様と、開発者向けガイド。', goalLaunch.id);
  const projAuth = project('認証のリファクタリング', 'トークン検証を共通ミドルウェアに切り出し、PR #247を完了する。', goalLaunch.id);
  const projPortfolio = project('ポートフォリオの刷新', '2026年の実績にあわせて、事例・スクリーンショット・文章を更新する。', goalBrand.id);
  const projBlog = project('技術ブログ', '学んでいること・作っているものについて、短い技術記事を書く。', goalBrand.id);
  const projects = [projBilling, projApiDocs, projAuth, projPortfolio, projBlog];

  // ── GTD Frames ───────────────────────────────────────────────────────
  const frame = (label, start, end, color, tagAffinity, energyLevel) => ({
    id: uid(), label, days: [TODAY.getDay()], start, end, color, tagAffinity, energyLevel,
    bufferMinutes: 5, enabled: true, exceptions: {}, lastModified: now,
  });
  const gtdFrames = [
    frame('休憩', '12:30', '13:30', 'bg-green-200', ['健康'], 'low'),
    frame('集中タイム', '14:00', '16:00', 'bg-indigo-200', ['仕事'], 'high'),
  ];

  // ── Tasks ─────────────────────────────────────────────────────────────
  const sub = (titles, done = []) => titles.map((title, i) => ({ id: uid(), title, completed: !!done[i] }));
  const task = (date, startTime, duration, title, color, priority, extra = {}) => ({
    id: uid(), title, date, startTime, duration, completed: false, priority, color,
    notes: '', subtasks: [], lastModified: now, ...extra,
  });
  const done = { completed: true, completedAt: today };

  const tasks = [
    task(today, '08:00', 30, '朝のルーティンとコーヒー #健康', 'bg-green-500', 0, done),
    task(today, '08:30', 60, 'プルリクエストのレビュー #仕事', 'bg-blue-500', 2, {
      ...done,
      notes: '認証リファクタリングのPRを重点的に。佐藤さんから再確認を頼まれている。',
      projectId: projAuth.id,
      subtasks: sub(['認証リファクタリングのPR（#247）', 'CIパイプライン修正のPR（#251）', '依存パッケージ更新のPR（#253）'], [1, 1, 0]),
    }),
    task(today, '10:00', 45, 'クライアントとの定例 #仕事', 'bg-orange-500', 1, {
      ...done, notes: '議題：スプリントのデモ、第2四半期のスケジュール、課金についての質問。',
    }),
    task(today, '11:00', 90, 'APIドキュメントを書く #仕事', 'bg-indigo-500', 2, {
      notes: '/usersと/projectsのエンドポイント。OpenAPIのテンプレートを使う。',
      projectId: projApiDocs.id,
      subtasks: sub(['/usersのエンドポイントを記述', '/projectsのエンドポイントを記述', 'リクエストとレスポンスの例を追加']),
    }),
    task(today, '12:30', 60, '昼食と散歩 #健康', 'bg-teal-500', 0),
    task(today, '14:00', 90, '集中作業：課金機能の実装 #仕事', 'bg-red-500', 3, {
      notes: 'サブスクリプション変更のwebhook処理。APIドキュメントが終わるまで着手できない。',
      projectId: projBilling.id,
      subtasks: sub(['webhookのエンドポイントを用意', 'subscription.updatedを処理', '結合テストを書く']),
    }),
    task(today, '16:00', 30, 'コミュニティのDiscordに返信 #事務', 'bg-purple-500', 1),
    task(today, '17:00', 30, '1日の振り返りと明日の計画 #事務', 'bg-yellow-500', 0, {
      notes: '終わったものにチェックを入れ、残りは明日に回す。',
    }),
  ];

  const tomorrowTasks = [
    task(tomorrow, '09:00', 90, '課金機能の実装を仕上げる #仕事', 'bg-red-500', 3, {
      notes: '今日終わらなければ続きから。', projectId: projBilling.id,
    }),
    task(tomorrow, '11:00', 30, 'デザイナーとの週次1on1 #仕事', 'bg-orange-500', 1, { notes: '新しいダッシュボードのモックを確認。' }),
    task(tomorrow, '12:30', 45, '買い出し #個人', 'bg-green-500', 0),
    task(tomorrow, '14:00', 60, '認証ミドルウェアのリファクタリング #仕事', 'bg-blue-500', 2, {
      notes: 'トークン検証を共通のユーティリティに切り出す。', projectId: projAuth.id,
    }),
    task(tomorrow, '17:00', 45, '技術書を1章読む #学習', 'bg-purple-500', 0),
  ];

  // ── A month of work around today, for the month views ────────────────
  // Every other day of the month gets a believable weekday or weekend, in the
  // same colours the day itself uses; days before today are done.
  const WEEKDAY = [
    ['09:00', 60, 'メールとSlackの確認 #事務', 'bg-yellow-500', 0],
    ['10:00', 90, 'APIの実装 #仕事', 'bg-indigo-500', 2],
    ['10:00', 60, 'コードレビュー #仕事', 'bg-blue-500', 2],
    ['11:30', 30, 'クライアントとの打ち合わせ #仕事', 'bg-orange-500', 1],
    ['12:30', 60, '昼食と散歩 #健康', 'bg-teal-500', 0],
    ['14:00', 120, '集中作業 #仕事', 'bg-red-500', 3],
    ['14:00', 90, 'テストを書く #仕事', 'bg-blue-500', 2],
    ['16:30', 60, 'ブログ記事の執筆 #執筆', 'bg-purple-500', 1],
    ['17:30', 30, '1日の振り返り #事務', 'bg-green-500', 0],
  ];
  const WEEKEND = [
    ['10:00', 60, 'ジョギング #健康', 'bg-green-500', 0],
    ['13:00', 90, '個人開発 #個人', 'bg-purple-500', 1],
  ];
  const monthTasks = [];
  {
    const y = TODAY.getFullYear(), m = TODAY.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let d = 1; d <= last; d++) {
      const date = new Date(y, m, d);
      const key = fmt(date);
      if (key === today || key === tomorrow) continue;
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      const pool = weekend ? WEEKEND.slice(0, 1 + Math.floor(rnd() * 2)) : WEEKDAY.filter(() => rnd() < 0.62);
      const past = date < TODAY;
      for (const [startTime, duration, title, color, priority] of pool) {
        monthTasks.push(task(key, startTime, duration, title, color, priority,
          past ? { completed: true, completedAt: key } : {}));
      }
    }
  }

  // ── Inbox (unscheduled) tasks ────────────────────────────────────────
  const inbox = (duration, title, color, priority, extra = {}) =>
    task(null, '00:00', duration, title, color, priority, extra);
  const unscheduled = [
    inbox(30, 'バックアップ方法を検討する #事務', 'bg-teal-500', 1, { notes: 'セルフホストかマネージドか。料金も比較する。' }),
    inbox(15, '税理士さんのメールに返信 #事務', 'bg-orange-500', 2, { notes: '第1四半期の請求書の内訳を、3月25日までに送る。' }),
    inbox(45, 'ポートフォリオのスクリーンショットを更新', 'bg-blue-500', 0, { projectId: projPortfolio.id }),
    inbox(10, 'READMEのリンク切れを直す #仕事', 'bg-purple-500', 1, { notes: 'GitHubのissueで報告があった。' }),
    inbox(30, 'Node 22 LTSへの更新を検討', 'bg-indigo-500', 0),
    inbox(60, '/usersにレート制限を追加 #仕事', 'bg-indigo-500', 2, {
      notes: 'APIキーごとに毎分100リクエストまで。OpenAPI仕様にも書く。', projectId: projApiDocs.id,
    }),
    inbox(45, '解約webhookの処理 #仕事', 'bg-red-500', 2, {
      notes: '無料プランに切り替えて、解約のメールを送る。', projectId: projBilling.id,
    }),
    inbox(60, '認証リファクタリングの記事を下書き #執筆', 'bg-yellow-500', 1, {
      notes: '何が問題で、何を直したか。共通ミドルウェアがなぜ大事か。',
      projectId: projBlog.id,
      subtasks: sub(['見出しを決める', '初稿を書く', 'ブログに公開']),
    }),
    inbox(90, 'AstroとNetlifyでブログを開設 #仕事', 'bg-yellow-500', 2, {
      notes: 'Astroの最小構成のテンプレートを使う。独自ドメインは取得済み。', projectId: projBlog.id,
    }),
    inbox(90, 'SaaS案件の事例紹介を書く #仕事', 'bg-purple-500', 1, {
      notes: '課題・アプローチ・成果。v2のリリース後にポートフォリオに載せる。',
      projectId: projPortfolio.id,
      subtasks: sub(['課題とアプローチを書く', '数値と成果をまとめる', 'Figmaでレイアウトを作る']),
    }),
  ];

  const recurringTasks = [];

  // ── Routines ─────────────────────────────────────────────────────────
  const routine = (name) => ({ id: uid(), name, lastModified: now });
  const rStandup = routine('朝会メモ');
  const rWeekPlan = routine('週の計画と優先順位づけ');
  const rEmailClear = routine('メールとDiscordの未読整理');
  const rBilling = routine('請求とお金の確認');
  const rTriage = routine('GitHubのissueとPRの整理');
  const rRetro = routine('週の振り返り');
  const rMealPrep = routine('1週間分の作り置き');
  const rWeekAhead = routine('来週の計画');
  const routineDefinitions = {
    everyday: [rStandup], monday: [rWeekPlan], tuesday: [rEmailClear], wednesday: [rBilling],
    thursday: [rTriage], friday: [rRetro], saturday: [rMealPrep], sunday: [rWeekAhead],
  };
  const todayRoutines = [
    { id: rStandup.id, name: rStandup.name, bucket: 'everyday', startTime: '09:30', duration: 15, isAllDay: false, completed: true, lastModified: now },
    { id: rEmailClear.id, name: rEmailClear.name, bucket: 'tuesday', startTime: '15:30', duration: 15, isAllDay: false, completed: false, lastModified: now },
  ];

  // ── Habits ───────────────────────────────────────────────────────────
  const habit = (id, name, icon, color, description, target) => ({
    id, name, icon, color, description, frequency: 'daily', type: 'doMore', target, source: 'user',
    createdAt: '2026-01-01T08:00:00.000Z', archived: false,
  });
  const habits = [
    habit('1710000000001', '運動', 'Dumbbell', 'green', '30分体を動かす（ラン、ヨガ、筋トレ）', 1),
    habit('1710000000002', '読書', 'BookOpen', 'purple', '20ページ以上', 1),
    habit('1710000000003', '水を飲む', 'Droplets', 'cyan', '1日8杯', 8),
    habit('1710000000004', '歩数', 'Footprints', 'orange', '1万歩', 10),
  ];
  const habitLogs = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(TODAY);
    d.setDate(d.getDate() - i);
    habitLogs[fmt(d)] = {
      '1710000000001': i === 2 ? 0 : 1,
      '1710000000002': i === 0 || i === 1 || i === 3 || i === 5 ? 1 : 0,
      '1710000000003': [5, 8, 6, 8, 4, 7, 6][i],
      '1710000000004': [6, 10, 7, 9, 5, 8, 7][i],
    };
  }

  // ── Daily notes ──────────────────────────────────────────────────────
  const dailyNotes = {
    [today]: {
      text: '幸先のいいスタート。クライアントとの打ち合わせの前に、たまっていたPRのレビューを片づけた。昨日よく歩いたので体調もいい。今日の目標は、APIドキュメントを仕上げて、午後の課金機能の作業に入れるようにすること。',
      lastModified: now,
    },
  };

  // ── Write everything to localStorage ─────────────────────────────────
  const allTasks = [...monthTasks, ...tasks, ...tomorrowTasks];
  localStorage.setItem('day-planner-tasks', JSON.stringify(allTasks));
  localStorage.setItem('day-planner-unscheduled', JSON.stringify(unscheduled));
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify(recurringTasks));
  localStorage.setItem('day-planner-habits', JSON.stringify(habits));
  localStorage.setItem('day-planner-habits-enabled', JSON.stringify(true));
  localStorage.setItem('day-planner-habit-logs', JSON.stringify(habitLogs));
  localStorage.setItem('day-planner-daily-notes', JSON.stringify(dailyNotes));
  localStorage.setItem('day-planner-recycle-bin', JSON.stringify([]));
  localStorage.setItem('day-planner-deleted-task-ids', JSON.stringify({}));
  localStorage.setItem('day-planner-areas', JSON.stringify(areas));
  localStorage.setItem('day-planner-goals', JSON.stringify(goals));
  localStorage.setItem('day-planner-projects', JSON.stringify(projects));
  localStorage.setItem('day-planner-goals-projects-enabled', JSON.stringify(true));
  localStorage.setItem('day-planner-gtd-frames', JSON.stringify(gtdFrames));
  localStorage.setItem('day-planner-routine-definitions', JSON.stringify(routineDefinitions));
  localStorage.setItem('day-planner-today-routines', JSON.stringify(todayRoutines));
  localStorage.setItem('day-planner-routines-date', today);
  localStorage.setItem('day-planner-routines-enabled', JSON.stringify(true));
  localStorage.setItem('day-planner-day-view-mode', JSON.stringify('rolling-24'));
  localStorage.setItem('day-planner-week-view-mode', JSON.stringify('rolling'));
  localStorage.setItem('day-planner-week-timeline-start-hour', JSON.stringify(7));

  console.log('Seed data loaded — refresh the page');
})();
