const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../web/engine.js');

const D = '2026-12-07'; // 週一
const ctx = (today, time) => ({ today: today || D, time: time || '12:00' });
const fresh = () => { const s = E.createInitialState(); E.rollover(s, ctx()); return s; };
const add = (s, c, p) => E.run(s, c, 'add_quest', Object.assign({ slot: 'morning', title: '早起喝水' }, p)).quest;

test('web/engine.js 和 apps-script/Engine.gs 內容一致', () => {
  const a = fs.readFileSync(path.join(__dirname, '../web/engine.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../apps-script/Engine.gs'), 'utf8');
  assert.strictEqual(a, b, '請跑 npm run sync');
});

test('任務流水號遞增，重複送出不會多一張', () => {
  const s = fresh();
  const q1 = add(s, ctx());
  const q2 = add(s, ctx(), { slot: 'evening', title: '重訓' });
  assert.strictEqual(q1.id, '#001');
  assert.strictEqual(q2.id, '#002');
  const again = E.run(s, ctx(), 'add_quest', { slot: 'morning', title: '早起喝水' });
  assert.strictEqual(again.duplicate, true);
  assert.strictEqual(s.quests.length, 2);
});

test('三種版本的獎勵：保底 5、一般 10、進階 20，沒寫心得也算', () => {
  const s = fresh();
  const a = add(s, ctx()), b = add(s, ctx(), { title: 'b' }), c = add(s, ctx(), { title: 'c' });
  assert.deepStrictEqual([
    E.run(s, ctx(), 'complete_quest', { id: a.id, tier: 'lazy' }).xp,
    E.run(s, ctx(), 'complete_quest', { id: b.id, tier: 'normal', note: '有寫字' }).xp,
    E.run(s, ctx(), 'complete_quest', { id: '3', tier: 'hard' }).xp
  ], [5, 10, 20]);
  assert.strictEqual(s.status.xp, 35);
  assert.strictEqual(s.status.coins, 35);
  assert.strictEqual(s.quests[1].user_note, '有寫字');
  assert.throws(() => E.run(s, ctx(), 'complete_quest', { id: a.id, tier: 'lazy' }), /已經結算過/);
});

test('連勝第 3 天起經驗值 2 倍，系統幣不加倍', () => {
  const s = fresh();
  let r;
  for (let i = 0; i < 3; i++) {
    const c = ctx(E.util.addDays(D, i));
    const q = add(s, c);
    r = E.run(s, c, 'complete_quest', { id: q.id, tier: 'normal' });
  }
  assert.strictEqual(r.streak, 3);
  assert.strictEqual(r.crit, true);
  assert.strictEqual(r.xp, 20);
  assert.strictEqual(r.coins, 10);
  assert.strictEqual(s.status.xp, 40);
});

test('升級與稱號', () => {
  const s = fresh();
  s.status.xp = 95;
  const q = add(s, ctx());
  const r = E.run(s, ctx(), 'complete_quest', { id: q.id, tier: 'normal' });
  assert.deepStrictEqual(r.level_up, { from: 1, to: 2, title: '台中拓荒者' });
  const v = E.view(s, ctx());
  assert.strictEqual(v.level.lv, 2);
  assert.strictEqual(v.level.next_xp, 250);
});

test('過期任務作廢不堆疊；整天 0 進度隔天出補考，系統幣清掉補考才入帳', () => {
  const s = fresh();
  const q = add(s, ctx());
  const d2 = ctx(E.util.addDays(D, 1));
  E.rollover(s, d2);
  assert.strictEqual(q.status, 'void');
  const makeup = s.quests.find((x) => x.slot === 'makeup');
  assert.ok(makeup && makeup.date === d2.today);
  assert.strictEqual(s.status.miss_streak, 1);
  assert.throws(() => E.run(s, d2, 'complete_quest', { id: q.id }), /過期/);

  const q2 = add(s, d2);
  const r = E.run(s, d2, 'complete_quest', { id: q2.id, tier: 'normal' });
  assert.strictEqual(r.coins_locked, true);
  assert.strictEqual(s.status.coins, 0);
  assert.strictEqual(E.view(s, d2).coins_pending, 10);
  const m = E.run(s, d2, 'complete_quest', { id: makeup.id, tier: 'hard' });
  assert.strictEqual(m.tier, 'lazy');
  assert.strictEqual(m.coins_released, 10);
  assert.strictEqual(s.status.coins, 15);
  assert.strictEqual(s.status.miss_streak, 0);
});

