// ポケモンGO情報取得スクリプト（依存なし / Node 18+）
// みんポケRSS（全体＋イベント＋レイドカテゴリ）と公式ニュースを取得し、
// 見出し・日付・時刻・短いラベル・リンクだけを data.json に書く。本文の転載はしない。
// 取得失敗したソースは前回データを残し、status に記録する。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = existsSync(join(SCRIPT_DIR, 'data.json')) ? SCRIPT_DIR : join(SCRIPT_DIR, '..');
const OUT = join(ROOT, 'data.json');
const UA = 'pogo-today-info/1.0 (personal LINE group info page; links back to sources)';

const JST = 9 * 3600e3;
function jstNow() { return new Date(Date.now() + JST); } // UTCフィールドがJST壁時計になる
function isoJST(y, mo, d, h = 0, mi = 0) {
  const p = (n) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:00+09:00`;
}
// 年の推定: 基準日（JST今日）から見て最も近い年を選ぶ（12月に1月の日付→翌年）
function inferYear(month, day, ref) {
  let y = ref.getUTCFullYear();
  const cand = Date.UTC(y, month - 1, day);
  const refT = Date.UTC(y, ref.getUTCMonth(), ref.getUTCDate());
  if (cand < refT - 180 * 86400e3) y += 1;
  if (cand > refT + 180 * 86400e3) y -= 1;
  return y;
}
const validMD = (m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31;

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return await res.text();
}
const unescapeHtml = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .trim();
const stripTags = (s) => unescapeHtml(s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const normNum = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

// 見出しから日付・時刻を抽出する。抽出できなければ null（架空の日付は作らない）
// pubRef: 記事公開日時（JST壁時計のDate）。「今日18時」「明日14時」の解決に使う
function extractDates(title, ref, pubRef) {
  const t = normNum(title);
  let start = null, end = null;
  // 【12/30 20時まで】 / 12月30日（水）20:00まで / 12/30 3時から
  let m = t.match(/(\d{1,2})[\/月](\d{1,2})日?\s*(?:[（(][日月火水木金土][）)])?\s*(\d{1,2})(?::(\d{2})|時)(?:(\d{2})分)?\s*(まで|から)/);
  if (m && validMD(+m[1], +m[2])) {
    const iso = isoJST(inferYear(+m[1], +m[2], ref), +m[1], +m[2], +m[3], +(m[4] || m[5] || 0));
    if (m[6] === 'まで') end = iso; else start = iso;
    return { start, end };
  }
  // 12/29〜1/4 / 12月29日〜1月4日
  m = t.match(/(\d{1,2})[\/月](\d{1,2})日?\s*[〜~～\-–]\s*(?:(\d{1,2})[\/月])?(\d{1,2})日?/);
  if (m && validMD(+m[1], +m[2])) {
    const sm = +m[1], sd = +m[2], em = m[3] ? +m[3] : sm, ed = +m[4];
    if (validMD(em, ed)) {
      start = isoJST(inferYear(sm, sd, ref), sm, sd);
      let ey = inferYear(em, ed, ref);
      if (Date.parse(isoJST(ey, em, ed)) < Date.parse(start)) ey += 1;
      end = isoJST(ey, em, ed, 23, 59);
    }
  }
  // 1/2は / 12月30日（水） / 1/19から / 【12/30】
  if (!start && !end) {
    m = t.match(/(\d{1,2})[\/月](\d{1,2})日?(?:\s*[（(][日月火水木金土][）)])?\s*(?:は|から|に|の|〜|~|まで|】)/);
    if (m && validMD(+m[1], +m[2])) {
      start = isoJST(inferYear(+m[1], +m[2], ref), +m[1], +m[2]);
    }
  }
  // 【今日18時】/【明日14時】/ 今日10時から（公開日基準）
  if (!start && !end && pubRef) {
    m = t.match(/(今日|本日|明日)[^。]{0,30}?(\d{1,2})(?::(\d{2})|時)\s*[〜~～]\s*(\d{1,2})(?::(\d{2})|時)/)
      || t.match(/(今日|本日|明日)\s*(\d{1,2})(?::(\d{2})|時)/);
    if (m) {
      const d = new Date(Date.UTC(pubRef.getUTCFullYear(), pubRef.getUTCMonth(), pubRef.getUTCDate() + (m[1] === '明日' ? 1 : 0)));
      start = isoJST(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), +m[2], +(m[3] || 0));
      if (m[4]) end = isoJST(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), +m[4], +(m[5] || 0));
    }
  }
  // 時刻: 14時〜17時 / 18:00〜19:00 / 20時まで / 21時までに
  const tm = t.match(/(\d{1,2})(?::(\d{2})|時)\s*[〜~～\-–]\s*(\d{1,2})(?::(\d{2})|時)/);
  const until = t.match(/(\d{1,2})(?::(\d{2})|時)(?:(\d{2})分)?\s*まで/);
  if (start && tm) {
    const d = start.slice(0, 10).split('-').map(Number);
    start = isoJST(d[0], d[1], d[2], +tm[1], +(tm[2] || 0));
    end = isoJST(d[0], d[1], d[2], +tm[3], +(tm[4] || 0));
  } else if (end && until) {
    const d = end.slice(0, 10).split('-').map(Number);
    end = isoJST(d[0], d[1], d[2], +until[1], +(until[2] || until[3] || 0));
  } else if (start && until && !end) {
    const d = start.slice(0, 10).split('-').map(Number);
    end = isoJST(d[0], d[1], d[2], +until[1], +(until[2] || until[3] || 0));
    if (Date.parse(end) <= Date.parse(start)) start = isoJST(d[0], d[1], d[2]);
  }
  return { start, end };
}

function classify(title, categories = []) {
  const kinds = [];
  if (/ボーナス|倍|上限なし|上限がなく|XP|ほしのすな|アメ/.test(title)) kinds.push('bonus');
  if (/レイド/.test(title)) kinds.push('raid');
  if (/アワー|コミュニティ・デイ|コミュデイ|ふかの日|マックスマンデー|レイドデイ|バトルデイ|マックスバトルデイ/.test(title)) kinds.push('timed');
  if (/まで|期限|受け取|最終日|終了/.test(title)) kinds.push('deadline');
  if (categories.includes('イベント') || /イベント|開催|登場/.test(title)) kinds.push('event');
  return kinds.length ? kinds : ['news'];
}

// 本文（みんポケRSSのcontent / 公式記事テキスト）から、根拠の強い日付＋時刻だけを
// 短いラベルのサブ項目として抽出する。本文そのものは保存しない。
function extractSubItems(text, ref, base) {
  const t = normNum(text);
  const subs = [];
  const seen = new Set();
  const push = (label, start, end, kinds) => {
    const key = label + '|' + start + '|' + end;
    if (seen.has(key)) return;
    seen.add(key);
    // 過去1日〜未来60日の範囲だけ（古い記事の言及を拾わない）
    const refT = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
    const sT = start ? Date.parse(start) : Date.parse(end);
    if (sT < refT - 86400e3 || sT > refT + 60 * 86400e3) return;
    subs.push({
      id: base.id + '-sub-' + subs.length, title: label, url: base.url, source: base.source,
      publishedAt: base.publishedAt, start, end, kinds, categories: base.categories || [],
    });
  };
  const D = '(\\d{1,2})月(\\d{1,2})日(?:\\s*[（(][日月火水木金土][）)])?';
  const T = '(\\d{1,2}):(\\d{2})';
  // ●レイドアワー：12月23日（水）18:00〜19:00 / スポットライトアワー … 18:00〜19:00
  for (const m of t.matchAll(new RegExp('(レイドアワー|スポットライトアワー|マックスマンデー|コミュニティ・デイ(?:（復刻）)?)[^。●]{0,30}?' + D + '\\s*' + T + '\\s*[〜~～]\\s*' + T, 'g'))) {
    if (!validMD(+m[2], +m[3])) continue;
    const y = inferYear(+m[2], +m[3], ref);
    push(m[1], isoJST(y, +m[2], +m[3], +m[4], +m[5]), isoJST(y, +m[2], +m[3], +m[6], +m[7]),
      m[1] === 'レイドアワー' ? ['raid', 'timed'] : ['timed', 'bonus']);
  }
  // 1月2日（土）14:00〜17:00はキモリのコミュニティ・デイ（復刻）
  for (const m of t.matchAll(new RegExp(D + '\\s*' + T + '\\s*[〜~～]\\s*' + T + '[^。]{0,20}?(レイドアワー|スポットライトアワー|コミュニティ・デイ(?:（復刻）)?)', 'g'))) {
    if (!validMD(+m[1], +m[2])) continue;
    const y = inferYear(+m[1], +m[2], ref);
    push(m[7], isoJST(y, +m[1], +m[2], +m[3], +m[4]), isoJST(y, +m[1], +m[2], +m[5], +m[6]),
      m[7] === 'レイドアワー' ? ['raid', 'timed'] : ['timed', 'bonus']);
  }
  // 期限は12月30日（水）20:00まで / 2026年12月30日20:00で期限切れ / 受け取りの期限は…20:00です
  for (const m of t.matchAll(new RegExp('(?:期限は|期限切れ|受け取[^。]{0,15}?期限)[^。]{0,30}?(?:20\\d\\d年)?' + D + '\\s*' + T, 'g'))) {
    if (!validMD(+m[1], +m[2])) continue;
    const y = inferYear(+m[1], +m[2], ref);
    push('リワード受け取り期限', null, isoJST(y, +m[1], +m[2], +m[3], +m[4]), ['deadline']);
  }
  for (const m of t.matchAll(new RegExp('(?:20\\d\\d年)?' + D + '\\s*' + T + '\\s*(?:で期限切れ|が期限|まで[^。]{0,10}?受け取)', 'g'))) {
    if (!validMD(+m[1], +m[2])) continue;
    const y = inferYear(+m[1], +m[2], ref);
    push('リワード受け取り期限', null, isoJST(y, +m[1], +m[2], +m[3], +m[4]), ['deadline']);
  }
  // 12月30日（水）3:00から、交換で必ずキラ…55匹（キラ確定交換の変更）
  for (const m of t.matchAll(new RegExp('(?:20\\d\\d年)?' + D + '\\s*' + T + '\\s*から[^。]{0,40}?キラ', 'g'))) {
    if (!validMD(+m[1], +m[2])) continue;
    const y = inferYear(+m[1], +m[2], ref);
    push('キラ確定交換の上限変更', isoJST(y, +m[1], +m[2], +m[3], +m[4]), null, ['bonus']);
  }
  // ●伝説レイド：12月23日（水）〜29日（火） / 伝説レイドは12月30日から1月5日まで
  for (const m of t.matchAll(new RegExp('(伝説レイド|メガレイド|シャドウレイド)[^。●]{0,20}?' + D + '\\s*[〜~～から]\\s*(?:(\\d{1,2})月)?(\\d{1,2})日', 'g'))) {
    if (!validMD(+m[2], +m[3])) continue;
    const em = m[4] ? +m[4] : +m[2];
    if (!validMD(em, +m[5])) continue;
    const sy = inferYear(+m[2], +m[3], ref);
    let ey = inferYear(em, +m[5], ref);
    if (Date.parse(isoJST(ey, em, +m[5])) < Date.parse(isoJST(sy, +m[2], +m[3]))) ey += 1;
    push(m[1], isoJST(sy, +m[2], +m[3]), isoJST(ey, em, +m[5], 23, 59), ['raid']);
  }
  return subs;
}

const MINPOKE_FEEDS = [
  'https://minpoke.net/feed/',
  'https://minpoke.net/category/event/feed/',
  'https://minpoke.net/category/raid/feed/',
];
async function fetchMinpoke(ref) {
  const byUrl = new Map();
  let feedOk = 0, lastErr = null;
  for (const feed of MINPOKE_FEEDS) {
    let xml;
    try { xml = await fetchText(feed); feedOk++; } catch (e) { lastErr = e; console.error('みんポケフィード失敗:', feed, e.message); continue; }
    for (const block of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
      const get = (tag) => {
        const mm = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
        return mm ? unescapeHtml(mm[1]) : '';
      };
      const title = get('title'), url = get('link');
      if (!title || !url || byUrl.has(url)) continue;
      const categories = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((x) => unescapeHtml(x[1]));
      if (categories.includes('占い')) continue;
      if (categories.includes('おもしろまとめ') && !categories.includes('イベント')) continue;
      const publishedAt = get('pubDate') ? new Date(get('pubDate')).toISOString() : null;
      const pubRef = publishedAt ? new Date(Date.parse(publishedAt) + JST) : null;
      const { start, end } = extractDates(title, ref, pubRef);
      const item = {
        id: 'minpoke-' + (url.match(/\/(\d+)\/?$/)?.[1] || title.slice(0, 20)),
        title, url, source: 'みんポケ', publishedAt, start, end,
        kinds: classify(title, categories), categories,
      };
      byUrl.set(url, item);
      const content = get('content:encoded');
      if (content) {
        for (const sub of extractSubItems(stripTags(content), ref, item)) {
          byUrl.set(sub.id, sub);
        }
      }
    }
  }
  if (!feedOk || !byUrl.size) throw lastErr || new Error('みんポケRSSに記事がありません');
  return [...byUrl.values()];
}

// 公式記事本文から開催期間だけを抽出する（本文は保存しない）
function extractOfficialPeriod(text) {
  let m = text.match(/(20\d\d)年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})\s*から\s*(?:(20\d\d)年)?(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})\s*まで/);
  if (m) return {
    start: isoJST(+m[1], +m[2], +m[3], +m[4], +m[5]),
    end: isoJST(+(m[6] || m[1]), +m[7], +m[8], +m[9], +m[10]),
  };
  m = text.match(/(20\d\d)年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})\s*から\s*(\d{1,2}):(\d{2})\s*まで/);
  if (m) return {
    start: isoJST(+m[1], +m[2], +m[3], +m[4], +m[5]),
    end: isoJST(+m[1], +m[2], +m[3], +m[6], +m[7]),
  };
  m = text.match(/(20\d\d)年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})\s*から/);
  if (m) return { start: isoJST(+m[1], +m[2], +m[3], +m[4], +m[5]), end: null };
  return { start: null, end: null };
}

async function fetchOfficial(ref) {
  const html = await fetchText('https://pokemongo.com/ja/news');
  const links = [];
  const seen = new Set();
  for (const m of html.matchAll(/href="(\/ja\/news\/[^"#]+)"/g)) {
    if (!seen.has(m[1])) { seen.add(m[1]); links.push(m[1]); }
    if (links.length >= 15) break;
  }
  // 当月・翌月の「○月の最新情報」は一覧の上位から外れても必ず読む（毎週定番の根拠リンク）
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  for (let add = 0; add <= 1; add++) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + add, 1));
    const slug = `/ja/news/monthly-content-update-${mon[d.getUTCMonth()]}${d.getUTCFullYear()}`;
    if (!seen.has(slug)) { seen.add(slug); links.push(slug); }
  }
  if (!links.length) throw new Error('公式ニュース一覧から記事リンクが取れません');
  const items = [];
  for (const path of links) {
    const url = 'https://pokemongo.com' + path;
    try {
      const page = await fetchText(url);
      const titleM = page.match(/<title>([^<]*)<\/title>/);
      let title = titleM ? unescapeHtml(titleM[1]).replace(/\s*[–—-]\s*Pokémon GO\s*$/, '') : path;
      const text = stripTags(page);
      const { start, end } = extractOfficialPeriod(text);
      const kinds = classify(title);
      if (/イベントボーナス/.test(text) && !kinds.includes('bonus')) kinds.push('bonus');
      const item = {
        id: 'official-' + path.split('/').pop(), title, url, source: '公式',
        publishedAt: null, start, end, kinds, categories: [],
      };
      items.push(item, ...extractSubItems(text, ref, item));
    } catch (e) {
      console.error('公式記事の取得失敗（スキップ）:', url, e.message);
    }
  }
  if (!items.length) throw new Error('公式記事を1件も取得できません');
  return items;
}

// 毎週定番枠: 公式「○月の最新情報」画像で案内される定番スケジュール
// （水曜レイドアワー18:00〜19:00／木曜スポットライトアワー18:00〜19:00／月曜マックスマンデー6:00〜21:00）。
// 対象ポケモンは画像内にしか無いため、ラベルに「対象は公式で確認」と明記して月次記事へリンクする。
// 具体的な記事抽出がある日はそちらを優先し、定番枠は出さない。
function weeklyItems(ref, items) {
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const monthlyUrl = (y, mo) => {
    const hit = items.find((i) => i.url.includes(`monthly-content-update-${mon[mo - 1]}${y}`));
    return hit ? hit.url : 'https://pokemongo.com/ja/news';
  };
  const defs = [
    { dow: 3, label: 'レイドアワー（毎週水曜・対象は公式で確認）', sh: 18, eh: 19, kinds: ['raid', 'timed'], key: 'レイドアワー' },
    { dow: 4, label: 'スポットライトアワー（毎週木曜・対象とボーナスは公式で確認）', sh: 18, eh: 19, kinds: ['timed', 'bonus'], key: 'スポットライトアワー' },
    { dow: 1, label: 'マックスマンデー（毎週月曜・対象は公式で確認）', sh: 6, eh: 21, kinds: ['timed'], key: 'マックスマンデー' },
  ];
  const out = [];
  for (let add = 0; add < 14; add++) {
    const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate() + add));
    for (const def of defs) {
      if (d.getUTCDay() !== def.dow) continue;
      const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, da = d.getUTCDate();
      const start = isoJST(y, mo, da, def.sh), end = isoJST(y, mo, da, def.eh);
      const specific = items.some((i) => i.start && i.start.slice(0, 10) === start.slice(0, 10)
        && (i.title.includes(def.key)));
      if (specific) continue;
      out.push({
        id: `weekly-${def.key}-${start.slice(0, 10)}`, title: def.label, url: monthlyUrl(y, mo), source: '公式',
        publishedAt: null, start, end, kinds: def.kinds, categories: ['毎週定番'],
      });
    }
  }
  return out;
}

async function main() {
  const ref = jstNow();
  let prev = { items: [] };
  if (existsSync(OUT)) { try { prev = JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* 壊れていたら新規 */ } }

  const status = {};
  let items = [];
  let okCount = 0;
  for (const [name, fn] of [['みんポケ', fetchMinpoke], ['公式', fetchOfficial]]) {
    try {
      const got = await fn(ref);
      items.push(...got);
      status[name] = { ok: true, count: got.length };
      okCount++;
      console.log(name, got.length, '件');
    } catch (e) {
      console.error(name, '取得失敗:', e.message);
      const kept = (prev.items || []).filter((i) => i.source === name && !i.id.startsWith('weekly-'));
      items.push(...kept);
      status[name] = { ok: false, error: e.message, keptPrevious: kept.length };
    }
  }
  if (okCount === 0) {
    console.error('全ソース取得失敗。前回data.jsonを残して異常終了します');
    process.exit(1);
  }
  items.push(...weeklyItems(ref, items));
  // 同一URL・同一開始・同一タイトルの重複を除く（みんポケと公式の期限重複などは別ソースとして残す）
  const dedup = new Map();
  for (const i of items) {
    const key = [i.source, i.title, i.start, i.end].join('|');
    if (!dedup.has(key)) dedup.set(key, i);
  }
  items = [...dedup.values()];
  // サブ項目の重複整理: 同じラベル・同じ日時は公式を優先して1件に。
  // 見出し自体が同じ締切・同じ時間帯を言っている場合はサブ項目を落とす
  const nonSub = items.filter((i) => !i.id.includes('-sub-'));
  const subSeen = new Map();
  items = items.filter((i) => {
    if (!i.id.includes('-sub-')) return true;
    const dupTitle = nonSub.some((n) => n.id !== i.id && n.end === i.end && i.end
      && /受け取|期限/.test(n.title) && /期限/.test(i.title));
    const dupSlot = nonSub.some((n) => n.start === i.start && n.end === i.end && i.start
      && n.title.includes(i.title.replace(/（復刻）/, '')));
    if (dupTitle || dupSlot) return false;
    const key = [i.title, i.start, i.end].join('|');
    const prevSub = subSeen.get(key);
    if (prevSub) {
      if (prevSub.source !== '公式' && i.source === '公式') { subSeen.set(key, i); return true; }
      return false;
    }
    subSeen.set(key, i);
    return true;
  }).filter((i) => { // 公式優先で残した側と重なる旧サブ項目を除く
    if (!i.id.includes('-sub-')) return true;
    return subSeen.get([i.title, i.start, i.end].join('|')) === i;
  });
  // 終了から3日以上過ぎたもの、開始が3日以上前で終了未定のもの、
  // 公開から14日以上経って未来の日付も無いものは落とす
  const cutoff = Date.now() - 3 * 86400e3;
  items = items.filter((i) => {
    if (i.end && Date.parse(i.end) <= cutoff) return false;
    if (i.start && !i.end && Date.parse(i.start) <= cutoff) return false;
    if (!i.start && !i.end && i.publishedAt && Date.parse(i.publishedAt) < Date.now() - 14 * 86400e3) return false;
    return true;
  });
  items.sort((a, b) => (a.start || a.publishedAt || '9999').localeCompare(b.start || b.publishedAt || '9999'));

  const data = {
    generatedAt: new Date().toISOString(),
    generatedAtJST: new Date(Date.now() + JST).toISOString().replace('Z', '+09:00'),
    status, items,
  };
  writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n');
  console.log('data.json 書き出し:', items.length, '件');
}
main();