test('沒清補考，被鎖的系統幣隔天作廢；同一天換日只算一次', () => {
  const s = fresh();
  add(s, ctx());
  const d2 = ctx(E.util.addDays(D, 1));
  const q2 = add(s, d2);
  E.run(s, d2, 'complete_quest', { id: q2.id, tier: 'hard' });
  assert.strictEqual(s.status.coins_pending, 20);
  const d3 = ctx(E.util.addDays(D, 2));
  E.rollover(s, d3); E.rollover(s, d3);
  assert.strictEqual(s.status.coins_pending, 0);
  assert.strictEqual(s.status.coins, 0);
  assert.strictEqual(s.quests.filter((x) => x.slot === 'makeup').length, 1);
});

test('補考救連勝：只漏一天，隔天清掉補考連勝就接回去；沒清就歸零', () => {
  const build = () => {
    const s = fresh();
    for (let i = 0; i < 4; i++) {
      const c = ctx(E.util.addDays(D, i));
      E.run(s, c, 'complete_quest', { id: add(s, c).id, tier: 'normal' });
    }
    add(s, ctx(E.util.addDays(D, 4))); // 第 5 天有任務但沒做
    const d6 = ctx(E.util.addDays(D, 5));
    E.rollover(s, d6);
    return { s, d6 };
  };

  let { s, d6 } = build();
  let v = E.view(s, d6);
  assert.deepStrictEqual([v.streak, v.streak_hold, v.crit, v.makeup_open], [0, 4, false, true]);
  // 先做別的任務：連勝先從 1 算，還沒暴擊
  const other = E.run(s, d6, 'complete_quest', { id: add(s, d6).id, tier: 'normal' });
  assert.deepStrictEqual([other.streak, other.crit, other.xp], [1, false, 10]);
  // 清掉補考：接回 4 天，加上今天變 5 天
  const makeup = s.quests.find((x) => x.slot === 'makeup');
  const r = E.run(s, d6, 'complete_quest', { id: makeup.id });
  assert.deepStrictEqual([r.streak, r.streak_restored, r.crit, r.xp], [5, true, true, 10]);
  assert.strictEqual(E.view(s, d6).streak_hold, 0);

  ({ s, d6 } = build());
  const d7 = ctx(E.util.addDays(D, 6));
  E.rollover(s, d7); // 第 6 天整天沒清補考
  v = E.view(s, d7);
  assert.deepStrictEqual([v.streak, v.streak_hold], [0, 0]);
  const again = E.run(s, d7, 'complete_quest', { id: add(s, d7).id, tier: 'normal' });
  assert.strictEqual(again.streak, 1);
});

test('連漏 3 天進入暖身模式，完成一張就解除', () => {
  const s = fresh();
  for (let i = 0; i < 3; i++) add(s, ctx(E.util.addDays(D, i)));
  const d4 = ctx(E.util.addDays(D, 3));
  E.rollover(s, d4);
  assert.strictEqual(E.view(s, d4).warmup, true);
  const q = add(s, d4);
  E.run(s, d4, 'complete_quest', { id: q.id, tier: 'lazy' });
  assert.strictEqual(E.view(s, d4).warmup, false);
});

test('沒排任務的日子不算漏', () => {
  const s = fresh();
  const later = ctx(E.util.addDays(D, 5));
  E.rollover(s, later);
  assert.strictEqual(s.status.miss_streak, 0);
  assert.strictEqual(s.quests.length, 0);
});

test('床單：滿 14 天自動開支線、滿 21 天亮紅燈、完成後重新計算', () => {
  const s = fresh();
  assert.strictEqual(s.status.last_bedsheet_date, D);
  const d14 = ctx(E.util.addDays(D, 14));
  E.rollover(s, d14);
  const chore = s.quests.find((x) => x.slot === 'chore');
  assert.ok(chore && /床單/.test(chore.title));
  assert.strictEqual(E.view(s, d14).bedsheet.state, 'due');
  const d21 = ctx(E.util.addDays(D, 21));
  E.rollover(s, d21);
  assert.strictEqual(E.view(s, d21).bedsheet.state, 'overdue');
  const todayChore = s.quests.find((x) => x.slot === 'chore' && x.date === d21.today);
  E.run(s, d21, 'complete_quest', { id: todayChore.id, tier: 'normal' });
  assert.strictEqual(E.view(s, d21).bedsheet.state, 'ok');
});

test('晚間任務 18:30 前鎖住', () => {
  const s = fresh();
  add(s, ctx(), { slot: '晚間', title: '重訓' });
  assert.strictEqual(E.view(s, ctx(D, '18:29')).today_quests[0].locked, true);
  assert.strictEqual(E.view(s, ctx(D, '18:30')).today_quests[0].locked, false);
});

test('屬性：一三五晚間算體魄，可用 attr 指定', () => {
  const s = fresh();
  const a = add(s, ctx(), { slot: 'evening', title: '重訓' });
  const b = add(s, ctx(), { slot: 'explore', title: '副本' });
  const c = add(s, ctx(), { slot: 'morning', title: '聊天', attr: '連結' });
  E.run(s, ctx(), 'complete_quest', { id: a.id, tier: 'hard' });
  E.run(s, ctx(), 'complete_quest', { id: b.id, tier: 'normal' });
  E.run(s, ctx(), 'complete_quest', { id: c.id, tier: 'lazy' });
  assert.deepStrictEqual(E.view(s, ctx()).attrs, { body: 3, radius: 2, link: 1, order: 0 });
});

test('數據與週 Boss：週間只扣血，週日達標才算打倒', () => {
  const s = fresh();
  E.run(s, ctx(), 'set_week', { main_quest: '去 2 個新地點', boss_target: 20, boss_baseline: 30 });
  E.run(s, ctx(), 'log_metrics', { steps: '8,123', sleep_minutes: 450, workout_minutes: 55 });
  let v = E.view(s, ctx());
  assert.strictEqual(v.health.steps, 8123);
  assert.strictEqual(v.health.sleep_hours, 7.5);
  assert.strictEqual(v.week.workouts, 1);
  assert.strictEqual(v.boss.hp_pct, 100);

  const wed = ctx(E.util.addDays(D, 2));
  let r = E.run(s, wed, 'log_metrics', { screen_hours_week: 12 });
  assert.strictEqual(r.boss_defeated, false);

  const sun = ctx(E.util.addDays(D, 6));
  r = E.run(s, sun, 'log_metrics', { screen_hours_week: 25 });
  assert.strictEqual(E.view(s, sun).boss.hp_pct, 50);
  r = E.run(s, sun, 'log_metrics', { screen_hours_week: 19.5 });
  assert.strictEqual(r.boss_defeated, true);
  assert.strictEqual(s.status.xp, 50);
  assert.strictEqual(s.status.coins, 50);
  r = E.run(s, sun, 'log_metrics', { screen_hours_week: 19 });
  assert.strictEqual(r.boss_defeated, false, '不會重複領獎');

  const nextMon = ctx(E.util.addDays(D, 7));
  E.rollover(s, nextMon);
  v = E.view(s, nextMon);
  assert.strictEqual(v.boss.defeated, false);
  assert.strictEqual(v.boss.hp_pct, 100);
  assert.throws(() => E.run(s, nextMon, 'log_metrics', {}), /至少要帶一個數字/);
});

test('Hevy CSV：挑最常練的動作、暖身組不算、重複匯入不會多資料', () => {
  const csv = [
    '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"',
    '"推日","30 Nov 2026, 18:30","30 Nov 2026, 19:35","","Bench Press (Barbell)",,"",0,"warmup",100,5,,,',
    '"推日","30 Nov 2026, 18:30","30 Nov 2026, 19:35","","Bench Press (Barbell)",,"",1,"normal",60,8,,,',
    '"推日","30 Nov 2026, 18:30","30 Nov 2026, 19:35","","Bench Press (Barbell)",,"",2,"normal",62.5,6,,,',
    '"拉日","2 Dec 2026, 18:40","2 Dec 2026, 19:30","有逗號, 的備註","Seated Cable Row",,"",0,"normal",50,10,,,',
    '"拉日","2 Dec 2026, 18:40","2 Dec 2026, 19:30","","Bent Over Row (Barbell)",,"",0,"normal",70,10,,,',
    '"拉日","4 Dec 2026, 18:40","4 Dec 2026, 19:30","","Seated Cable Row",,"",0,"normal",52.5,10,,,',
    '"推日","4 Dec 2026, 18:40","4 Dec 2026, 19:30","","Incline Bench Press (Dumbbell)",,"",0,"normal",24,10,,,'
  ].join('\n');
  const parsed = E.parseHevyCsv(csv);
  assert.deepStrictEqual(parsed.lifts, { bench: 'Bench Press (Barbell)', row: 'Seated Cable Row' });
  assert.strictEqual(parsed.workouts, 3);

  const s = fresh();
  const r1 = E.run(s, ctx(), 'import_hevy_csv', { csv });
  assert.strictEqual(r1.days_changed, 3);
  const by = (d) => s.metrics.find((m) => m.date === d);
  assert.strictEqual(by('2026-11-30').bench_kg, 62.5);
  assert.strictEqual(by('2026-11-30').workout_minutes, 65);
  assert.strictEqual(by('2026-12-02').row_kg, 50);
  assert.strictEqual(by('2026-12-04').row_kg, 52.5);
  assert.strictEqual(by('2026-12-04').bench_kg, '');
  const r2 = E.run(s, ctx(), 'import_hevy_csv', { points: parsed.points });
  assert.strictEqual(r2.days_changed, 0);
  assert.strictEqual(s.metrics.length, 3);
  assert.throws(() => E.run(s, ctx(), 'import_hevy_csv', { csv: 'a,b\n1,2' }), /不像 Hevy/);
});

test('方法庫與商店', () => {
  const s = fresh();
  const n = s.library.length;
  E.run(s, ctx(), 'add_method', { category: '睡眠', title: '睡前不滑手機', how: '手機放客廳充電' });
  const up = E.run(s, ctx(), 'add_method', { title: '睡前不滑手機', how: '手機放書桌充電', source: 'GPT' });
  assert.strictEqual(up.updated, true);
  assert.strictEqual(s.library.length, n + 1);

  assert.throws(() => E.run(s, ctx(), 'redeem_reward', { id: 'R01' }), /還差 100 枚/);
  s.status.coins = 130;
  const r = E.run(s, ctx(), 'redeem_reward', { id: 'R01' });
  assert.strictEqual(r.coins_left, 30);
  assert.strictEqual(s.shop[0].redeemed_count, 1);
  assert.strictEqual(s.shop[0].last_redeemed, D);
  const added = E.run(s, ctx(), 'add_reward', { item: '按摩', cost: 30 });
  assert.strictEqual(added.reward.id, 'R03');
  E.run(s, ctx(), 'redeem_reward', { id: '按摩' });
  assert.strictEqual(s.status.coins, 0);
});

test('手動寫進表的任務（沒編號、中文時段、斜線日期）會被整理好', () => {
  const s = fresh();
  s.quests.push({ id: '', date: '2026/12/7', slot: '晚間', title: 'Gemini 寫的任務', normal: 'a', hard: 'b', lazy: 'c', status: '' });
  s.quests.push({ title: '' });
  E.normalize(s);
  assert.strictEqual(s.quests.length, 1);
  assert.deepStrictEqual([s.quests[0].id, s.quests[0].date, s.quests[0].slot, s.quests[0].status], ['#001', D, 'evening', 'open']);
  assert.strictEqual(s._new.length, 1);
});

test('試玩資料可以正常產生畫面', () => {
  const c = ctx('2026-12-06', '20:00');
  const s = E.createDemoState(c);
  E.rollover(s, c);
  const v = E.view(s, c);
  assert.strictEqual(v.level.lv, 2);
  assert.ok(v.today_quests.length >= 3);
  assert.strictEqual(v.bedsheet.state, 'overdue');
  assert.ok(v.boss.hp_pct > 0 && v.boss.hp_pct < 100);
});

test('備用題庫：有隨機性、避開最近做過的，週末才出北屯副本', () => {
  const titles = new Set();
  for (let i = 0; i < 30; i++) {
    const s = fresh();
    const r = E.run(s, ctx(D, '08:00'), 'generate_quests', {});
    assert.deepStrictEqual(r.slots, ['morning']);
    titles.add(r.quests[0].title);
  }
  assert.ok(titles.size >= 3, '30 次至少抽到 3 種');

  const s = fresh();
  const sat = E.util.addDays(D, 5);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const c = { today: E.util.addDays(sat, i * 7), time: '19:00', rand: () => 0 };
    const r = E.run(s, c, 'generate_quests', {});
    assert.deepStrictEqual(r.slots, ['morning', 'evening', 'explore']);
    seen.push(r.quests[2].title);
  }
  // rand 固定為 0 也不會連續抽到同一張（最近 7 天做過的會跳過）
  assert.notStrictEqual(seen[0], seen[1]);
});

test('給 AI 的資料不含照片與座標；AI 回的格式歪掉也救得回來', () => {
  const c = ctx('2026-12-06', '20:00');
  const s = E.createDemoState(c);
  E.rollover(s, c);
  E.run(s, c, 'add_collect', { photo: 'data:image/jpeg;base64,SECRETPHOTO', note: '測試', lat: 24.123456, lng: 120.654321 });
  const p = E.questPrompt(s, c, ['morning', 'explore'], '找一個有水的地方');
  assert.ok(p.user.includes('找一個有水的地方') && p.user.includes('explore（北屯副本'));
  assert.ok(!p.user.includes('SECRETPHOTO') && !p.user.includes('24.123'));
  assert.ok(E.reviewPrompt(s, c, 'weekly').user.includes('這一週的總結'));

  assert.deepStrictEqual(E.parseAiJson('好的：\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepStrictEqual(E.parseAiJson('前言 {"quests":[{"slot":"morning"}]} 後記'), { quests: [{ slot: 'morning' }] });
  assert.strictEqual(E.parseAiJson('完全不是'), null);
  assert.strictEqual(E.weatherLabel(63), '下雨');
  assert.strictEqual(E.weatherLabel('abc'), '');
});

test('相似度：幾乎一樣的標題算太像，不同的不算；重訓日晚間不檢查；被換掉的不算漏', () => {
  assert.ok(E.similarity('去巷口看那棵老榕樹', '去巷口看老榕樹') >= 0.6);
  assert.ok(E.similarity('北屯副本：走一條沒走過的路', '走一條沒走過的路') === 1);
  assert.ok(E.similarity('早起喝水曬太陽', '喝水後到陽台曬太陽') < 0.6);
  assert.ok(E.similarity('早起喝水曬太陽', '傳訊息約一個人') < 0.2);

  const s = fresh(); // 週一
  const a = add(s, ctx(), { slot: 'evening', title: '重訓：照 Hevy 課表練' });
  E.run(s, ctx(), 'complete_quest', { id: a.id, tier: 'normal' });
  const wed = ctx(E.util.addDays(D, 2), '19:00');
  assert.deepStrictEqual(E.similarDrafts(s, wed, [{ slot: 'evening', title: '重訓：照 Hevy 課表練' }]), []);
  const thu = ctx(E.util.addDays(D, 3), '19:00');
  assert.strictEqual(E.similarDrafts(s, thu, [{ slot: 'evening', title: '重訓：照 Hevy 課表練' }]).length, 1);

  const q = add(s, thu, { slot: 'morning', title: '一張不想做的任務' });
  E.run(s, thu, 'reroll_quest', { id: q.id });
  const stats = E.periodStats(s, D, thu.today);
  assert.deepStrictEqual([stats.quests_given, stats.quests_done, stats.missed_by_slot.morning], [2, 1, 0]);
});
