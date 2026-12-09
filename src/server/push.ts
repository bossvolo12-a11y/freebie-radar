import { config, pushEnabled } from "./config.ts";
import { all, get, run, tx } from "./db.ts";
import { matchesEntryNoise, shouldReview } from "./enrich/ai.ts";
import { mergeKey, TitleDeduper, type DedupeEntry } from "./enrich/index.ts";
import { hasValueSignal, URGENT } from "./enrich/noise.ts";
import { filterPushDuplicatesWithAi, type DedupCandidate } from "./enrich/ai-dedup.ts";
import { getAiSettings } from "./enrich/ai-settings.ts";
import { KIND_LABEL, type ContentKind } from "./enrich/kind.ts";
import { OBTAIN_LABEL } from "./enrich/obtain.ts";
import { isBlocked, loadActiveBlockRules } from "./enrich/blocklist.ts";
import { isPermanentTelegramError, sendTelegram } from "./telegram.ts";
import type { FreshItem } from "./collectors/index.ts";
import { CATEGORY_SET, KIND_ORDER, OBTAIN_SET } from "../shared/taxonomy.ts";

/* ------------------------------------------------------------------ *
 * æ¨é€è®¾ç½®ï¼ˆå­˜åœ¨ settings è¡¨ï¼Œç½‘é¡µå¯æ”¹ï¼Œæ— éœ€é‡å¯ï¼‰
 * ------------------------------------------------------------------ */

export type PushTiming = "wait_ai" | "instant_first";
export type AiFallbackMode = "strict" | "rule_fallback" | "ignore_ai";
export type PushSourceMode = "all" | "include" | "exclude";
export type QuietAction = "batch" | "drop";

export type PushRoute = {
  id: string;
  name: string;
  enabled: boolean;
  /** å…è®¸çš„å†…å®¹å½¢æ€ï¼šfreebie / deal / opensource / infoï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™ï¼ˆè‡ªåŠ¨æ’é™¤ noiseï¼‰ */
  kinds: string[];
  /** å…è®¸çš„åˆ†ç±»ï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™ */
  categories: string[];
  /** å…è®¸çš„è·å–æ–¹å¼ï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™ */
  obtainModes: string[];
  /** ä¸»é¢˜å…³é”®è¯ï¼ˆä»»ä¸€å‘½ä¸­å³å¯ï¼‰ï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™ */
  keywords: string[];
  /** æœ€é«˜ä»·æ ¼ä¸Šé™ï¼šnull ä¸é™ / 0 ä»…å…è´¹ */
  maxPrice: number | null;
  /** æœ€ä½è¯„åˆ†è¦æ±‚ï¼ˆ0-100ï¼‰ */
  minScore: number;
  /** true = æ»¡è¶³é«˜åˆ†/æ€¥è¿«æ¡ä»¶å¯å³æ—¶æ¨é€ï¼›false = ä»…è¿›æ”’æ‰¹æ±‡æ€» */
  instant: boolean;
  /** å¯é€‰è‡ªå®šä¹‰æ¶ˆæ¯å¤´å‰ç¼€ï¼ˆè¦†ç›–å…¨å±€ customHeaderï¼‰ */
  header?: string;
};
export type PushSettings = {
  /** æ€»å¼€å…³ï¼›å…³æ‰åå³æ—¶å’Œæ”’æ‰¹éƒ½ä¸å‘ï¼Œæ—¥æŠ¥ä»å¯å•ç‹¬è§¦å‘ */
  enabled: boolean;
  /** æ¨é€æ—¶æœºï¼šwait_ai = å…ˆè¿‡ AI å®¡æ ¸å†æ¨ï¼ˆé˜²è¯¯æ¨ï¼‰ï¼›instant_first = æé€ŸæŠ¢ç å…ˆæ¨å†åå°è¡¥å®¡ */
  pushTiming: PushTiming;
  /** wait_ai æ—¶æ¯è½®æ¨é€å‰æœ€å¤šåŒæ­¥ç­‰å‡ æ¡è¿‡ AIï¼ˆ5-60ï¼‰ï¼›è¶…å‡ºéƒ¨åˆ†è¿›åå°é˜Ÿåˆ—å¹¶åœ¨å®¡å®Œåè‡ªåŠ¨è¡¥æ¨ */
  syncPrePushLimit: number;
  /** åå° AI è¡¥å®¡ï¼ˆè¶…å‡ºåŒæ­¥ä¸Šé™æˆ–æé€Ÿæ¨¡å¼è¡¥å®¡ï¼‰åˆ¤å®šä¸ºçœŸç¦åˆ©åï¼Œè‡ªåŠ¨è¡¥è¿›æ¨é€ç®¡é“ */
  pushAfterBackfill: boolean;
  /** AI æœªå‡ºç»“æœ/è¢«æ‹’ç»æ—¶çš„å¤„ç†ï¼šstrict = å¿…é¡» AI éªŒçœŸï¼›rule_fallback = æœªå®¡åˆ°æŒ‰å¼ºä¿¡å·æ”¾è¡Œï¼›ignore_ai = å¿½ç•¥ AI ä»…ç”¨è§„åˆ™ */
  aiFallbackMode: AiFallbackMode;
  /** å…¼å®¹æ—§å­—æ®µï¼šç­‰åŒäº aiFallbackMode !== "ignore_ai" */
  onlyAiKeep: boolean;
  /** ç«‹å³æ¨é€çš„è¯„åˆ†é˜ˆå€¼ */
  instantScore: number;
  /** è¿›æ”’æ‰¹é˜Ÿåˆ—çš„è¯„åˆ†é˜ˆå€¼ */
  batchScore: number;
  /** å«å…‘æ¢ç æ˜¯å¦ç«‹å³æ¨ */
  instantOnCodes: boolean;
  /** æ ‡é¢˜å«ã€Œé™é‡/å…ˆåˆ°å…ˆå¾—ã€ç­‰è¯æ˜¯å¦ç«‹å³æ¨ */
  instantOnUrgent: boolean;
  /** æ¯å°æ—¶æœ€å¤šæ¨å‡ æ¡ï¼ˆå«æ‰¹æ¬¡é‡Œçš„å•æ¡è®¡æ•°ï¼‰ */
  maxPerHour: number;
  /** å•æ¬¡ç«‹å³æ¨é€æœ€å¤šå‡ æ¡ */
  maxPerInstant: number;
  /** æ”’æ‰¹é—´éš”ï¼ˆåˆ†é’Ÿï¼‰ï¼›0 è¡¨ç¤ºå…³é—­æ”’æ‰¹ */
  batchIntervalMin: number;
  /** ä¸€æ‰¹æœ€å¤šåˆå¹¶å‡ æ¡ */
  maxPerBatch: number;
  /** æ˜¯å¦å¼€å¯å¤œé—´å…æ‰“æ‰° */
  quietEnabled: boolean;
  /** é™é»˜æ—¶æ®µ "23:30-08:00" */
  quietHours: string;
  /** æŠ•é€’æ¸ é“ï¼štelegram ç”¨ä¸ªäºº Botï¼Œwebhook ç”¨è‡ªå®šä¹‰ HTTP ç«¯ç‚¹ï¼ˆQQ æ¡¥ / Bark / é£ä¹¦ / Slack éƒ½èƒ½æ¥ï¼‰ */
  deliverVia: "telegram" | "webhook";
  /** webhook åœ°å€ï¼ŒPOST JSONï¼›ç•™ç©ºåˆ™ä¸æŠ•é€’ */
  webhookUrl: string;
  /** å¯é€‰ï¼šéšè¯·æ±‚å¸¦ X-Radar-Secret å¤´ï¼Œæ–¹ä¾¿æ¥æ”¶ç«¯æ ¡éªŒæ¥æº */
  webhookSecret: string;
  /** é™é»˜æ—¶æ®µè¡Œä¸ºï¼šbatch = è½¬å…¥æ”’æ‰¹æ—©ä¸Šå‘ï¼›drop = é™é»˜æœŸå†…ä¸å‘é€ä¹Ÿä¸æ”’æ‰¹ */
  quietAction: QuietAction;
  /** é™é»˜æ—¶æ®µæŒ‰å“ªä¸ªæ—¶åŒºç®— */
  timezone: string;
  /** æ–°å¸–æ—¶æ•ˆä¸Šé™ï¼ˆå°æ—¶ï¼‰ï¼›0 è¡¨ç¤ºä¸é™ï¼Œé»˜è®¤ 72 å°æ—¶ */
  maxAgeHours: number;
  /** è¯­è¨€åå¥½ï¼šall å…¨éƒ¨ / zh åªçœ‹ä¸­æ–‡ / en åªçœ‹è‹±æ–‡ */
  langMode: "all" | "zh" | "en";
  /** æ•°æ®æºè¿‡æ»¤æ¨¡å¼ï¼šall å…¨éƒ¨ / include ä»…æ¨æŒ‡å®šæº / exclude æ’é™¤æŒ‡å®šæº */
  sourceMode: PushSourceMode;
  /** é…åˆ sourceMode ä½¿ç”¨çš„æ•°æ®æº ID åˆ—è¡¨ */
  sourceIds: string[];
  /** æ¨é€é‡Œæ˜¯å¦å¸¦ä»·æ ¼ */
  includePrice: boolean;
  /** æ¨é€é‡Œæ˜¯å¦å¸¦æˆªæ­¢æ—¶é—´ */
  includeDeadline: boolean;
  /** æ¨é€é‡Œæ˜¯å¦å¸¦ç»¼åˆè¯„åˆ† */
  includeScore: boolean;
  /** æ¨é€é‡Œæ˜¯å¦å¸¦è·å–æ–¹å¼æ ‡ç­¾ï¼ˆå¦‚ æœ‰æ¡ä»¶/æŠ½å¥–ï¼‰ */
  includeObtain: boolean;
  /** æ¨é€é‡Œæ˜¯å¦é™„å¸¦ AI æ¨èç†ç”± */
  includeAiReason: boolean;
  /** è‡ªå®šä¹‰å³æ—¶/æ”’æ‰¹æ¶ˆæ¯å¤´å‰ç¼€ï¼ˆç•™ç©ºä½¿ç”¨é»˜è®¤ï¼‰ */
  customHeader: string;
  /** æ˜¯å¦æŒ‰æ ‡é¢˜å»é‡ï¼ˆåŒä¸€æ¸¸æˆè¢«å¤šä¸ªæºæŠ¥é“åªæ¨ä¸€æ¬¡ï¼‰ */
  dedupeByTitle: boolean;
  /** æœ€é«˜ä»·æ ¼ä¸Šé™ï¼šnull ä¸é™ / 0 ä»…å®Œå…¨ç™½å«– / æ­£æ•°ä¸ºäººæ°‘å¸ä¸Šé™ */
  maxPrice: number | null;
  /** å…è®¸æ¨é€çš„è·å–æ–¹å¼ï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™åˆ¶ã€‚é»˜è®¤åªæ¨ free */
  obtainModes: string[];
  /** å…è®¸æ¨é€çš„å†…å®¹å½¢æ€ï¼ˆfreebie / deal / opensource / infoï¼‰ï¼›ç©ºæ•°ç»„è¡¨ç¤ºä¸é™ï¼ˆæ’é™¤ noiseï¼‰ */
  kinds: string[];
  /** å¤šé¢‘é“æ¨é€è·¯ç”±ï¼šéç©ºä¸”æœ‰å¯ç”¨è·¯ç”±æ—¶ï¼ŒæŒ‰è·¯ç”±å„è‡ªæ¡ä»¶åˆ†æµåŒ¹é… */
  routes: PushRoute[];
  /** å…è®¸æ¨é€çš„åˆ†ç±»ç™½åå•ï¼›ç©ºæ•°ç»„è¡¨ç¤ºå…¨éƒ¨å…è®¸ */
  categories: string[];
  /** å‘½ä¸­ã€Œæˆ‘çš„è®¢é˜…ã€å…³é”®è¯æ—¶ä¼˜å…ˆèµ°å³æ—¶æ¨é€ */
  prioritizeSubscribed: boolean;
  /** å°†ä»·æ ¼ã€åˆ†ç±»ã€è¯­è¨€ã€æºã€AI ç­›é€‰åŒæ­¥åº”ç”¨åˆ°æ¯æ—¥ç²¾é€‰ */
  applyToDigest: boolean;
};

export const DEFAULT_SETTINGS: PushSettings = {
  enabled: true,
  pushTiming: "wait_ai",
  syncPrePushLimit: 20,
  pushAfterBackfill: true,
  aiFallbackMode: "rule_fallback",
  onlyAiKeep: true,
  instantScore: 70,
  batchScore: 60,
  instantOnCodes: true,
  instantOnUrgent: true,
  maxPerHour: 24,
  maxPerInstant: 5,
  batchIntervalMin: 30,
  maxPerBatch: 8,
  quietEnabled: true,
  quietHours: "23:30-08:00",
  deliverVia: "telegram",
  webhookUrl: "",
  webhookSecret: "",
  quietAction: "batch",
  timezone: "Europe/Moscow",
  maxAgeHours: 72,
  langMode: "en",
  sourceMode: "all",
  sourceIds: [],
  includePrice: true,
  includeDeadline: true,
  includeScore: true,
  includeObtain: true,
  includeAiReason: true,
  customHeader: "",
  dedupeByTitle: true,
  maxPrice: null,
  obtainModes: ["free"],
  kinds: ["freebie"],
  routes: [],
  categories: [],
  prioritizeSubscribed: true,
  applyToDigest: true,
};

const SETTINGS_KEY = "push";
/** åˆ†ç±» / è·å–æ–¹å¼ / å½¢æ€çš„åˆæ³•å€¼ç»Ÿä¸€æ¥è‡ª shared/taxonomy.tsï¼Œé¿å…ä¸ä¸»é¡µåˆ†ç±»æ¼‚ç§» */
const VALID_CATEGORIES: ReadonlySet<string> = CATEGORY_SET;
const VALID_OBTAIN: ReadonlySet<string> = OBTAIN_SET;
/** å¯æ¨é€å½¢æ€ï¼šnoise æ˜¯æ‹¦æˆªç»“æœï¼Œä¸ä½œä¸ºæ¨é€ç›®æ ‡ */
const VALID_KINDS = new Set<string>(KIND_ORDER);

function numOr(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

function normalizeMaxPrice(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || v === "all") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(Math.round(n * 100) / 100, 10000);
}

function normalizeCategories(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && VALID_CATEGORIES.has(x)))];
}

function normalizeObtain(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && VALID_OBTAIN.has(x)))];
}

function normalizeKinds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && VALID_KINDS.has(x)))];
}

function normalizeRoutes(v: unknown): PushRoute[] {
  if (!Array.isArray(v)) return [];
  const out: PushRoute[] = [];
  for (let i = 0; i < Math.min(v.length, 20); i += 1) {
    const raw = v[i] as Partial<PushRoute> | null;
    if (!raw || typeof raw !== "object") continue;
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    if (!name) continue;
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : `route-${i + 1}`;
    const keywords = Array.isArray(raw.keywords)
      ? [...new Set(raw.keywords.filter((k): k is string => typeof k === "string").map((k) => k.trim().slice(0, 80)).filter(Boolean))].slice(0, 30)
      : [];
    out.push({
      id,
      name,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      kinds: normalizeKinds(raw.kinds),
      categories: normalizeCategories(raw.categories),
      obtainModes: normalizeObtain(raw.obtainModes),
      keywords,
      maxPrice: normalizeMaxPrice(raw.maxPrice),
      minScore: numOr(raw.minScore, 55, 0, 100),
      instant: typeof raw.instant === "boolean" ? raw.instant : true,
      header: typeof raw.header === "string" ? raw.header.trim().slice(0, 40) : undefined,
    });
  }
  return out;
}
function normalizeSourceIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string").map((s) => s.trim().slice(0, 100)).filter(Boolean))].slice(0, 200);
}

export function normalizeSettings(raw: Partial<PushSettings>, base: PushSettings = DEFAULT_SETTINGS): PushSettings {
  const instantScore = numOr(raw.instantScore, base.instantScore, 0, 100);
  const rawBatchScore = numOr(raw.batchScore, base.batchScore, 0, 100);
  const batchScore = Math.min(rawBatchScore, instantScore);

  let aiFallbackMode: AiFallbackMode = base.aiFallbackMode;
  if (raw.aiFallbackMode === "strict" || raw.aiFallbackMode === "rule_fallback" || raw.aiFallbackMode === "ignore_ai") {
    aiFallbackMode = raw.aiFallbackMode;
  } else if (typeof raw.onlyAiKeep === "boolean") {
    if (!raw.onlyAiKeep) aiFallbackMode = "ignore_ai";
    else if (base.aiFallbackMode === "ignore_ai") aiFallbackMode = "rule_fallback";
  }

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : base.enabled,
    pushTiming: raw.pushTiming === "instant_first" || raw.pushTiming === "wait_ai" ? raw.pushTiming : base.pushTiming,
    syncPrePushLimit: numOr(raw.syncPrePushLimit, base.syncPrePushLimit, 5, 60),
    pushAfterBackfill: typeof raw.pushAfterBackfill === "boolean" ? raw.pushAfterBackfill : base.pushAfterBackfill,
    aiFallbackMode,
    onlyAiKeep: aiFallbackMode !== "ignore_ai",
    instantScore,
    batchScore,
    instantOnCodes: typeof raw.instantOnCodes === "boolean" ? raw.instantOnCodes : base.instantOnCodes,
    instantOnUrgent: typeof raw.instantOnUrgent === "boolean" ? raw.instantOnUrgent : base.instantOnUrgent,
    maxPerHour: numOr(raw.maxPerHour, base.maxPerHour, 1, 200),
    maxPerInstant: numOr(raw.maxPerInstant, base.maxPerInstant, 1, 10),
    batchIntervalMin: numOr(raw.batchIntervalMin, base.batchIntervalMin, 0, 720),
    maxPerBatch: numOr(raw.maxPerBatch, base.maxPerBatch, 1, 20),
    quietEnabled: typeof raw.quietEnabled === "boolean" ? raw.quietEnabled : base.quietEnabled,
  quietHours: typeof raw.quietHours === "string" ? raw.quietHours : base.quietHours,
  deliverVia: raw.deliverVia === "webhook" || raw.deliverVia === "telegram" ? raw.deliverVia : base.deliverVia,
  webhookUrl: typeof raw.webhookUrl === "string" ? raw.webhookUrl.trim().slice(0, 500) : base.webhookUrl,
  webhookSecret: typeof raw.webhookSecret === "string" ? raw.webhookSecret.trim().slice(0, 200) : base.webhookSecret,
    quietAction: raw.quietAction === "drop" || raw.quietAction === "batch" ? raw.quietAction : base.quietAction,
    timezone: typeof raw.timezone === "string" && raw.timezone ? raw.timezone : base.timezone,
    maxAgeHours: numOr(raw.maxAgeHours, base.maxAgeHours, 0, 720),
    langMode: raw.langMode === "zh" || raw.langMode === "en" || raw.langMode === "all" ? raw.langMode : base.langMode,
    sourceMode: raw.sourceMode === "include" || raw.sourceMode === "exclude" || raw.sourceMode === "all" ? raw.sourceMode : base.sourceMode,
    sourceIds: "sourceIds" in raw ? normalizeSourceIds(raw.sourceIds) : base.sourceIds,
    includePrice: typeof raw.includePrice === "boolean" ? raw.includePrice : base.includePrice,
    includeDeadline: typeof raw.includeDeadline === "boolean" ? raw.includeDeadline : base.includeDeadline,
    includeScore: typeof raw.includeScore === "boolean" ? raw.includeScore : base.includeScore,
    includeObtain: typeof raw.includeObtain === "boolean" ? raw.includeObtain : base.includeObtain,
    includeAiReason: typeof raw.includeAiReason === "boolean" ? raw.includeAiReason : base.includeAiReason,
    customHeader: typeof raw.customHeader === "string" ? raw.customHeader.trim().slice(0, 60) : base.customHeader,
    dedupeByTitle: typeof raw.dedupeByTitle === "boolean" ? raw.dedupeByTitle : base.dedupeByTitle,
    maxPrice: "maxPrice" in raw ? normalizeMaxPrice(raw.maxPrice) : base.maxPrice,
    obtainModes: "obtainModes" in raw ? normalizeObtain(raw.obtainModes) : base.obtainModes,
    kinds: "kinds" in raw ? normalizeKinds(raw.kinds) : base.kinds,
    routes: "routes" in raw ? normalizeRoutes(raw.routes) : base.routes,
    categories: "categories" in raw ? normalizeCategories(raw.categories) : base.categories,
    prioritizeSubscribed: typeof raw.prioritizeSubscribed === "boolean" ? raw.prioritizeSubscribed : base.prioritizeSubscribed,
    applyToDigest: typeof raw.applyToDigest === "boolean" ? raw.applyToDigest : base.applyToDigest,
  };
}

export function getPushSettings(): PushSettings {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", SETTINGS_KEY);
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(row.value) as Partial<PushSettings>, DEFAULT_SETTINGS);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function savePushSettings(patch: Partial<PushSettings>): PushSettings {
  const cur = getPushSettings();
  const merged = normalizeSettings(patch, cur);
  run(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    SETTINGS_KEY,
    JSON.stringify(merged),
    new Date().toISOString(),
  );
  // çƒ­æ›´æ–°æ”’æ‰¹å®šæ—¶å™¨ï¼šé¿å…ä» 0 æ”¹æˆ 10 åˆ†é’Ÿæˆ–ç¼©çŸ­å‘¨æœŸåè¦é‡å¯æˆ–å¹²ç­‰ä¸Šä¸€å‘¨æœŸ
  if (schedulerStarted) rescheduleFlush();
  return merged;
}

/* ------------------------------------------------------------------ *
 * è¯­è¨€è¯†åˆ« / æ ‡é¢˜å½’ä¸€åŒ– / è¿‡æ»¤åˆ¤å®šï¼ˆä¸å‰ç«¯ç­›é€‰åŒæºï¼‰
 * ------------------------------------------------------------------ */

const CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/g;

export function detectLang(text: string): "zh" | "en" {
  const cjk = (text.match(CJK) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (cjk === 0) return "en";
  return cjk / Math.max(cjk + latin, 1) > 0.15 ? "zh" : "en";
}

export function titleKey(title: string): string {
  return mergeKey(title);
}

function langAllowed(item: { title: string }, s: PushSettings): boolean {
  if (s.langMode === "all") return true;
  return detectLang(item.title) === s.langMode;
}

export function sourceAllowed(sourceId: string | undefined, s: PushSettings): boolean {
  if (s.sourceMode === "all" || !sourceId) return true;
  if (s.sourceMode === "include") return s.sourceIds.includes(sourceId);
  if (s.sourceMode === "exclude") return !s.sourceIds.includes(sourceId);
  return true;
}

export function priceAllowed(
  item: { price?: number | null; isFree?: boolean; obtain?: string | null },
  maxPrice: number | null,
): boolean {
  if (maxPrice === null) return true;
  const free = item.isFree === true || item.price === 0;
  if (maxPrice === 0) {
    if (item.obtain === "paid") return false;
    if (item.obtain && item.obtain !== "free" && item.obtain !== "conditional") return false;
    return free;
  }
  if (free) return true;
  return typeof item.price === "number" && item.price <= maxPrice;
}

export function aiAllowed(
  item: { title: string; score: number; codes: string[]; aiKeep?: boolean | null; kind?: string | null },
  onlyAiKeepOrSettings: boolean | PushSettings,
): boolean {
  const mode: AiFallbackMode =
    typeof onlyAiKeepOrSettings === "boolean"
      ? onlyAiKeepOrSettings
        ? "rule_fallback"
        : "ignore_ai"
      : onlyAiKeepOrSettings.aiFallbackMode;

  if (mode === "ignore_ai") return true;
  if (item.aiKeep === false || item.kind === "noise") return false;
  if (item.aiKeep === true) return true;
  // è¿˜æ²¡æœ‰ AI ç»“è®ºï¼ˆaiKeep === null | undefinedï¼‰
  if (!shouldReview()) return true;
  if (mode === "strict") return false;
  return item.codes.length > 0 || (item.score >= 70 && hasValueSignal(item.title, item.kind));
}

export function categoryAllowed(category: string | null | undefined, allow: string[]): boolean {
  if (!allow.length) return true;
  return Boolean(category && allow.includes(category));
}

export function obtainAllowed(obtain: string | null | undefined, allow: string[]): boolean {
  if (!allow.length) return true;
  return allow.includes(obtain ?? "free");
}

export function kindAllowed(kind: string | null | undefined, allow: string[]): boolean {
  if (!allow.length) return kind !== "noise";
  return allow.includes(kind ?? "freebie");
}

export function matchPushRoute(
  item: {
    title: string;
    summary?: string | null;
    score: number;
    price?: number | null;
    isFree?: boolean;
    kind?: string | null;
    category?: string | null;
    obtain?: string | null;
  },
  routes: PushRoute[],
): PushRoute | null {
  const enabled = routes.filter((r) => r.enabled);
  if (!enabled.length) return null;
  const hay = (item.title + " " + (item.summary ?? "")).toLowerCase();
  for (const r of enabled) {
    if (!kindAllowed(item.kind, r.kinds)) continue;
    if (!categoryAllowed(item.category, r.categories)) continue;
    if (!obtainAllowed(item.obtain, r.obtainModes)) continue;
    if (!priceAllowed(item, r.maxPrice)) continue;
    if (r.keywords.length && !r.keywords.some((kw) => hay.includes(kw.toLowerCase()))) continue;
    if (item.score < r.minScore) continue;
    return r;
  }
  return null;
}

export function freshEnoughForPush(
  publishedAt: string | null | undefined,
  maxAgeHours = 72,
  nowMs = Date.now(),
): boolean {
  if (maxAgeHours <= 0 || !publishedAt) return true;
  const ts = Date.parse(publishedAt);
  if (Number.isNaN(ts)) return true;
  return nowMs - ts <= maxAgeHours * 3_600_000;
}

export type FilterRejectReason = "stale" | "source" | "lang" | "kind" | "category" | "price" | "ai" | "obtain" | "route";

const CHINA_ONLY_RE = /\b(?:china\s*only|cn\s*only|only\s*in\s*china|mainland\s*china|china[-\s]*exclusive)\b|ä»…é™ä¸­å›½|é™ä¸­å›½|ä¸­å›½å¤§é™†|å¤§é™†ä¸“äº«/i;

export function checkPushFilter(
  item: {
    sourceId?: string;
    title: string;
    summary?: string | null;
    score: number;
    codes: string[];
    price?: number | null;
    isFree?: boolean;
    aiKeep?: boolean | null;
    kind?: string | null;
    category?: string | null;
    obtain?: string | null;
    publishedAt?: string | null;
  },
  s: PushSettings,
): FilterRejectReason | null {
  if (!freshEnoughForPush(item.publishedAt, s.maxAgeHours)) return "stale";
  if (!sourceAllowed(item.sourceId, s)) return "source";
  if (CHINA_ONLY_RE.test(item.title + " " + (item.summary ?? ""))) return "lang";
  if (!langAllowed(item, s)) return "lang";
  if (!aiAllowed(item, s)) return "ai";

  const hasEnabledRoutes = s.routes?.some((r) => r.enabled);
  if (hasEnabledRoutes) {
    return matchPushRoute(item, s.routes) ? null : "route";
  }

  if (!kindAllowed(item.kind, s.kinds ?? [])) return "kind";
  if (!categoryAllowed(item.category, s.categories)) return "category";
  if (!priceAllowed(item, s.maxPrice)) return "price";
  if (!obtainAllowed(item.obtain, s.obtainModes)) return "obtain";
  return null;
}

/** æ¨é€ä¸æ—¥æŠ¥å…±ç”¨çš„ç­›é€‰æ£€æŸ¥ï¼šæ—¶æ•ˆ / æº / è¯­è¨€ / å½¢æ€ / åˆ†ç±» / æœ€é«˜ä»·æ ¼ / AI éªŒçœŸ / è·å–æ–¹å¼ / å¤šè·¯ç”±ã€‚ */
export function passesPushFilters(
  item: {
    sourceId?: string;
    title: string;
    summary?: string | null;
    score: number;
    codes: string[];
    price?: number | null;
    isFree?: boolean;
    aiKeep?: boolean | null;
    kind?: string | null;
    category?: string | null;
    obtain?: string | null;
    publishedAt?: string | null;
  },
  s: PushSettings,
): boolean {
  return checkPushFilter(item, s) === null;
}

function matchSubscriptions(item: { title: string; summary?: string | null }, keywords: string[]): string[] {
  if (!keywords.length) return [];
  const text = (item.title + " " + (item.summary ?? "")).toLowerCase();
  return keywords.filter((k) => text.includes(k.toLowerCase()));
}

function fmtPrice(item: FreshItem): string | null {
  if (item.isFree) return "Ğ‘ĞµÑĞ¿Ğ»Ğ°Ñ‚Ğ½Ğ¾";
  if (typeof item.price !== "number" || item.price <= 0) return null;
  const v = item.price < 1 ? "<1" : String(Math.round(item.price));
  return "~Â¥" + v;
}

function fmtDeadline(item: FreshItem): string | null {
  if (!item.expiresAt) return null;
  const t = new Date(item.expiresAt).getTime();
  if (Number.isNaN(t)) return null;
  const days = Math.ceil((t - Date.now()) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return "Ğ—Ğ°ĞºĞ°Ğ½Ñ‡Ğ¸Ğ²Ğ°ĞµÑ‚ÑÑ ÑĞµĞ³Ğ¾Ğ´Ğ½Ñ";
  if (days <= 14) return "ĞÑÑ‚Ğ°Ğ»Ğ¾ÑÑŒ " + days + " Ğ´Ğ½.";
  return null;
}

const KIND_LABEL_RU: Record<string, string> = {
  freebie: "Ğ Ğ°Ğ·Ğ´Ğ°Ñ‡Ğ°",
  deal: "Ğ¡ĞºĞ¸Ğ´ĞºĞ°",
  opensource: "Open Source",
  news: "ĞĞ¾Ğ²Ğ¾ÑÑ‚Ğ¸",
  info: "Ğ˜Ğ½Ñ„Ğ¾",
};

const OBTAIN_LABEL_RU: Record<string, string> = {
  free: "Ğ‘ĞµÑĞ¿Ğ»Ğ°Ñ‚Ğ½Ğ¾",
  conditional: "Ğ¡ ÑƒÑĞ»Ğ¾Ğ²Ğ¸ĞµĞ¼",
  lottery: "Ğ Ğ¾Ğ·Ñ‹Ğ³Ñ€Ñ‹Ñˆ",
  trial: "Ğ¢Ñ€Ğ¸Ğ°Ğ»",
  promo: "ĞŸÑ€Ğ¾Ğ¼Ğ¾",
  paid: "ĞŸĞ»Ğ°Ñ‚Ğ½Ğ¾",
};

export const SOURCE_SHORT: Record<string, string> = {
  "linuxdo-welfare": "LINUX DO",
  "linuxdo-resource": "LINUX DO",
  "linuxdo-develop": "LINUX DO Dev",
  "linuxdo-news": "LINUX DO News",
  "linuxdo-domestic": "LINUX DO",
  "tg-pan-yunpan": "TG Yunpan",
  "tg-pan-yiove": "TG Yiove",
  "v2ex-free": "V2EX Free",
  "v2ex-deals": "V2EX Deals",
  "v2ex-share": "V2EX Share",
  "v2ex-promotions": "V2EX Promo",
  "v2ex-cloud": "V2EX Cloud",
  "xiaoheihe-search": "Xiaoheihe",
  "zhihu-search": "Zhihu",
  "xhs-search": "Xiaohongshu",
  gamerpower: "GamerPower",
  "epic-free": "Epic Games",
  "steam-free": "Steam",
  "gog-free": "GOG",
  "cheapshark-free": "CheapShark",
  "rss-isthereanydeal": "ITAD",
  "rss-indiegamebundles": "IndieGameBundles",
  "rss-ggdeals": "GG.deals",
  "rss-reddit-freegames": "Reddit FreeGames",
  "rss-reddit-freegamesonsteam": "Reddit Steam",
  "rss-reddit-efreebies": "Reddit eFreebies",
  "rss-reddit-gamedeals": "Reddit GameDeals",
  "rss-reddit-freebies": "Reddit Freebies",
  "rss-reddit-apphookup": "AppHookup",
  "rss-reddit-freeebooks": "Reddit FreeEBOOKS",
  "rss-reddit-googleplay": "Google Play",
  "rss-keylol": "Keylol",
  "rss-slickdeals": "Slickdeals",
  "rss-heyitsfree": "HeyItsFree",
  "rss-freebieshark": "FreebieShark",
  "rss-giveawayoftheday": "GiveawayOfTheDay",
  "rss-vonbeau": "VonBeau",
  "rss-hip2save": "Hip2Save",
  "rss-ozbargain": "OzBargain",
  "rss-lowendbox": "LowEndBox",
  "rss-iplaysoft": "iPlaySoft",
  "tg-freegames": "TG Game News",
  "tg-cn-deals": "TG CN Deals",
  "bsky-gamedeals": "Bluesky GameDeals",
  "bsky-plugins": "Bluesky Plugins",
  "rss-nodeseek": "NodeSeek",
  "rss-sharewareonsale": "SharewareOnSale",
  "rss-tickcoupon": "TickCoupon",
  "rss-fuliba": "Fuliba",
  "rss-52pojie": "52pojie",
  "rss-smzdm": "SMZDM",
  "github-free-for-dev": "GitHub",
};

export function sourceLabel(id: string): string {
  return SOURCE_SHORT[id] ?? id;
}

/* ------------------------------------------------------------------ *
 * é™é»˜æ—¶æ®µ
 * ------------------------------------------------------------------ */

function parseHHMM(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function inQuietHours(quiet: string, at = new Date()): boolean {
  const [from, to] = quiet.split("-");
  const a = parseHHMM(from ?? "");
  const b = parseHHMM(to ?? "");
  if (a === null || b === null) return false;
  const now = at.getHours() * 60 + at.getMinutes();
  if (a === b) return false;
  if (a < b) return now >= a && now < b;
  return now >= a || now < b;
}

function zonedMinutes(timezone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(at);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return (h % 24) * 60 + m;
  } catch {
    return at.getHours() * 60 + at.getMinutes();
  }
}

export function inQuietHoursZoned(quiet: string, timezone: string, at = new Date()): boolean {
  const [from, to] = quiet.split("-");
  const a = parseHHMM(from ?? "");
  const b = parseHHMM(to ?? "");
  if (a === null || b === null) return false;
  const now = zonedMinutes(timezone, at);
  if (a === b) return false;
  if (a < b) return now >= a && now < b;
  return now >= a || now < b;
}

export function isQuietNow(s = getPushSettings(), at = new Date()): boolean {
  if (!s.quietEnabled) return false;
  return inQuietHoursZoned(s.quietHours, s.timezone, at);
}

/* ------------------------------------------------------------------ *
 * å€™é€‰ç­›é€‰
 * ------------------------------------------------------------------ */

export type Decision = { push: boolean; reason: string; urgent: boolean; route?: PushRoute | null };

export function decide(item: FreshItem, s: PushSettings, subHits: string[], route: PushRoute | null = null): Decision {
  if (matchesEntryNoise(item.title)) return { push: false, reason: "", urgent: false, route };
  if (s.aiFallbackMode !== "ignore_ai" && (item.aiKeep === false || item.kind === "noise")) {
    return { push: false, reason: "", urgent: false, route };
  }
  const routeTag = route ? `[${route.name}] ` : "";
  if (route && !route.instant) {
    return { push: false, reason: "", urgent: false, route };
  }
  if (s.prioritizeSubscribed && subHits.length > 0) {
    return { push: true, reason: routeTag + "ĞŸĞ¾Ğ´Ğ¿Ğ¸ÑĞºĞ°: " + subHits.join("/"), urgent: true, route };
  }
  if (s.instantOnCodes && item.codes.length > 0) return { push: true, reason: routeTag + "Ğ•ÑÑ‚ÑŒ ĞºĞ»ÑÑ‡/Ğ¿Ñ€Ğ¾Ğ¼Ğ¾ĞºĞ¾Ğ´", urgent: true, route };
  if (s.instantOnUrgent && URGENT.test(item.title) && item.score >= 40) {
    return { push: true, reason: routeTag + "ĞĞ³Ñ€Ğ°Ğ½Ğ¸Ñ‡ĞµĞ½Ğ¾ Ğ¿Ğ¾ Ğ²Ñ€ĞµĞ¼ĞµĞ½Ğ¸", urgent: true, route };
  }
  const scoreGate = route ? Math.max(s.instantScore, route.minScore) : s.instantScore;
  if (item.score >= scoreGate) return { push: true, reason: routeTag + "Ğ’Ñ‹ÑĞ¾ĞºĞ¸Ğ¹ Ğ±Ğ°Ğ»Ğ» " + Math.round(item.score), urgent: false, route };
  return { push: false, reason: "", urgent: false, route };
}

export function canEnterBatch(item: FreshItem, s: PushSettings, d: Decision): boolean {
  if (matchesEntryNoise(item.title)) return false;
  if (s.aiFallbackMode !== "ignore_ai" && (item.aiKeep === false || item.kind === "noise")) return false;
  // å·²é€šè¿‡ AI éªŒçœŸæˆ–å‘½ä¸­ç™½å«–/ç‰¹ä»·/å¼€æºä»»ä¸€é¢‘é“ä»·å€¼ä¿¡å·å³å¯è¿›æ”’æ‰¹ï¼Œä¸å†è¢«çº¯ä¸­æ–‡ DEAL_HINT å¡æ­»
  const hasSignal = item.aiKeep === true || hasValueSignal(item.title, item.kind);
  if (!hasSignal && !d.push) return false;
  const batchGate = d.route ? d.route.minScore : s.batchScore;
  return item.score >= batchGate || d.push;
}

/** è¿‘ N å°æ—¶å·²æ¨é€æ¡ç›®ï¼ˆå¸¦ canonical_id èšç±»é”®ï¼‰ï¼Œä¾› AI è¯­ä¹‰å»é‡ä¸è§„åˆ™å»é‡å…±ç”¨ã€‚ */
function recentPushedEntries(windowHours = 48): DedupCandidate[] {
  return all<{
    id: number;
    title: string;
    summary: string | null;
    urlKey: string | null;
    canonicalId: number | null;
    category: string | null;
    kind: string | null;
    publishedAt: string | null;
  }>(
    `SELECT id, title, summary, url_key AS urlKey, canonical_id AS canonicalId, category, kind,
            COALESCE(published_at, first_seen_at) AS publishedAt
       FROM items WHERE pushed_at IS NOT NULL AND pushed_at >= ?`,
    new Date(Date.now() - Math.max(windowHours, 6) * 3_600_000).toISOString(),
  );
}

function recentPushedSeeds(includeQueue = true): DedupeEntry[] {
  const rows = recentPushedEntries(24);
  if (!includeQueue || !queue.length) return rows;
  return [...rows, ...queue.map((q) => ({ title: q.item.title, canonicalId: q.item.canonicalId ?? null }))];
}

function pushedLastHour(): number {
  return (
    get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM items WHERE pushed_at IS NOT NULL AND pushed_at >= ?",
      new Date(Date.now() - 3_600_000).toISOString(),
    )?.n ?? 0
  );
}

/**
 * å³æ—¶é€šé“è¿™ä¸€è½®åˆ°åº•èƒ½å‘å‡ æ¡ã€å‡ æ¡è¦é¡ºå»¶è¿›æ”’æ‰¹ã€‚
 * é¢„è§ˆå’ŒçœŸå®æ¨é€å…±ç”¨è¿™ä¸€ä¸ªå‡½æ•°ï¼Œä¿è¯ã€Œç•Œé¢è¯´ä¼šå‘ 5 æ¡ã€å’Œå®é™…å‘å‡ºå»çš„ä¸€è‡´ã€‚
 */
export function planInstant(instantCount: number, s: PushSettings, usedThisHour: number): { send: number; defer: number; budget: number } {
  const budget = Math.max(0, s.maxPerHour - usedThisHour);
  const send = Math.min(instantCount, s.maxPerInstant, budget);
  return { send, defer: instantCount - send, budget };
}

/* ------------------------------------------------------------------ *
 * æ”’æ‰¹é˜Ÿåˆ—
 * ------------------------------------------------------------------ */

type QueueItem = { id: number; sourceId: string; item: FreshItem; subHits?: string[]; route?: PushRoute | null; reason?: string };
/** é˜Ÿåˆ—ä¸Šé™ï¼šåŸå®ç°æ˜¯ `slice(-200)` é™é»˜æˆªæ–­ï¼Œç°åœ¨è¶…é™ä¼šåˆ æœ€æ—§çš„å¹¶æ‰“æ—¥å¿—ã€‚ */
const QUEUE_LIMIT = 200;
/** åŒä¸€æ¡æœ€å¤šé‡è¯•å‡ æ¬¡ï¼šåˆ°é¡¶ååœ¨ push_pending é‡Œç•™ last_errorï¼Œä¸å†å…¥é˜Ÿï¼ˆé¿å…æ‰“çˆ†ä¸‹æ¸¸ï¼‰ã€‚ */
const MAX_SEND_ATTEMPTS = 8;
/**
 * è®¤é¢†ç§ŸæœŸï¼šè®¤é¢†åè¿™ä¹ˆä¹…è¿˜æ²¡å‘å‡ºå»çš„ï¼Œå…è®¸è¢«åˆ«çš„è¿›ç¨‹é‡æ–°è®¤é¢†ã€‚
 * å– 5 åˆ†é’Ÿæ˜¯ä¸ºäº†ã€Œè¿›ç¨‹å´©æºƒåä¸ç”¨äººå·¥æã€â€”â€”æ­£å¸¸ä¸€æ¬¡ flush åœ¨ç§’çº§å®Œæˆï¼Œç§ŸæœŸåªå…œå´©æºƒã€‚
 */
const CLAIM_TTL_MS = 5 * 60_000;
/** è®¤é¢†è€…æ ‡è¯†ï¼šå†™è¿› push_pending_claims ä¾¿äºæ’æŸ¥æ˜¯è°æ‹¿ç€ã€‚ */
const CLAIM_OWNER = `pid-${process.pid}`;
let queue: QueueItem[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let schedulerStarted = false;
/** é˜²æ­¢å®šæ—¶å™¨ä¸æ‰‹åŠ¨ã€Œç«‹å³å‘é€ã€å¹¶å‘è·‘ä¸¤éï¼ŒæŠŠåŒä¸€æ‰¹å‘ä¸¤æ¬¡ã€‚ */
let flushing = false;

/** é˜Ÿåˆ—é•¿åº¦ä»¥åº“ä¸ºå‡†ï¼šå†…å­˜é‚£ä»½åªæ˜¯æœ¬æ¬¡è¿›ç¨‹é‡Œçš„å‰¯æœ¬ï¼Œè·¨è¿›ç¨‹å†™å…¥çš„å¾…å‘è¡Œä¹Ÿå¿…é¡»ç®—è¿›æ¥ã€‚ */
export function queueSize(): number {
  return pushPendingStats().pending;
}

/**
 * é˜Ÿåˆ—è½åº“ï¼ˆè¡¨ `push_pending`ï¼Œè¿ç§» v35ï¼‰ã€‚
 *
 * ä»¥å‰ `queue` åªæ˜¯ä¸€ä¸ªå†…å­˜æ•°ç»„é‡Œ spliceï¼‰ï¼šè·¨è¿›ç¨‹å…¥åº“ / å…³æ‰å†æ‰“å¼€æ¨é€æ—¶ï¼Œå†…å­˜é‚£ä»½å¯èƒ½æ˜¯ç©ºçš„
 * è¶…è¿‡ 200 æ¡é™é»˜æˆªæ–­ã€è¿æ—¥å¿—éƒ½æ²¡æœ‰ã€‚ç°åœ¨æ¯æ¡å…¥é˜Ÿéƒ½å†™ä¸€è¡Œï¼Œå¯åŠ¨æ—¶æŒ‰è¡Œæ¢å¤ã€‚
 *
 * ç²’åº¦è¯´æ˜ï¼šè¿™ä¸ªé˜Ÿåˆ—æ˜¯**å…¨å±€å¹¿æ’­**é˜Ÿåˆ—ï¼Œä¸€æ¡å…ƒç´  = ä¸€ä¸ªæ¡ç›®ï¼ˆ`enqueue` æŒ‰ item_id å»é‡ï¼‰ï¼Œ
 * æ‰€ä»¥ `UNIQUE(item_id)` æ˜¯æ­£ç¡®çš„ï¼›é¢å‘å•ä¸ªç”¨æˆ·çš„æŠ•é€’èµ° user-push è‡ªå·±çš„
 * `user_push_deliveries` è¡¨ï¼ˆper user Ã— itemï¼‰ï¼Œä¸ç»è¿‡è¿™é‡Œã€‚
 */
type PendingRow = { row_id: number; item_id: number; source_id: string; payload: string; attempts: number };

function insertPending(entry: QueueItem): void {
  run(
    "INSERT OR IGNORE INTO push_pending (item_id, source_id, payload, attempts, created_at) VALUES (?, ?, ?, 0, ?)",
    entry.id,
    entry.sourceId,
    JSON.stringify({ item: entry.item, subHits: entry.subHits, route: entry.route ?? null, reason: entry.reason }),
    new Date().toISOString(),
  );
}

function removePending(itemIds: readonly number[]): void {
  if (!itemIds.length) return;
  const placeholders = itemIds.map(() => "?").join(",");
  run(`DELETE FROM push_pending WHERE item_id IN (${placeholders})`, ...itemIds);
  // è®¤é¢†è¡Œè·Ÿç€èµ°ï¼šå¦åˆ™åŒä¸€ item id å†æ¬¡å…¥é˜Ÿæ—¶ä¼šè¢«ä¸€æ¡è¿‡æœŸè®¤é¢†æŒ¡ä½ï¼ˆæœ€å¤šæŒ¡ä¸€ä¸ªç§ŸæœŸï¼‰
  run(`DELETE FROM push_pending_claims WHERE item_id IN (${placeholders})`, ...itemIds);
  // æ°¸ä¹…å¤±è´¥æ ‡è®°è·Ÿç€èµ°ï¼šå¦åˆ™åŒä¸€ item id å†æ¬¡å…¥é˜Ÿä¼šè¢«å®ƒæŒ¡ä½ï¼Œæ°¸è¿œå‘ä¸å‡ºå»
  run(`DELETE FROM push_permanent_failures WHERE item_id IN (${placeholders})`, ...itemIds);
}

/** é‡Šæ”¾è®¤é¢†ï¼ˆå‘é€å¤±è´¥è¦ç«‹åˆ»è®©ä¸‹ä¸€æ¬¡ flush èƒ½é‡è¯•ï¼Œä¸å¿…ç­‰ç§ŸæœŸåˆ°æœŸï¼‰ã€‚ */
function releaseClaims(itemIds: readonly number[]): void {
  if (!itemIds.length) return;
  const placeholders = itemIds.map(() => "?").join(",");
  run(`DELETE FROM push_pending_claims WHERE item_id IN (${placeholders})`, ...itemIds);
}
/**
 * å‘é€å¤±è´¥ï¼šæŒ‰ã€Œèƒ½ä¸èƒ½é‡è¯•ã€åˆ†å¼€å¤„ç†ï¼Œå¹¶è®° last_errorã€‚
 *
 * - **å¯é‡è¯•**ï¼ˆç½‘ç»œé”™è¯¯ / AbortSignal è¶…æ—¶ / 5xx / 429 é™æµï¼‰ï¼šattempts + 1 å›é˜Ÿï¼Œ
 *   åˆ° MAX_SEND_ATTEMPTS åä¸å†é‡è¯•ï¼ˆgivenUpï¼‰ã€‚
 * - **æ°¸ä¹…å¤±è´¥**ï¼ˆ4xxï¼š400 æ–‡æœ¬è¶…é™ã€401 toinen å¤±æ•ˆâ€03 bot è¢«è¸¢ã€404 chat ä¸å­˜åœ¨ï¼‰ï¼š
 *   **å®Œå…¨ä¸åŠ¨ attempts**ï¼Œåªè½ä¸€æ¡ push_pending_permanent_failuresj~Šë8.‹ù{¾™IŠúş˜xŞŠùR‚‹ÚîK™şKˆŞKÉ®XùZ[ŞûÈÀ¢¢Kº^X˜Ş‹ùK˜[›.y¨N{¹>iéÎiŠş8Î˜XŞ{Úî™IK¨ni[Nh›™Ù›¹khZK8™Ú.iÛşKˆ®KˆXˆ~jÚ>[‹8ŞûÈÎxëYÊZè>KÉ®Š*¾zé~‹ù°¢¢W6…VæF–æu7FG2‚’çW&ÖæVçFÇ”f–ÆVB[›nYÊhê˜™Ú.iÛşKˆ®i‹îzK®X{®iÚ^8 ¢ ¢¢‹ùNY¹î8Î‹ùˆ;Ş{º~{ºŞ˜xŞŠù^8Şy¨B—FVÒ–B™¸nYûÈkK˜^ZK‹J^Kˆî[{.X‹Kˆ®™™y¨N˜;ŞKˆŞYÊ˜xÎ™Ú.ûÈ8 ¢¢ğ¦gVæ7F–öâÖ&µVæF–ætf–ÇW&R†—FVÔ–G3¢&VFöæÇ’çVÖ&W%µÒÂW'#¢Væ¶æ÷vâ“¢6WCÆçVÖ&W#â°¢6öç7BÖW76vRÒ†W'"–ç7Fæ6VöbW'&÷"òW'"æÖW76vR¢7G&–ær†W'"’’ç6Æ–6RƒÂ3“°¢6öç7BW&ÖæVçBÒ—5W&ÖæVçEFVÆVI…µÉÉ½È¡•ÉÈ¤ì(€½¹ÍĞÉ•ÑÉå…‰±”€ô¹•ÜM•Ğñ¹Õµ‰•Èø ¤ì(€½¹ÍĞ¹½Ü€ô¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤ì(€Ñà  ¤€ôøì(€€€™½È€¡½¹ÍĞ¥Ñ•µ%½˜¥Ñ•µ%‘Ì¤ì(€€€€€ÉÕ¸ ‰UAQÁÕÍ¡}Á•¹‘¥¹œMP±…ÍÑ}•ÉÉ½È€ô€ü]!I¥Ñ•µ}¥€ô€üˆ°µ•ÍÍ…”°¥Ñ•µ%¤ì(€€€€€¥˜€¡Á•Éµ…¹•¹Ğ¤ì(€€€€€€€ÉÕ¸ (€€€€€€€€€%9MIP%9Q<ÁÕÍ¡}Á•Éµ…¹•¹Ñ}™…¥±ÕÉ•Ì€¡¥Ñ•µ}¥°•ÉÉ½È°™…¥±•‘}…Ğ¤Y1UL€ ü°€ü°€ü¤(€€€€€€€€€€=8=91%P¡¥Ñ•µ}¥¤<UAQMP•ÉÉ½È€ô•á±Õ‘•¹•ÉÉ½È°™…¥±•‘}…Ğ€ô•á±Õ‘•¹™…¥±•‘}…Ñ€°(€€€€€€€€€¥Ñ•µ%°(€€€€€€€€€µ•ÍÍ…”°(€€€€€€€€€¹½Ü°(€€€€€€€€¤ì(€€€€€€€½¹Ñ¥¹Õ”ì(€€€€€ô(€€€€€ÉÕ¸ ‰UAQÁÕÍ¡}Á•¹‘¥¹œMP…ÑÑ•µÁÑÌ€ô…ÑÑ•µÁÑÌ€¬€Ä]!I¥Ñ•µ}¥€ô€üˆ°¥Ñ•µ%¤ì(€€€€€½¹ÍĞÉ½Ü€ô•Ğñì…ÑÑ•µÁÑÌè¹Õµ‰•Èôø ‰M1P…ÑÑ•µÁÑÌI=4ÁÕÍ¡}Á•¹‘¥¹œ]!I¥Ñ•µ}¥€ô€üˆ°¥Ñ•µ%¤ì(€€€€€¥˜€ ¡É½Üü¹…ÑÑ•µÁÑÌ€üü€À¤€ğ5a}M9}QQ5AQL¤É•ÑÉå…‰±”¹…‘¡¥Ñ•µ%¤ì(€€€ô(€ô¤ì(€É•ÑÕÉ¸É•ÑÉå…‰±”ì)ô((¼¨¨(€¨ƒ–B¿–*£š^Û’î;¢†£¦3š‹–’7šr«–>G¦¦†ç–ŞËî?¦7¢¾W–"Ã’â+¦fCj¢†3Vg–r£¢†£¦3¾ò#–â˜±…ÍÑ}•ÉÉ½Ë¾ò'’úoš:Kš~—¾ò3’ö’â7–7–—¦b¾òl(€¨ƒšÂã’æ–’Ç¢Ò—¾ò Ñáã¾ò'j¢†3–B3š‚ßVg–r£¢†£¦3¾ò3–>«šb¿šÂã¢şs’â7–7¢şo––¶c¦b–"_(€¨ƒ¢şS–n{š‹–’7šv‡šVÃ’â;3–ŞËšRû–ò7šv‡šVÃ(€¨¼)•áÁ½ÉĞ™Õ¹Ñ¥½¸É•ÍÑ½É•A•¹‘¥¹œ ¤èìÉ•ÍÑ½É•è¹Õµ‰•Èì¥Ù•¹UÀè¹Õµ‰•Èôì(€½¹ÍĞÉ½İÌ€ô…±°ñì¥Ñ•µ}¥è¹Õµ‰•ÈìÍ½ÕÉ•}¥èÍÑÉ¥¹œìÁ…å±½…èÍÑÉ¥¹œì…ÑÑ•µÁÑÌè¹Õµ‰•Èôø (€€€M1PÀ¹¥Ñ•µ}¥°À¹Í½ÕÉ•}¥°À¹Á…å±½…°À¹…ÑÑ•µÁÑÌI=4ÁÕÍ¡}Á•¹‘¥¹œÀ(€€€€€]!I9=Pa%MQL€¡M1P€ÄI=4ÁÕÍ¡}Á•Éµ…¹•¹Ñ}™…¥±ÕÉ•Ì˜]!I˜¹¥Ñ•µ}¥€ôÀ¹¥Ñ•µ}¥¤(€€€€€=IH	dÀ¹¥M€°(€€¤ì(€½¹ÍĞÍ••¸€ô¹•ÜM•Ğ¡ÅÕ•Õ”¹µ…À ¡Ä¤€ôøÄ¹¥¤¤ì(€±•ĞÉ•ÍÑ½É•€ô€Àì(€±•Ğ¥Ù•¹UÀ€ô€Àì(€™½È€¡½¹ÍĞÉ½Ü½˜É½İÌ¤ì(€€€¥˜€¡É½Ü¹…ÑÑ•µÁÑÌ€øô5a}M9}QQ5AQL¤ì(€€€€€¥Ù•¹UÀ€¬ô€Äì(€€€€€½¹Ñ¥¹Õ”ì(€€€ô(€€€¥˜€¡Í••¸¹¡…Ì¡É½Ü¹¥Ñ•µ}¥¤¤½¹Ñ¥¹Õ”ì(€€€ÑÉäì(€€€€€½¹ÍĞÁ…ÉÍ•€ô)M=8¹Á…ÉÍ”¡É½Ü¹Á…å±½…¤…Ìì¥Ñ•´üèÉ•Í¡%Ñ•´ìÍÕ‰!¥ÑÌüèÍÑÉ¥¹mtìÉ½ÕÑ”üèAÕÍ¡I½ÕÑ”ğ¹Õ±°ìÉ•…Í½¸üèÍÑÉ¥¹œôì(€€€€€¥˜€ …Á…ÉÍ•ü¹¥Ñ•´¤Ñ¡É½Ü¹•ÜÉÉ½È ‰Á…å±½…ƒòë–ÂD¥Ñ•´ˆ¤ì(€€€€€Í••¸¹…‘¡É½Ü¹¥Ñ•µ}¥¤ì(€€€€€ÅÕ•Õ”¹ÁÕÍ ¡ì¥èÉ½Ü¹¥Ñ•µ}¥°Í½ÕÉ•%èÉ½Ü¹Í½ÕÉ•}¥°¥Ñ•´èÁ…ÉÍ•¹¥Ñ•´°ÍÕ‰!¥ÑÌèÁ…ÉÍ•¹ÍÕ‰!¥ÑÌ°É½ÕÑ”èÁ…ÉÍ•¹É½ÕÑ”€üü¹Õ±°°É•…Í½¸èÁ…ÉÍ•¹É•…Í½¸ô¤ì(€€€€€É•ÍÑ½É•€¬ô€Äì(€€€ô…Ñ €¡•ÉÈ¤ì(€€€€€€¼¼ƒ–v?¢†3nÓš:—–&Sš:'¾ò3–B›–"gš¾?š²‡–B¿–*£¦÷’òk–6‡–r£–º’â+¦vˆ(€€€€€½¹Í½±”¹•ÉÉ½È¡mÁÕÍ¡tÁÕÍ¡}Á•¹‘¥¹œƒ²°€‘íÉ½Ü¹¥Ñ•µ}¥‘ôƒšv„Á…å±½…ƒš6–v?¾ò3–ŞË–"ƒ¦fé€°•ÉÈ¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÈ¹µ•ÍÍ…”€èMÑÉ¥¹œ¡•ÉÈ¤¤ì(€€€€€É•µ½Ù•A•¹‘¥¹œ¡mÉ½Ü¹¥Ñ•µ}¥‘t¤ì(€€€ô(€ô(€É•ÑÕÉ¸ìÉ•ÍÑ½É•°¥Ù•¹UÀôì)ô((¼¨¨(€¨ƒ’î;–êO¦33–:–¶C¢º“¦Š7’âš&ç–ú–>Gšv‡n»(€¨(€¨ƒ–Ï¦R»’â¾òk–ë¦b–ş¦†ï¢¾ï–êO¾ò3’â7¢÷–>«’ş‡–B¿–*£š^Û¢¾ï¢şo––¶cj¦
’â’î÷ŠSŠS–B›–"g¢şo¢,ƒ–—–êO¢şo¢,ƒ–B¿–*£–B8(€¨ƒ¾ò#š"[šr³¢şo¢/–Ïš:'š:£¦–7š&O–ò¾ò'––¶c¦3šÊ‡šr'¢şg’êo¢†3¾ò3–º{¦f’âšv‡¦÷–>G’â7–ë–:ï(€¨(€¨ƒ–Ï¦R»’ê3¾òk–ş¦†ïšb¿–:–¶C¢º“¦Š–>«–hM1Pƒj¢¾w’â“’â«¢şo¢/¢÷–B3š^Û¢¾ï–"Ã–B3’âšv‡–B–>G’âš²‡¾òl(€¨ƒ¢şg¦3R£’âšv„%9MIPƒŠ˜M1PƒŠ˜=8=91%P<UAQƒŠ˜IQUI9%9€ƒ–g¢º“¦Š¢†£¾òh(€¨ƒ–>«¢š¢º“¦Š¢†3’â7šb¿3šr³¢şo¢/–"k–gj7¾ò3–>›’â’â«¢ş{š:—–ÂÇ¦'’â7–"Ã–ºšr¾ò!1%5}QQ1}5O¾ò'–"Ãšr–B8(€¨ƒ–¢ºã¢Š¯¦7šZÃ¢º“¦Š¾ò3¢şo¢/–Ò§šê’â7’òkVg’â/šÂã’æ–6‡’ö?j¢†3(€¨¼)•áÁ½ÉĞ½¹ÍĞAUM!}1%5}ME0€ô%9MIP%9Q<ÁÕÍ¡}Á•¹‘¥¹}±…¥µÌ€¡¥Ñ•µ}¥°±…¥µ•‘}…Ğ°±…¥µ•‘}‰ä¤(€€€€M1PÀ¹¥Ñ•µ}¥°€ü°€üI=4ÁÕÍ¡}Á•¹‘¥¹œÀ(€€€€€]!IÀ¹…ÑÑ•µÁÑÌ€ğ€ü(€€€€€€€99=Pa%MQL€ (€€€€€€€€€M1P€ÄI=4ÁÕÍ¡}Á•¹‘¥¹}±…¥µÌŒ(€€€€€€€€€€]!IŒ¹¥Ñ•µ}¥€ôÀ¹¥Ñ•µ}¥9Œ¹±…¥µ•‘}…Ğ€ø€ü(€€€€€€€€¤(€€€€€€€99=Pa%MQL€¡M1P€ÄI=4ÁÕÍ¡}Á•Éµ…¹•¹Ñ}™…¥±ÕÉ•Ì˜]!I˜¹¥Ñ•µ}¥€ôÀ¹¥Ñ•µ}¥¤(€€€€€=IH	dÀ¹¥M(€€€€€1%5%P€ü(€€€€=8=91%P¡¥Ñ•µ}¥¤<UAQMP±…¥µ•‘}…Ğ€ô•á±Õ‘•¹±…¥µ•‘}…Ğ°±…¥µ•‘}‰ä€ô•á±Õ‘•¹±…¥µ•‘}‰ä(€€€€IQUI9%9¥Ñ•µ}¥‘€ì()™Õ¹Ñ¥½¸±…¥µA•¹‘¥¹œ¡±¥µ¥Ğè¹Õµ‰•È¤èEÕ•Õ•%Ñ•µmtì(€¥˜€¡±¥µ¥Ğ€ğô€À¤É•ÑÕÉ¸mtì(€½¹ÍĞ¹½Ü€ô¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤ì(€½¹ÍĞÍÑ…±•	•™½É”€ô¹•Ü…Ñ”¡…Ñ”¹¹½Ü ¤€´1%5}QQ1}5L¤¹Ñ½%M=MÑÉ¥¹œ ¤ì(€½¹ÍĞ±…¥µ•‘%‘Ì€ô…±°ñì¥Ñ•µ}¥è¹Õµ‰•Èôø (€€€AUM!}1%5}ME0°(€€€¹½Ü°(€€€1%5}=]9H°(€€€5a}M9}QQ5AQL¸°(€€€ÍÑ…±•	•™½É”°(€€€±¥µ¥Ğ°(€€¤¹µ…À ¡É½Ü¤€ôøÉ½Ü¹¥Ñ•µ}¥¤ì(€¥˜€ …±…¥µ•‘%‘Ì¹±•¹Ñ ¤É•ÑÕÉ¸mtì(€½¹ÍĞÉ½İÌ€ô…±°ñì¥Ñ•µ}¥è¹Õµ‰•ÈìÍ½ÕÉ•}¥èÍÑÉ¥¹œìÁ…å±½…èÍÑÉ¥¹œì…ÑÑ•µÁÑÌè¹Õµ‰•Èôø (€€€M1P¥Ñ•µ}¥°Í½ÕÉ•}¥°Á…å±½…°…ÑÑ•µÁÑÌI=4ÁÕÍ¡}Á•¹‘¥¹œ]!I¥Ñ•µ}¥%8€ ‘í±…¥µ•‘%‘Ì¹µ…À  ¤€ôø€ˆüˆ¤¹©½¥¸ ˆ°ˆ¥ô¤=IH	d¥M€°(€€€€¸¸¹±…¥µ•‘%‘Ì°(€€¤ì(€½¹ÍĞ±…¥µ•èEÕ•Õ•%Ñ•µmt€ômtì(€™½È€¡½¹ÍĞÉ½Ü½˜É½İÌ¤ì(€€€ÑÉäì(€€€€€½¹ÍĞÁ…ÉÍ•€ô)M=8¹Á…ÉÍ”¡É½Ü¹Á…å±½…¤…Ìì¥Ñ•´üèÉ•Í¡%Ñ•´ìÍÕ‰!¥ÑÌüèÍÑÉ¥¹mtìÉ½ÕÑ”üèAÕÍ¡I½ÕÑ”ğ¹Õ±°ìÉ•…Í½¸üèÍÑÉ¥¹œôì(€€€€€¥˜€ …Á…ÉÍ•ü¹¥Ñ•´¤Ñ¡É½Ü¹•ÜÉÉ½È ‰Á…å±½…ƒòë–ÂD¥Ñ•´ˆ¤ì(€€€€€±…¥µ•¹ÁÕÍ ¡ì(€€€€€€€¥èÉ½Ü¹¥Ñ•µ}¥°(€€€€€€€Í½ÕÉ•%èÉ½Ü¹Í½ÕÉ•}¥°(€€€€€€€¥Ñ•´èÁ…ÉÍ•¹¥Ñ•´°(€€€€€€€ÍÕ‰!¥ÑÌèÁ…ÉÍ•¹ÍÕ‰!¥ÑÌ°(€€€€€€€É½ÕÑ”èÁ…ÉÍ•¹É½ÕÑ”€üü¹Õ±°°(€€€€€€€É•…Í½¸èÁ…ÉÍ•¹É•…Í½¸°(€€€€€ô¤ì(€€€ô…Ñ €¡•ÉÈ¤ì(€€€€€½¹Í½±”¹•ÉÉ½È¡mÁÕÍ¡tÁÕÍ¡}Á•¹‘¥¹œƒ²°€‘íÉ½Ü¹¥Ñ•µ}¥‘ôƒjÁ…å±½…ƒš6–6¾ò3–ŞË–"ƒ¦f›¦ °•ÉÈ¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÈ¹µ•ÍÍ…”€èMÑÉ¥¹œ¡•ÉÈ¤¤ì(€€€€€É•µ½Ù•A•¹‘¥¹œ¡mÉ½Ü¹¥Ñ•µ}¥‘t¤ì(€€€ô(€ô(€¥˜€¡±…¥µ•¹±•¹Ñ ¤ì(€€€€¼¼ƒ–¦b¦7–B7š¶šJcš:'¾ò+šb¿–"_–B7’â¦b–"_j¢ş{’â+š¢ª£š:#’â´(€€€½¹ÍĞ¥‘Ì€ô¹•ÜM•Ğ¡±…¥µ•¹µ…À ¡•¹ÑÉä¤€ôø•¹ÑÉä¹¥¤¤ì(€€€ÅÕ•Õ”€ôÅÕ•Õ”¹™¥±Ñ•È ¡•¹ÑÉä¤€ôø€…¥‘Ì¹¡…Ì¡•¹ÑÉä¹¥¤¤ì(€ô(€É•ÑÕÉ¸±…¥µ•ì)ô(¼¨¨(€¨ƒ¦b–"_’â+¢B÷–êOj–ú–>G–>G¦€¼ƒšRû–ò€¼ƒšÂã’æ–’Ç¢Ò—–v¢şG¾ò#¦v‹švü¿š:Kš~—R£¾ò'(€¨(€¨ƒ’â'’â«–Ï¦^·’â7–ë–:ï¾òh(€¨€´Á•¹‘¥¹ƒ¾òk¢şc¢÷–>G¾ò!…ÑÑ•µÁÑÌ€ğƒ’â+¦fC¾ò3’â“¢ª·–’B–æÛ¢şo–’Bj3¦b–"_7R£š"Üƒ¾òl(€¨€´¥Ù•¹UÁƒ¾òkšr³¢ş–>¿¦7¢¾W’â+¦fC¾ò!5a}M9}QQ5AQLƒš²‡¾ò'¾ò3–æÛ–r ÁÕÍ¡}Á•¹‘¥¹œƒ’úoš:Kš~—¾ò3’â7–7–>G¦€(€¨€´¥Ù•¹UÁƒ¾òkšr³¢ş–>¿¦7¢¾W’â+¦fC¾ò!5a}M9}QQ5AQLƒš²‡¾ò'¾ò3–æÛ–r ÁÕÍ¡}Á•¹‘¥¹œƒ’úoš:Kš~—¾ò3’â7–7–>G¦€(€¨€´¥Ù•¹UÁƒ¾òkšr³¢ş–>¿¦7¢¾W’â+¦fC¾ò!5a}M9}QQ5AQLƒš²‡¾ò'¾ò3–æÛ–r ÁÕÍ¡}Á•¹‘¥¹œƒ’úoš:Kš~—¾ò3’â7–7–>G¦€(€¨€´€Ñáàƒ¢şgÆï¦7ö»šŸ¦Rg¢¾¿¾ò3’âš²‡¦÷’â7¦7¢¾W¾ò3¢†3–B3š‚ßVgv–â˜±…ÍÑ}•ÉÉ½Ë(€¨ƒ–B;’â“’â«’î—–&7šÊ‡šr'’îï’öW–ë–>¾ò3’ê;šb¿3¦7ö»¦Rg’êšVÓš&ç–>G’â7–ë–:ï7–r£¦v‹švÿ’â+r/¢Ößšv—’â–"š¶–âã(€¨¼)•áÁ½ÉĞ™Õ¹Ñ¥½¸ÁÕÍ¡A•¹‘¥¹MÑ…ÑÌ ¤èìÁ•¹‘¥¹œè¹Õµ‰•Èì¥Ù•¹UÀè¹Õµ‰•ÈìÁ•Éµ…¹•¹Ñ±å…¥±•è¹Õµ‰•Èôì(€½¹ÍĞ±¥Ù”€ô€‰9=Pa%MQL€¡M1P€ÄI=4ÁÕÍ¡}Á•Éµ…¹•¹Ñ}™…¥±ÕÉ•Ì˜]!I˜¹¥Ñ•µ}¥€ôÁÕÍ¡}Á•¹‘¥¹œ¹¥Ñ•µ}¥¤ˆì(€½¹ÍĞÁ•¹‘¥¹œ€ô•Ğñì¸è¹Õµ‰•Èôø¡M1P=U9P ¨¤L¸I=4ÁÕÍ¡}Á•¹‘¥¹œ]!I…ÑÑ•µÁÑÌ€ğ€ü9€‘í±¥Ù•õ€°5a}M9}QQ5AQL¤ü¹¸€üü€Àì(€½¹ÍĞ¥Ù•¹UÀ€ô•Ğñì¸è¹Õµ‰•Èôø¡M1P=U9P ¨¤L¸I=4ÁÕÍ¡}Á•¹‘¥¹œ]!I…ÑÑ•µÁÑÌ€øô€ü9€‘í±¥Ù•õ€°5a}M9}QQ5AQL¤ü¹¸€üü€Àì(€€¼¼ƒ–>«šr$ÁÕÍ¡}Á•¹‘¥¹œƒ¦3¢şcšr'–¾ç–êS–ú–>G¢†3jš&7º_¾òkš‚¢ºÃš¾S–ú–>G¢†3šÒï–ú_’æšÊ‡š?’æ'¾ò!É•µ½Ù•A•¹‘¥¹œƒ’òkš*+’â“¢’â¢Öß–"ƒ¾ò$(€½¹ÍĞÁ•Éµ…¹•¹Ñ±å…¥±•€ô(€€€•Ğñì¸è¹Õµ‰•Èôø (€€€€€M1P=U9P ¨¤L¸I=4ÁÕÍ¡}Á•Éµ…¹•¹Ñ}™…¥±ÕÉ•Ì˜(€€€€€€€]!Ia%MQL€¡M1P€ÄI=4ÁÕÍ¡}Á•¹‘¥¹œÀ]!IÀ¹¥Ñ•µ}¥€ô˜¹¥Ñ•µ}¥¥€°(€€€€¤ü¹¸€üü€Àì(€É•ÑÕÉ¸ìÁ•¹‘¥¹œ°¥Ù•¹UÀ°Á•Éµ…¹•¹Ñ±å…¥±•ôì)ô((¼¨¨(€¨ƒš‹–’7R£¾òkšâ¦ë––¶c¦b–"_¾ò#š¢‡š.¢şo¢/¦7–B¿¾ò'¾ò3’â7–*£šVÃš6»–êO(€¨(€¨ƒ–ºkš^Û–f£’â;¢Â–ê›š‚–ş_’â¢Ößšâš:'¾òk–>«šâÅÕ•Õ•€ƒ’òkš*+’â+’â¢ö»šÖ/¢¾Wš2j™±ÕÍ ƒ–ºkš^Û–f£Vg–"Ã’â/’â¢ö»¾ò0(€¨ƒ–ºkš^Û–f£–"Ã
ç–B;R£šZÃjR£’ú/*Ûš–7–>G’âš²‡¾ò3¢Ş£R£’ú/’âË–FÏ’âS¦jûš~—(€¨¼)•áÁ½ÉĞ™Õ¹Ñ¥½¸É•Í•ÑAÕÍ¡EÕ•Õ•½ÉQ•ÍÑÌ ¤èÙ½¥ì(€ÅÕ•Õ”€ômtì(€¥˜€¡™±ÕÍ¡Q¥µ•È¤ì(€€€±•…ÉQ¥µ•½ÕĞ¡™±ÕÍ¡Q¥µ•È¤ì(€€€™±ÕÍ¡Q¥µ•È€ô¹Õ±°ì(€ô(€Í¡•‘Õ±•ÉMÑ…ÉÑ•€ô™…±Í”ì)ô()™Õ¹Ñ¥½¸ÑÉ¥µEÕ•Õ” ¤èÙ½¥ì(€¥˜€¡ÅÕ•Õ”¹±•¹Ñ €ğôEUU}1%5%P¤É•ÑÕÉ¸ì(€½¹ÍĞ‘É½Á½Õ¹Ğ€ôÅÕ•Õ”¹±•¹Ñ €´EUU}1%5%Pì(€€¼¼ƒ’â‹šrš^Ÿj¾òkšZÃšv‡n»šnÓ–>¿¢÷¢şc–ó–ú_š:£¾ò#–6?¢Â¢†»¢º“¾ò$(€½¹ÍĞ‘É½ÁÁ•èEÕ•Õ•%Ñ•µmt€ôÅÕ•Õ”¹ÍÁ±¥” À°‘É½Á½Õ¹Ğ¤ì(€É•µ½Ù•A•¹‘¥¹œ¡‘É½ÁÁ•¹µ…À ¡•¹ÑÉä¤€ôø•¹ÑÉä¹¥¤¤ì(€½¹Í½±”¹İ…É¸ (€€€mÁÕÍ¡tƒšRKš&ç¦b–"_¢Ú¢ş’â+¦f@€‘íEUU}1%5%Q÷¾ò3’â‹–òšrš^Ÿj€‘í‘É½Á½Õ¹Ñôƒšv‡¾ò#–:–nƒ¾òkšRKš&çª_–>–šÚ#–2[’â7–º3¾òm€€¬(€€€€€ƒ–>¿¢Â–’œµ…áA•É	…Ñ €¼µ…áA•É!½ÕÈƒš"[ò§~´‰…Ñ¡%¹Ñ•ÉÙ…±5¥»¾ò%€°(€€¤ì)ô((¼¨¨ƒ–—¦b¾ò#–¾ó–ë’úošÖ/¢¾W’â;¢şCîÓš:Kš~—’öÿR£¾ò'¾òk–#–:ï¦7¢B÷–êO¾ò3–7¢şo––¶c¦b–"_¾ò3šr–B;š2'’â+¦fC¢š:'šrš^Ÿj€¨¼)•áÁ½ÉĞ™Õ¹Ñ¥½¸•¹ÅÕ•Õ”¡•¹ÑÉ¥•ÌèEÕ•Õ•%Ñ•µmt¤èÙ½¥ì(€½¹ÍĞÍ••¸€ô¹•ÜM•Ğ¡ÅÕ•Õ”¹µ…À ¡Ä¤€ôøÄ¹¥¤¤ì(€½¹ÍĞ…‘‘•èEÕ•Õ•%Ñ•µmt€ômtì(€™½È€¡½¹ÍĞ”½˜•¹ÑÉ¥•Ì¤ì(€€€¥˜€¡Í••¸¹¡…Ì¡”¹¥¤¤½¹Ñ¥¹Õ”ì(€€€Í••¸¹…‘¡”¹¥¤ì(€€€…‘‘•¹ÁÕÍ ¡”¤ì(€ô(€¥˜€¡…‘‘•¹±•¹Ñ ¤ì(€€€€¼¼ƒ–#¢B÷–êO–7¢şo––¶c¾òk¢B÷–êO–’Ç¢Ò—jšv‡n»–º–>¿’â7–>G¾ò3’æ’â7¢÷–ë:Ã3–>G’ê’öšÊ‡¢ºÃ–öW4¿3¦7–B¿–B;¦7–’7–>G4(€€€Ñà  ¤€ôøì(€€€€€™½È€¡½¹ÍĞ•¹ÑÉä½˜…‘‘•¤¥¹Í•ÉÑA•¹‘¥¹œ¡•¹ÑÉä¤ì(€€€ô¤ì(€€€ÅÕ•Õ”¹ÁÕÍ  ¸¸¹…‘‘•¤ì(€€€ÑÉ¥µEÕ•Õ” ¤ì(€ô(€€¼¼ƒ–—¦b–6Ï†»’şwšr'–ºkš^Û–f£–r£¢ŞG¾òk–B›–"gšRKš&ç–Ï¦^·–B;–7š&O–òš"[¢Â–ê›–f£šfk’ê;–—¦b–B¿–*£š^Û¾ò3¦b–"_’òk’ânÓ¢êëv (€Í¡•‘Õ±•±ÕÍ  ¤ì)ô()™Õ¹Ñ¥½¸Í¡•‘Õ±•±ÕÍ  ¤èÙ½¥ì(€¥˜€¡™±ÕÍ¡Q¥µ•È¤É•ÑÕÉ¸ì(€½¹ÍĞÌ€ô•ÑAÕÍ¡M•ÑÑ¥¹Ì ¤ì(€¥˜€ …Ì¹•¹…‰±•ñğ€…ÁÕÍ¡¹…‰±•ñğÌ¹‰…Ñ¡%¹Ñ•ÉÙ…±5¥¸€ğô€À¤É•ÑÕÉ¸ì(€™±ÕÍ¡Q¥µ•È€ôÍ•ÑQ¥µ•½ÕĞ  ¤€ôøì(€€€™±ÕÍ¡Q¥µ•È€ô¹Õ±°ì(€€€€¼¼ƒ–ºkš^Û–f£šb¼Ù½¥‘€ƒ¢ÂR£j¾ò3šÊ‡šr'–rÃšZçš:—’ö<É•©•Ñ¥½»¾òk¢şg¦3šò?š:'’â’â¨…Ñ£¾ò0(€€€€¼¼ƒ¢º“¦Š’æ/–B;j’ê3š²‡–n{š~”€¼$ƒ–:ï¦7š*o¦Rg–ÂÇ’òk–>cš"@Õ¹¡…¹‘±•‘I•©•Ñ¥½¸ƒš*+šVÓ’â«¢şo¢/–â›¢ÖÃ(€€€Ù½¥™±ÕÍ¡	…Ñ  ¤(€€€€€€¹…Ñ  ¡•ÉÈèÕ¹­¹½İ¸¤€ôøì(€€€€€€€½¹Í½±”¹•ÉÉ½È ‰mÁÕÍ¡tƒšRKš&ç–Ë–"ß–ò–âàèˆ°•ÉÈ¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÈ¹µ•ÍÍ…”€èMÑÉ¥¹œ¡•ÉÈ¤¤ì(€€€€€ô¤(€€€€€€¹™¥¹…±±ä  ¤€ôøì(€€€€€€€Í¡•‘Õ±•±ÕÍ  ¤ì(€€€€€ô¤ì(€ô°Ì¹‰…Ñ¡%¹Ñ•ÉÙ…±5¥¸€¨€ØÁ|ÀÀÀ¤ì(€™±ÕÍ¡Q¥µ•È¹Õ¹É•˜ü¸ ¤ì)ô()™Õ¹Ñ¥½¸É•Í¡•‘Õ±•±ÕÍ  ¤èÙ½¥ì(€¥˜€¡™±ÕÍ¡Q¥µ•È¤ì(€€€±•…ÉQ¥µ•½ÕĞ¡™±ÕÍ¡Q¥µ•È¤ì(€€€™±ÕÍ¡Q¥µ•È€ô¹Õ±°ì(€ô(€Í¡•‘Õ±•±ÕÍ  ¤ì)ô()•áÁ½ÉĞ™Õ¹Ñ¥½¸ÍÑ…ÉÑAÕÍ¡M¡•‘Õ±•È ¤èÙ½¥ì(€Í¡•‘Õ±•ÉMÑ…ÉÑ•€ôÑÉÕ”ì(€½¹ÍĞÌ€ô•ÑAÕÍ¡M•ÑÑ¥¹Ì ¤ì(€¥˜€ …Ì¹•¹…‰±•ñğ€…ÁÕÍ¡¹…‰±•¤É•ÑÕÉ¸ì(€€¼¼ƒ–#š*+’â+š²‡¢şo¢/Vg’â/jšr«–>G¦¦†ç¢¾ï–n{šv—¾ò3–7š:K–ºkš^Û–f£¾òk–B›–"g¦7–B¿¶'’ê;š*+¦b–"_’â‹’ê(€½¹ÍĞìÉ•ÍÑ½É•°¥Ù•¹UÀô€ôÉ•ÍÑ½É•A•¹‘¥¹œ ¤ì(€¥˜€¡É•ÍÑ½É•¤½¹Í½±”¹±½œ¡mÁÕÍ¡tƒ’î8ÁÕÍ¡}Á•¹‘¥¹œƒš‹–’4€‘íÉ•ÍÑ½É•‘ôƒšv‡–ú–>Gšv‡n¹€¤ì(€¥˜€¡¥Ù•¹UÀ¤½¹Í½±”¹±½œ¡mÁÕÍ¡t€‘í¥Ù•¹UÁôƒšv‡–ŞË¢Ú¢ş¦7¢¾W’â+¦fC¾ò ‘í5a}M9}QQ5AQMôƒš²‡¾ò'¾ò3’şwVg–r ÁÕÍ¡}Á•¹‘¥¹œƒ’úoš:Kš~—¾ò3’â7–7–>G¦€¤ì(€Í¡•‘Õ±•±ÕÍ  ¤ì(€½¹Í½±”¹±½œ ‰mÁÕÍ¡tƒšRKš&ç¢Â–ê›–ŞË–B¿–*£¾ò3¦^Ó¦jP€ˆ€¬Ì¹‰…Ñ¡%¹Ñ•ÉÙ…±5¥¸€¬€ˆƒ–"¦J|ˆ¤ì)ô((¼¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨(€¨ƒšÚ#š¿î¢(€¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨¼()•áÁ½ÉĞ™Õ¹Ñ¥½¸Á…ÉÍ•¥5•Ñ„¡…¥I…ÜèÍÑÉ¥¹œğ¹Õ±°¤èì…¥-••Àè‰½½±•…¸ğ¹Õ±°ì…¥I•…Í½¸èÍÑÉ¥¹œğ¹Õ±°ôì(€¥˜€ ……¥I…Ü¤É•ÑÕÉ¸ì…¥-••Àè¹Õ±°°…¥I•…Í½¸è¹Õ±°ôì(€ÑÉäì(€€€½¹ÍĞÁ…ÉÍ•€ô)M=8¹Á…ÉÍ”¡…¥I…Ü¤…Ìì­••Àüè‰½½±•…¸ìÉ•…Í½¸üèÍÑÉ¥¹œôì(€€€É•ÑÕÉ¸ì(€€€€€…¥-••ÀèÑåÁ•½˜Á…ÉÍ•¹­••À€ôôô€‰‰½½±•…¸ˆ€üÁ…ÉÍ•¹­••À€è¹Õ±°°(€€€€€…¥I•…Í½¸èÑåÁ•½˜Á…ÉÍ•¹É•…Í½¸€ôôô€‰ÍÑÉ¥¹œˆ€˜˜Á…ÉÍ•¹É•…Í½¸¹ÑÉ¥´ ¤€üÁ…ÉÍ•¹É•…Í½¸¹ÑÉ¥´ ¤€è¹Õ±°°(€€€ôì(€ô…Ñ ì(€€€É•ÑÕÉ¸ì…¥-••Àè¹Õ±°°…¥I•…Í½¸è¹Õ±°ôì(€ô)ô()•áÁ½ÉĞ™Õ¹Ñ¥½¸¥Ñ•µ	±½¬¡Í½ÕÉ•%èÍÑÉ¥¹œ°¥ĞèÉ•Í¡%Ñ•´°ÌèAÕÍ¡M•ÑÑ¥¹Ì°Í•Äüè¹Õµ‰•È°ÍÕ‰!¥ÑÌèÍÑÉ¥¹mt€ômt¤èÍÑÉ¥¹mtì(€½¹ÍĞ±¥¹•ÌèÍÑÉ¥¹mt€ômtì(€½¹ÍĞÁÉ•™¥à€ôÍ•Ä€ôôôÕ¹‘•™¥¹•€ü€ˆˆ€èÍ•Ä€¬€ˆ¸€ˆì(€½¹ÍĞµ•Ñ„èÍÑÉ¥¹mt€ômÍ½ÕÉ•1…‰•°¡Í½ÕÉ•%¥tì(€½¹ÍĞ­¥¹‘Q…œ€ô¥Ğ¹­¥¹€˜˜¥Ğ¹­¥¹€„ôô€‰™É••‰¥”ˆ€˜˜¥Ğ¹­¥¹€„ôô€‰¹½¥Í”ˆ€ü€¡-%9}1	1}IUm¥Ğ¹­¥¹‘t€üü-%9}1	1m¥Ğ¹­¥¹…Ì½¹Ñ•¹Ñ-¥¹‘t¤€è¹Õ±°ì(€¥˜€¡­¥¹‘Q…œ¤µ•Ñ„¹ÁÕÍ ¡­¥¹‘Q…œ¤ì(€½¹ÍĞÁÉ¥”€ôÌ¹¥¹±Õ‘•AÉ¥”€ü™µÑAÉ¥”¡¥Ğ¤€è¹Õ±°ì(€¥˜€¡ÁÉ¥”¤µ•Ñ„¹ÁÕÍ ¡ÁÉ¥”¤ì(€¥˜€¡Ì¹¥¹±Õ‘•=‰Ñ…¥¸€˜˜¥Ğ¹½‰Ñ…¥¸€˜˜¥Ğ¹½‰Ñ…¥¸€„ôô€‰™É•”ˆ¤ì(€€€µ•Ñ„¹ÁÕÍ ¡=	Q%9}1	1}IUm¥Ğ¹½‰Ñ…¥¹t€üü=	Q%9}1	1m¥Ğ¹½‰Ñ…¥¸…Ì­•å½˜ÑåÁ•½˜=	Q%9}1	1t€üü¥Ğ¹½‰Ñ…¥¸¤ì(€ô(€¥˜€¡Ì¹¥¹±Õ‘••…‘±¥¹”¤ì(€€€½¹ÍĞ‘°€ô™µÑ•…‘±¥¹”¡¥Ğ¤ì(€€€¥˜€¡‘°¤µ•Ñ„¹ÁÕÍ ¡‘°¤ì(€ô(€¥˜€¡ÍÕ‰!¥ÑÌ¹±•¹Ñ ¤µ•Ñ„¹ÁÕÍ  ‹BBûBÓBÿBãFBëBÀè€ˆ€¬ÍÕ‰!¥ÑÌ¹©½¥¸ ˆ¼ˆ¤¤ì(€¥˜€¡‘•Ñ•Ñ1…¹œ¡¥Ğ¹Ñ¥Ñ±”¤€ôôô€‰•¸ˆ€˜˜Ì¹±…¹5½‘”€ôôô€‰…±°ˆ¤µ•Ñ„¹ÁÕÍ  ‰8ˆ¤ì(€¥˜€¡Ì¹¥¹±Õ‘•M½É”€˜˜¥Ğ¹Í½É”¤µ•Ñ„¹ÁÕÍ  ‹BGBÃBïBìè€ˆ€¬5…Ñ ¹É½Õ¹¡¥Ğ¹Í½É”¤¤ì((€±¥¹•Ì¹ÁÕÍ ¡ÁÉ•™¥à€¬¥Ğ¹Ñ¥Ñ±”¹Í±¥” À°€ÄÄÀ¤¤ì(€±¥¹•Ì¹ÁÕÍ  ˆ€€€ˆ€¬µ•Ñ„¹©½¥¸ ˆƒ
Ü€ˆ¤¤ì(€¥˜€¡Ì¹¥¹±Õ‘•¥I•…Í½¸€˜˜¥Ğ¹…¥I•…Í½¸¤±¥¹•Ì¹ÁÕÍ  ˆ€€ƒÂ~J„€ˆ€¬¥Ğ¹…¥I•…Í½¸¤ì(€¥˜€¡¥Ğ¹½‘•Ì¹±•¹Ñ ¤±¥¹•Ì¹ÁÕÍ  ˆ€€ƒBkBïF;F¿BëBûBĞè€ˆ€¬¥Ğ¹½‘•Ì¹©½¥¸ ˆ€¼€ˆ¤¤ì(€±¥¹•Ì¹ÁÕÍ  ˆ€€€ˆ€¬¥Ğ¹ÕÉ°¤ì(€É•ÑÕÉ¸±¥¹•Ìì)ô((¼¨¨(€¨Q•±•É…´ƒ’âšv‡šÚ#š¿j†³’â+¦fCšb¼€ĞÀäÛ¾ò#š2$UQ´ÄØƒ¦Vÿ–ê›º_¾ò1€¹±•¹Ñ¡€ƒ–>«’òk–?–’Ÿ’â7’òk–?–Â?¾ò'(€¨ƒ¢şg¦3š2$€ĞÀÀÀƒ–"¾ò3Vg–ƒ–6’â«–¶_²›j’ög¦?¦ÿ–7¢â§¢úçV3(€¨¼)•áÁ½ÉĞ½¹ÍĞ5a}5MM}!IL€ô€ĞÀÀÀì((¼¨¨(€¨ƒî·šº×š‚¦Šcj–º÷–ê›’â+V3¾ò#–ö‹–šƒÂ~N˜ƒî´€ÄÈ¼ÌÑƒ¾ò'(€¨ƒš&O–2š^Ûš2'–º¦ŠVg¾ò3šrî#š‚¦Šc’â–ºk’â7’òkšnÓ–º÷¾ò3š&’î—¦?–ëšv—jšº×¦Vÿ–ÂÇšb¿r–º{šº×¦Vÿj’â+V3(€¨¼)½¹ÍĞM59Q}!I}IMIY€ô€ÈĞì((¼¨¨ƒ’âšv‡šv‡n»šâËš~O––÷jš¶šZ¾ò#¢Ş¿RÇ–’Ğ€¬¥Ñ•µ	±½¬ƒj–ƒ¢†3¾ò'¾ò3–"šº×jšr–Â?’â7–>¿–"–6W’ö7€¨¼)•áÁ½ÉĞÑåÁ”	…Ñ¡M•µ•¹Ñ%Ñ•´€ôì¥è¹Õµ‰•ÈìÑ•áĞèÍÑÉ¥¹œôì((¼¨¨ƒ’âšº×–ú–>Gš¶šZ¾ò3’î—–>+–º–2–B¯jšv‡n¸¥ƒŠSŠPƒ–’Ç¢Ò—š2'šº×¦7¢¾W–£¦vƒ¢şg’â«šbƒ–Â€¨¼)•áÁ½ÉĞÑåÁ”	…Ñ¡M•µ•¹Ğ€ôìÑ•áĞèÍÑÉ¥¹œì¥Ñ•µ%‘Ìè¹Õµ‰•Émtôì((¼¨¨ƒî·šº×š‚¦Šc¾òk–>«šr'rj–"š"C–’kšº×š^Ûš&7–ë:Ã¾ò3¦š[šº×’î7Ûšb¿–:šv—j‰…Ñ¡Q¥Ñ±—€¨¼)™Õ¹Ñ¥½¸Í•µ•¹Ñ!•…‘•È¡¥¹‘•àè¹Õµ‰•È°Ñ½Ñ…°è¹Õµ‰•È°Ñ¥Ñ±”èÍÑÉ¥¹œ¤èÍÑÉ¥¹œì(€É•ÑÕÉ¸¥¹‘•à€ôôô€À€üÑ¥Ñ±”€èƒÂ~N˜ƒBŸBÃFFF0€‘í¥¹‘•à€¬€Åô¼‘íÑ½Ñ…±õ€ì)ô((¼¨¨(€¨ƒšRKš&çš¶šZš2$¨«šv‡n»¢úçV0¨«–"šº×(€¨(€¨ƒ’âë’î’æ#–ş¦†ï–"¾òiÍ•¹‘5•ÍÍ…•€ƒš¶šZ¢Ú€ĞÀäØƒš^ØQ•±•É…´ƒnÓš:—–nx!QQ@€ĞÀÃ¾ò3šVÓš&ç’âšv‡¦÷–>G’â7–ë–:ï¾ò0(€¨ƒ¢0µ…áA•É	…Ñ ƒ¦îc¢º“–"À€ÈÃš¾?’â¨‰±½¬ƒ–>#–â›š‚¦Š`¿šv—šê@¿–"šVÀ½$ƒBRÄ¿–Gš6‹‚½UI3¾ò3šî‡š&ç¢öïšbOšê‹–ë(€¨(€¨ƒ–"šÎW¾òk–>«–r£šv‡n»’æ/¦^Ó–"¾ò#îw’â7–r£’â’â«šv‡n»j–ƒ¢†3’â·¦^Ó–"¾ò'¾ò3šº×–ê?’şwš2¾ò3š¾?šºÔƒŠ&±¥µ¥Ó(€¨ƒ¢şS–n{–ó¦3–â›’â+3¢şg’âšº×–2–B¯–N«’êl¥Ñ•µ%“7ŠSŠS–>G¦šZçš6»š¶“š2'šº×–>7¦š#îOšzs¾òh(€¨ƒš"C–*šº×jšv‡n»–dÁÕÍ¡•‘}…Ğƒ–æÛ–"ƒ–ú–>G¢†3¾ò3–’Ç¢Ò—šº×jšv‡n»Vg–r£¦b–"_¦3¦7¢¾W¾ò0(€¨ƒš&’î—–ŞËš"C–*šº×jšv‡n»îw’â7’òk¢Š¯¦7–>G(€¨(€¨ƒ–>«šr'’âšº×š^Û¢úO–ë’â;š^ŸjmÑ¥Ñ±”°€ˆˆ°€¸¸¹‰±½­Ít¹©½¥¸ ‰q¸ˆ¤¹ÑÉ¥´ ¥€ƒ¦C–¶_¢*’â¢Ğ(€¨ƒ¾ò#š‚¦Šc¦ë¢†3šv‡n»’æ/¦^Ó’â’â«¦ë¢†3¾ò3îO–Âû’â7Vg¦ë¢†3¾ò'(€¨¼)•áÁ½ÉĞ™Õ¹Ñ¥½¸ÍÁ±¥Ñ	…Ñ¡%¹Ñ½M•µ•¹ÑÌ (€Ñ¥Ñ±”èÍÑÉ¥¹œ°(€¥Ñ•µÌèÉ•…‘½¹±ä	…Ñ¡M•µ•¹Ñ%Ñ•µmt°(€±¥µ¥Ğ€ô5a}5MM}!IL°(¤è	…Ñ¡M•µ•¹Ñmtì(€¥˜€ …¥Ñ•µÌ¹±•¹Ñ ¤É•ÑÕÉ¸mtì(€½¹ÍĞÉ½ÕÁÌè	…Ñ¡M•µ•¹Ñ%Ñ•µmumt€ômtì(€±•ĞÕÉÉ•¹Ğè	…Ñ¡M•µ•¹Ñ%Ñ•µmt€ômtì(€±•ĞÕÉÉ•¹Ñ1•¸€ô€Àì(€™½È€¡½¹ÍĞ¥Ñ•´½˜¥Ñ•µÌ¤ì(€€€€¼¼ƒšâËš~O¦Vÿ–ê˜€ôƒš‚¦Š`€¬ƒ’â’â«¦ë¢†0€¬ƒšv‡n»š¶šZ€¬ƒšv‡n»’æ/¦^Ój¦ë¢†3¾ò#š¾?–’k’âšv‡–’h€Èƒ’â«–¶_²›¾ò$(€€€½¹ÍĞ¡•…‘•É1•¸€ôÉ½ÕÁÌ¹±•¹Ñ €ôôô€À€ü5…Ñ ¹µ…à¡Ñ¥Ñ±”¹±•¹Ñ °M59Q}!I}IMIY¤€èM59Q}!I}IMIYì(€€€½¹ÍĞ¹•áÑ1•¸€ô¡•…‘•É1•¸€¬€È€¬ÕÉÉ•¹Ñ1•¸€¬¥Ñ•´¹Ñ•áĞ¹±•¹Ñ €¬€È€¨ÕÉÉ•¹Ğ¹±•¹Ñ ì(€€€¥˜€¡ÕÉÉ•¹Ğ¹±•¹Ñ €˜˜¹•áÑ1•¸€ø±¥µ¥Ğ¤ì(€€€€€É½ÕÁÌ¹ÁÕÍ ¡ÕÉÉ•¹Ğ¤ì(€€€€€ÕÉÉ•¹Ğ€ômtì(€€€€€ÕÉÉ•¹Ñ1•¸€ô€Àì(€€€ô(€€€ÕÉÉ•¹Ğ¹ÁÕÍ ¡¥Ñ•´¤ì(€€€ÕÉÉ•¹Ñ1•¸€¬ô¥Ñ•´¹Ñ•áĞ¹±•¹Ñ ì(€ô(€¥˜€¡ÕÉÉ•¹Ğ¹±•¹Ñ ¤É½ÕÁÌ¹ÁÕÍ ¡ÕÉÉ•¹Ğ¤ì(€É•ÑÕÉ¸É½ÕÁÌ¹µ…À ¡É½ÕÀ°¥¹‘•à¤€ôø€¡ì(€€€Ñ•áĞèmÍ•µ•¹Ñ!•…‘•È¡¥¹‘•à°É½ÕÁÌ¹±•¹Ñ °Ñ¥Ñ±”¤°€ˆˆ°É½ÕÀ¹µ…À ¡¥Ñ•´¤€ôø¥Ñ•´¹Ñ•áĞ¤¹©½¥¸ ‰q¹q¸ˆ¥t¹©½¥¸ ‰q¸ˆ¤¹ÑÉ¥´ ¤°(€€€¥Ñ•µ%‘ÌèÉ½ÕÀ¹µ…À ¡¥Ñ•´¤€ôø¥Ñ•´¹¥¤°(€ô¤¤ì)ô((¼¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨(€¨ƒ–6Ïš^Ûš:£¦(€¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨¼()•áÁ½ÉĞ…Íå¹Œ™Õ¹Ñ¥½¸ÁÕÍ¡%¹ÍÑ…¹Ğ¡Í½ÕÉ•%èÍÑÉ¥¹œ°™É•Í èÉ•Í¡%Ñ•µmt¤èAÉ½µ¥Í”ñ¹Õµ‰•Èøì(€½¹ÍĞÌ€ô•ÑAÕÍ¡M•ÑÑ¥¹Ì ¤ì(€¥˜€ …Ì¹•¹…‰±•ñğ€…ÁÕÍ¡¹…‰±•ñğ½¹™¥œ¹ÁÕÍ¡¡…¹¹•°€„ôô€‰Ñ•±•É…´ˆ¤É•ÑÕÉ¸€Àì(€¥˜€ …½¹™¥œ¹Ñ•±•É…µ	½ÑQ½­•¸ñğ€…½¹™¥œ¹Ñ•±•É…µ¡…Ñ%¤É•ÑÕÉ¸€Àì(€¥˜€ …™É•Í ¹±•¹Ñ ¤É•ÑÕÉ¸€Àì((€½¹ÍĞÉÕ±•Ì€ô±½…‘Ñ¥Ù•	±½­IÕ±•Ì ¤ì(€½¹ÍĞÍÕ‰-•åİ½É‘Ì€ô…±°ñì­•åİ½ÉèÍÑÉ¥¹œôø ‰M1P­•åİ½ÉI=4ÍÕ‰ÍÉ¥ÁÑ¥½¹Ìˆ¤¹µ…À ¡È¤€ôøÈ¹­•åİ½É¤ì(€½¹ÍĞ…¹‘¥‘…Ñ•Ì€ô™É•Í ¹™¥±Ñ•È ¡¥Ğ¤€ôøì(€€€¥˜€¡¥Í	±½­•¡ì€¸¸¹¥Ğ°Í½ÕÉ•%ô°ÉÕ±•Ì¤¤É•ÑÕÉ¸™…±Í”ì(€€€É•ÑÕÉ¸Á…ÍÍ•ÍAÕÍ¡¥±Ñ•ÉÌ¡ì€¸¸¹¥Ğ°Í½ÕÉ•%ô°Ì¤ì(€ô¤ì(€½¹ÍĞ‘•‘ÕÁ•È€ôÌ¹‘•‘ÕÁ•	åQ¥Ñ±”€ü¹•ÜQ¥Ñ±••‘ÕÁ•È¡…¹‘¥‘…Ñ•Ì°É••¹ÑAÕÍ¡•‘M••‘Ì¡ÑÉÕ”¤¤€è¹Õ±°ì((€½¹ÍĞ¥¹ÍÑ…¹Ğèì¥ĞèÉ•Í¡%Ñ•´ìÉ•…Í½¸èÍÑÉ¥¹œìÍÕ‰!¥ÑÌèÍÑÉ¥¹mtìÉ½ÕÑ”èAÕÍ¡I½ÕÑ”ğ¹Õ±°õmt€ômtì(€½¹ÍĞ‰…Ñ¡•èEÕ•Õ•%Ñ•µmt€ômtì(€½¹ÍĞÅÕ¥•Ğ€ô¥ÍEÕ¥•Ñ9½Ü¡Ì¤ì(€½¹ÍĞ¡…ÍI½ÕÑ•Ì€ôÌ¹É½ÕÑ•Ìü¹Í½µ” ¡È¤€ôøÈ¹•¹…‰±•¤ì((€™½È€¡½¹ÍĞ¥Ğ½˜…¹‘¥‘…Ñ•Ì¤ì(€€€¥˜€¡‘•‘ÕÁ•Èü¹¥ÍÕÁ±¥…Ñ”¡¥Ğ¤¤½¹Ñ¥¹Õ”ì(€€€½¹ÍĞÍÕ‰!¥ÑÌ€ôµ…Ñ¡MÕ‰ÍÉ¥ÁÑ¥½¹Ì¡¥Ğ°ÍÕ‰-•åİ½É‘Ì¤ì(€€€½¹ÍĞÉ½ÕÑ”€ô¡…ÍI½ÕÑ•Ì€üµ…Ñ¡AÕÍ¡I½ÕÑ”¡¥Ğ°Ì¹É½ÕÑ•Ì¤€è¹Õ±°ì(€€€½¹ÍĞ€ô‘•¥‘”¡¥Ğ°Ì°ÍÕ‰!¥ÑÌ°É½ÕÑ”¤ì((€€€¥˜€¡¹ÁÕÍ €˜˜€…ÅÕ¥•Ğ¤ì(€€€€€¥¹ÍÑ…¹Ğ¹ÁÕÍ ¡ì¥Ğ°É•…Í½¸è¹É•…Í½¸°ÍÕ‰!¥ÑÌ°É½ÕÑ”ô¤ì(€€€€€‘•‘ÕÁ•Èü¹µ…É­M••¸¡¥Ğ¤ì(€€€€€½¹Ñ¥¹Õ”ì(€€€ô(€€€¥˜€¡ÅÕ¥•Ğ€˜˜Ì¹ÅÕ¥•ÑÑ¥½¸€ôôô€‰‘É½Àˆ¤½¹Ñ¥¹Õ”ì(€€€¥˜€¡…¹¹Ñ•É	…Ñ ¡¥Ğ°Ì°¤¤ì(€€€€€‰…Ñ¡•¹ÁÕÍ ¡ì(€€€€€€€¥è¥Ğ¹¥°(€€€€€€€Í½ÕÉ•%°(€€€€€€€¥Ñ•´è¥Ğ°(€€€€€€€ÍÕ‰!¥ÑÌ°(€€€€€€€É½ÕÑ”°(€€€€€€€É•…Í½¸è¹É•…Í½¸ñğ€¡É½ÕÑ”€ül‘íÉ½ÕÑ”¹¹…µ•õt€€è€ˆˆ¤€¬€‹BHƒBÿBûBÓBÇBûFBëBÔˆ°(€€€€€ô¤ì(€€€€€‘•‘ÕÁ•Èü¹µ…É­M••¸¡¥Ğ¤ì(€€€ô(€ô((€€¼¼$ƒ¢¾·’æ'–:ï¦7–s–êW¾òk¢–"g¢kÆïš*O’â7–"Ãj3–B3šÒï–*£’â7–B3š:«¢ú{7¾ò#–š®d	1ƒ–’ë–ƒ¦–’Ÿ’òk–F`ƒj–6–ƒ7¢¾ÓšÎW¾ò$(€¥˜€¡¥¹ÍÑ…¹Ğ¹±•¹Ñ ñğ‰…Ñ¡•¹±•¹Ñ ¤ì(€€€½¹ÍĞÑ…É•ÑÌ€ôl¸¸¹¥¹ÍÑ…¹Ğ¹µ…À ¡à¤€ôøà¹¥Ğ¤°€¸¸¹‰…Ñ¡•¹µ…À ¡Ä¤€ôøÄ¹¥Ñ•´¥tì(€€€½¹ÍĞì¥¹Ñ•É•ÁÑ•ô€ô…İ…¥Ğ™¥±Ñ•ÉAÕÍ¡ÕÁ±¥…Ñ•Í]¥Ñ¡¤ (€€€€€Ñ…É•ÑÌ¹µ…À ¡¥Ğ¤€ôø€¡ì(€€€€€€€¥è¥Ğ¹¥°(€€€€€€€Ñ¥Ñ±”è¥Ğ¹Ñ¥Ñ±”°(€€€€€€€ÍÕµµ…Éäè¥Ğ¹ÍÕµµ…Éä€üü¹Õ±°°(€€€€€€€­¥¹è¥Ğ¹­¥¹€üü¹Õ±°°(€€€€€€€…Ñ•½Éäè¥Ğ¹…Ñ•½Éä€üü¹Õ±°°(€€€€€€€…¹½¹¥…±%è¥Ğ¹…¹½¹¥…±%€üü¹Õ±°°(€€€€€ô¤¤°(€€€€€É••¹ÑAÕÍ¡•‘¹ÑÉ¥•Ì¡•Ñ¥M•ÑÑ¥¹Ì ¤¹…¥•‘ÕÁ]¥¹‘½İ!½ÕÉÌ¤°(€€€€¤ì(€€€¥˜€¡¥¹Ñ•É•ÁÑ•¹±•¹Ñ ¤ì(€€€€€½¹ÍĞ‘É½Á%‘Ì€ô¹•ÜM•Ğ¡¥¹Ñ•É•ÁÑ•¹µ…À ¡à¤€ôøà¹¥Ñ•´¹¥¤¤ì(€€€€€™½È€¡±•Ğ¤€ô¥¹ÍÑ…¹Ğ¹±•¹Ñ €´€Äì¤€øô€Àì¤€´ô€Ä¤ì(€€€€€€€¥˜€¡‘É½Á%‘Ì¹¡…Ì¡¥¹ÍÑ…¹Ñm¥t„¹¥Ğ¹¥¤¤¥¹ÍÑ…¹Ğ¹ÍÁ±¥”¡¤°€Ä¤ì(€€€€€ô(€€€€€™½È€¡±•Ğ¤€ô‰…Ñ¡•¹±•¹Ñ €´€Äì¤€øô€Àì¤€´ô€Ä¤ì(€€€€€€€¥˜€¡‘É½Á%‘Ì¹¡…Ì¡‰…Ñ¡•‘m¥t„¹¥Ñ•´¹¥¤¤‰…Ñ¡•¹ÍÁ±¥”¡¤°€Ä¤ì(€€€€€ô(€€€€€½¹Í½±”¹±½œ¡mÁÕÍ¡t€‘íÍ½ÕÉ•%‘ô$ƒ¢¾·’æ'–:ï¦7š.›š"¨€‘í¥¹Ñ•É•ÁÑ•¹±•¹Ñ¡ôƒšv‡¦7–’5€¤ì(€€€ô(€ô((€¥˜€¡‰…Ñ¡•¹±•¹Ñ €˜˜Ì¹‰…Ñ¡%¹Ñ•ÉÙ…±5¥¸€ø€À¤•¹ÅÕ•Õ”¡‰…Ñ¡•¤ì(€¥˜€¡ÅÕ¥•Ğ€˜˜€¡¥¹ÍÑ…¹Ğ¹±•¹Ñ ñğ‰…Ñ¡•¹±•¹Ñ ¤¤ì(€€€½¹Í½±”¹±½œ (€€€€€mÁÕÍ¡tƒ¦vg¦îcš^ÛšºÔ€‘íÌ¹ÅÕ¥•Ñ!½ÕÉÍ÷¾ò ‘íÌ¹ÅÕ¥•ÑÑ¥½¸€ôôô€‰‘É½Àˆ€ü€‹–ŞË¢ŞÏ¢şˆ€è€‹¢ö³–—šRKš&ä€ˆ€¬‰…Ñ¡•¹±•¹Ñ €¬€ˆƒšv„‰÷¾ò%€°(€€€€¤ì(€ô((¼¼ƒ–6Ïš^Û¦k¦O¢Š¯’â+¦fCš"«š:'jšv‡n»’â7¢÷’â‹¾òk¦f7êŸ¢şošRKš&ç¦b–"_¾ò3š2'–Â?š^Û¦Šw–ê›š‹š‹–>G(€€¼¼ƒšRKš&ç–Ï¦^·š^Û–º’î³’î7Vg–r£¦b–"_¦3¾ò#V3¦v‹šbû’ë3¦b–"_’â´8ƒšv‡7¾ò'¾ò3–>¿š&/–*£3®/–6Ï–>G¦šRKš&ç7(€½¹ÍĞÕÍ•‘Q¡¥Í!½ÕÈ€ôÁÕÍ¡•‘1…ÍÑ!½ÕÈ ¤ì(€½¹ÍĞÁ±…¸€ôÁ±…¹%¹ÍÑ…¹Ğ¡¥¹ÍÑ…¹Ğ¹±•¹Ñ °Ì°ÕÍ•‘Q¡¥Í!½ÕÈ¤ì(€½¹ÍĞÁ¥­•€ô¥¹ÍÑ…¹Ğ¹Í±¥” À°Á±…¸¹Í•¹¤ì(€½¹ÍĞ½Ù•É™±½Ü€ô¥¹ÍÑ…¹Ğ¹Í±¥”¡Á±…¸¹Í•¹¤ì(€¥˜€¡½Ù•É™±½Ü¹±•¹Ñ ¤ì(€€€•¹ÅÕ•Õ”¡½Ù•É™±½Ü¹µ…À ¡ì¥Ğ°É•…Í½¸°ÍÕ‰!¥ÑÌ°É½ÕÑ”ô¤€ôø€¡ì¥è¥Ğ¹¥°Í½ÕÉ•%°¥Ñ•´è¥Ğ°ÍÕ‰!¥ÑÌ°É½ÕÑ”°É•…Í½¸ô¤¤¤ì(€€€½¹Í½±”¹±½œ (€€€€€mÁÕÍ¡t€‘íÍ½ÕÉ•%‘ôƒ–6Ïš^Û¢Ú¦f@€‘í½Ù•É™±½Ü¹±•¹Ñ¡ôƒšv‡¢ö³šRKš&ç¾ò#š¾?¢ö»–6Ïš^Û’â+¦f@€‘íÌ¹µ…áA•É%¹ÍÑ…¹Ñôƒšv‡¾ò3šr³–Â?š^Û–&§’ög¦Šw–ê˜€‘íÁ±…¸¹‰Õ‘•Ñôƒšv‡¾ò%€°(€€€€¤ì(€ô(€¥˜€ …Á¥­•¹±•¹Ñ ¤É•ÑÕÉ¸€Àì((€±•ĞÍ•¹Ğ€ô€Àì(€™½È€¡½¹ÍĞì¥Ğ°É•…Í½¸°ÍÕ‰!¥ÑÌ°É½ÕÑ”ô½˜Á¥­•¤ì(€€€½¹ÍĞÁÉ•™¥à€ôÉ½ÕÑ”ü¹¡•…‘•È€üÉ½ÕÑ”¹¡•…‘•È€¬€ˆƒ
Ü€ˆ€èÌ¹ÕÍÑ½µ!•…‘•È€üÌ¹ÕÍÑ½µ!•…‘•È€¬€ˆƒ
Ü€ˆ€è€‹Šj„ƒBwBûBËBÃF<ƒFBÃBßBÓBÃFBÀƒ
Ü€ˆì(€€€½¹ÍĞ±¥¹•Ì€ômÁÉ•™¥à€¬É•…Í½¸°€ˆˆ°€¸¸¹¥Ñ•µ	±½¬¡Í½ÕÉ•%°¥Ğ°Ì°Õ¹‘•™¥¹•°ÍÕ‰!¥ÑÌ¥tì(€€€½¹ÍĞÑ•áĞ€ô±¥¹•Ì¹©½¥¸ ‰q¸ˆ¤ì(€€€ÑÉäì(€€€€€…İ…¥ĞÍ•¹‘Q•±•É…´¡Ñ•áĞ¤ì(€€€€€½¹ÍĞ¹½Ü€ô¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤ì(€€€€€ÉÕ¸ ‰UAQ¥Ñ•µÌMPÁÕÍ¡•‘}…Ğ€ô€ü°Ñ¥Ñ±•}­•ä€ô€ü]!I¥€ô€üˆ°¹½Ü°Ñ¥Ñ±•-•ä¡¥Ğ¹Ñ¥Ñ±”¤°¥Ğ¹¥¤ì(€€€€€±½AÕÍ  ‰¥¹ÍÑ…¹Ğˆ°m¥Ğ¹¥‘t°Ñ•áĞ°€Ä°ÑÉÕ”°¹Õ±°°É•…Í½¸¤ì(€€€€€Í•¹Ğ€¬ô€Äì(€€€ô…Ñ €¡•ÉÈ¤ì(€€€€€½¹ÍĞµÍœ€ô•ÉÈ¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÈ¹µ•ÍÍ…”€èMÑÉ¥¹œ¡•ÉÈ¤ì(€€€€€½¹Í½±”¹•ÉÉ½È ‰mÁÕÍ¡tƒ–6Ïš^Ûš:£¦–’Ç¢Ò”èˆ°µÍœ¤ì(€€€€€±½AÕÍ  ‰¥¹ÍÑ…¹Ğˆ°m¥Ğ¹¥‘t°Ñ•áĞ°€À°™…±Í”°µÍœ°É•…Í½¸¤ì(€€€€€‰É•…¬ì(€€€ô(€ô(€¥˜€¡Í•¹Ğ¤½¹Í½±”¹±½œ ‰mÁÕÍ¡t€ˆ€¬Í½ÕÉ•%€¬€ˆƒ–6Ïš^Ûš:£¦€ˆ€¬Í•¹Ğ€¬€ˆƒšv„ˆ¤ì(€É•ÑÕÉ¸Í•¹Ğì)ô((¼¨¨ƒ’úo–B;–>À$ƒ¢†—–º‡¦b–"_¢ÂR£¾òk–¾ç–"k–º‡–º3¦k¢ş–Âkšr«š:£¦¢şjšv‡n»¢›–>G’âš²‡š:£¦–"“–ºk€¨¼)•áÁ½ÉĞ…Íå¹Œ™Õ¹Ñ¥½¸ÁÕÍ¡I•Ù¥•İ•‘	å%‘Ì¡Í½ÕÉ•%èÍÑÉ¥¹œ°¥Ñ•µ%‘Ìè¹Õµ‰•Émt¤èAÉ½µ¥Í”ñ¹Õµ‰•Èøì(€¥˜€ …¥Ñ•µ%‘Ì¹±•¹Ñ ¤É•ÑÕÉ¸€Àì(€½¹ÍĞÌ€ô•ÑAÕÍ¡M•ÑÑ¥¹Ì ¤ì(€¥˜€ …Ì¹•¹…‰±•ñğ€…Ì¹ÁÕÍ¡™Ñ•É	…­™¥±°ñğ€…ÁÕÍ¡¹…‰±•¤É•ÑÕÉ¸€Àì((€½¹ÍĞÁ €ô¥Ñ•µ%‘Ì¹µ…À  ¤€ôø€ˆüˆ¤¹©½¥¸ ˆ°ˆ¤ì(€½¹ÍĞÉ½İÌ€ô…±°ñì(€€€¥è¹Õµ‰•Èì(€€€Ñ¥Ñ±”èÍÑÉ¥¹œì(€€€ÍÕµµ…ÉäèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÕÉ°èÍÑÉ¥¹œì(€€€…Ñ•½ÉäèÍÑÉ¥¹œğ¹Õ±°ì(€€€­¥¹èÍÑÉ¥¹œğ¹Õ±°ì(€€€Í½É”è¹Õµ‰•Èì(€€€½‘•ÌèÍÑÉ¥¹œì(€€€ÁÉ¥”è¹Õµ‰•Èğ¹Õ±°ì(€€€¥Í}™É•”è¹Õµ‰•Èì(€€€½‰Ñ…¥¸èÍÑÉ¥¹œğ¹Õ±°ì(€€€•áÁ¥É•Í}…ĞèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÁÕ‰±¥Í¡•‘}…ĞèÍÑÉ¥¹œğ¹Õ±°ì(€€€…¤èÍÑÉ¥¹œğ¹Õ±°ì(€€€…¹½¹¥…±}¥è¹Õµ‰•Èğ¹Õ±°ì(€ôø (€€€M1P¥°Ñ¥Ñ±”°ÍÕµµ…Éä°ÕÉ°°…Ñ•½Éä°­¥¹°Í½É”°½‘•Ì°ÁÉ¥”°¥Í}™É•”°½‰Ñ…¥¸°•áÁ¥É•Í}…Ğ°ÁÕ‰±¥Í¡•‘}…Ğ°…¤°…¹½¹¥…±}¥(€€€€€€I=4¥Ñ•µÌ]!I¥%8€ ‘íÁ¡ô¤9ÍÑ…ÑÕÌ€ô€…Ñ¥Ù”œ9ÁÕÍ¡•‘}…Ğ%L9U11€°(€€€€¸¸¹¥Ñ•µ%‘Ì°(€€¤ì(€¥˜€ …É½İÌ¹±•¹Ñ ¤É•ÑÕÉ¸€Àì((€½¹ÍĞ™É•Í èÉ•Í¡%Ñ•µmt€ôÉ½İÌ¹µ…À ¡È¤€ôøì(€€€±•Ğ½‘•ÌèÍÑÉ¥¹mt€ômtì(€€€ÑÉäì(€€€€€½‘•Ì€ô)M=8¹Á…ÉÍ”¡È¹½‘•Ì€üü€‰mtˆ¤…ÌÍÑÉ¥¹mtì(€€€ô…Ñ ì(€€€€€½‘•Ì€ômtì(€€€ô(€€€½¹ÍĞ…¥5•Ñ„€ôÁ…ÉÍ•¥5•Ñ„¡È¹…¤¤ì(€€€É•ÑÕÉ¸ì(€€€€€¥èÈ¹¥°(€€€€€Ñ¥Ñ±”èÈ¹Ñ¥Ñ±”°(€€€€€ÕÉ°èÈ¹ÕÉ°°(€€€€€Í½É”èÈ¹Í½É”°(€€€€€½‘•Ì°(€€€€€•áÁ¥É•ÍĞèÈ¹•áÁ¥É•Í}…Ğ°(€€€€€ÁÕ‰±¥Í¡•‘ĞèÈ¹ÁÕ‰±¥Í¡•‘}…Ğ°(€€€€€ÁÉ¥”èÈ¹ÁÉ¥”°(€€€€€¥ÍÉ•”èÈ¹¥Í}™É•”€ôôô€Ä°(€€€€€…¥-••Àè…¥5•Ñ„¹…¥-••À°(€€€€€…¥I•…Í½¸è…¥5•Ñ„¹…¥I•…Í½¸°(€€€€€­¥¹èÈ¹­¥¹°(€€€€€…Ñ•½ÉäèÈ¹…Ñ•½Éä°(€€€€€½‰Ñ…¥¸èÈ¹½‰Ñ…¥¸°(€€€€€ÍÕµµ…ÉäèÈ¹ÍÕµµ…Éä°(€€€€€…¹½¹¥…±%èÈ¹…¹½¹¥…±}¥°(€€€ôì(€ô¤ì((€É•ÑÕÉ¸ÁÕÍ¡%¹ÍÑ…¹Ğ¡Í½ÕÉ•%°™É•Í ¤ì)ô((¼¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨(€¨ƒšRKš&çš:£¦¾ò#–>G¦–&7’ê7š²‡–n{š~”ƒšršZÃ*Ûš€¼ƒšršZÃ–Æ?¢R÷¢¾4€¼ƒšršZÃš:£¦¢–"g¾ò$(€¨€´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´´€¨¼()•áÁ½ÉĞ…Íå¹Œ™Õ¹Ñ¥½¸™±ÕÍ¡	…Ñ ¡™½É”€ô™…±Í”¤èAÉ½µ¥Í”ñ¹Õµ‰•Èøì(€¥˜€ …ÅÕ•Õ”¹±•¹Ñ €˜˜ÁÕÍ¡A•¹‘¥¹MÑ…ÑÌ ¤¹Á•¹‘¥¹œ€ôôô€À¤É•ÑÕÉ¸€Àì(€€¼¼ƒ–ºkš^Û–f£’â+š&/–*£3®/–6Ï–>G¦7j–>¿¢÷–B3š^Û¢šš"C¾òk–B3’âš^Û–"ï–>«šX¢º“’âš²‡¾ò1™±ÕÍ£¾ò3–B›–"g–B3’âš&ç’òk¢Š¯–>G’â“š²„(€¥˜€¡™±ÕÍ¡¥¹œ¤É•ÑÕÉ¸€Àì(€™±ÕÍ¡¥¹œ€ôÑÉÕ”ì(€ÑÉäì(€€€É•ÑÕÉ¸…İ…¥Ğ™±ÕÍ¡	…Ñ¡%¹¹•È¡™½É”¤ì(€ô™¥¹…±±äì(€€€™±ÕÍ¡¥¹œ€ô™…±Í”ì(€ô)ô()…Íå¹Œ™Õ¹Ñ¥½¸™±ÕÍ¡	…Ñ¡%¹¹•È¡™½É”è‰½½±•…¸¤èAÉ½µ¥Í”ñ¹Õµ‰•Èøì(€¥˜€ …ÅÕ•Õ”¹±•¹Ñ €˜˜ÁÕÍ¡A•¹‘¥¹MÑ…ÑÌ ¤¹Á•¹‘¥¹œ€ôôô€À¤É•ÑÕÉ¸€Àì(€½¹ÍĞÌ€ô•ÑAÕÍ¡M•ÑÑ¥¹Ì ¤ì(€¥˜€ …Ì¹•¹…‰±•ñğ€…ÁÕÍ¡¹…‰±•¤É•ÑÕÉ¸€Àì(€¥˜€ …™½É”€˜˜¥ÍEÕ¥•Ñ9½Ü¡Ì¤¤É•ÑÕÉ¸€Àì((€½¹ÍĞ‰Õ‘•Ğ€ô5…Ñ ¹µ…à À°Ì¹µ…áA•É!½ÕÈ€´ÁÕÍ¡•‘1…ÍÑ!½ÕÈ ¤¤ì(€¥˜€ …‰Õ‘•Ğ¤É•ÑÕÉ¸€Àì((€€¼¼ƒ’î;–êO¦3¢º“¦Š¾ò#’â7šb¿’î;––¶cšVÃî¦0ÍÁ±¥—¾ò'¾òk¢Ş£¢şo¢/–—–êL€¼ƒ–Ïš:'–7š&O–òš:£¦š^Û¾ò3––¶c¦
’î÷–>¿¢÷šb¿¦ëj(€½¹ÍĞÉ…İQ…­”€ô±…¥µA•¹‘¥¹œ¡5…Ñ ¹µ¥¸¡Ì¹µ…áA•É	…Ñ °‰Õ‘•Ğ¤¤ì(€¥˜€ …É…İQ…­”¹±•¹Ñ ¤É•ÑÕÉ¸€Àì(€€¼¼ƒ¢º“¦Š–ŞËî?š.ÿ–"Ã¾òk’î;¢şg¦3–ò–/’â7º‡š*o’î’æ#¦Rg¾ò1™¥¹…±±äƒ¦÷¢šš*+¢şcšÊ‡š"C–*–’Bj¢º“¦Š¦+šRûš:'¾ò0(€€¼¼ƒ–B›–"g¢şg’êošv‡n»¢š¶'’â’â«šr¾ò Ôƒ–"¦J¾ò'š&7–>¿¢÷¢Š¯¦7¢¾W–ò–âã’æ’â7¢÷–7–K–"ÀÙ½¥™±ÕÍ¡	…Ñ  ¥€(€€¼¼ƒ–>cš"@Õ¹¡…¹‘±•‘I•©•Ñ¥½»¾ò#–ºkš^Û–f£¦
¢úç’æ¢†—’ê…Ñ£¾ò3¢şg¦3–s’ö?¦+šRû¾ò'(€ÑÉäì(€€€É•ÑÕÉ¸…İ…¥Ğ‘•±¥Ù•É±…¥µ•‘	…Ñ ¡É…İQ…­”°Ì¤ì(€ô™¥¹…±±äì(€€€É•±•…Í•±…¥µÌ¡É…İQ…­”¹µ…À ¡Ä¤€ôøÄ¹¥¤¤ì(€ô)ô((¼¨¨(€¨ƒ¢º“¦Š’æ/–B;j–£¦£–Ş—’ös¾òk’ê3š²‡–n{š~”ƒŠHƒš‚¦Š`½$ƒ–:ï¦4ƒŠHƒš2'šv‡n»¢úçV3–"šºÔƒŠHƒ¦Cšº×–>G¦–æÛ¦Cšº×¢B÷–êO(€¨ƒ¢º“¦ŠRÇ¢ÂR£šZçj™¥¹…±±äƒî’â¦+šRû¾ò3¢şg¦3’â7–ş¾ò#’æ’â7¢¾—¾ò'¢«–ŞÄÉ•±•…Í•±…¥µÏ(€¨¼)…Íå¹Œ™Õ¹Ñ¥½¸‘•±¥Ù•É±…¥µ•‘	…Ñ ¡É…İQ…­”èEÕ•Õ•%Ñ•µmt°ÌèAÕÍ¡M•ÑÑ¥¹Ì¤èAÉ½µ¥Í”ñ¹Õµ‰•Èøì(€€¼¼ƒ’ê3š²‡–n{š~”¾ò3¦ÿ–73¦b–"_¶'–úšr¦^Ó¢Š¯R£š"ß–Ï¦^´€¼ƒ–*ƒ’ê–Æ?¢R÷¢¾4€¼ƒ–B;–>À$ƒ–"“¦v{š?–"§7’î7Û–>G–ë–:ì(€½¹ÍĞ¥‘Ì€ôÉ…İQ…­”¹µ…À ¡Ä¤€ôøÄ¹¥¤ì(€½¹ÍĞÁ €ô¥‘Ì¹µ…À  ¤€ôø€ˆüˆ¤¹©½¥¸ ˆ°ˆ¤ì(€½¹ÍĞ‘‰I½İÌ€ô…±°ñì(€€€¥è¹Õµ‰•Èì(€€€Í½ÕÉ•}¥èÍÑÉ¥¹œì(€€€Ñ¥Ñ±”èÍÑÉ¥¹œì(€€€ÍÕµµ…ÉäèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÕÉ°èÍÑÉ¥¹œì(€€€…Ñ•½ÉäèÍÑÉ¥¹œğ¹Õ±°ì(€€€­¥¹èÍÑÉ¥¹œğ¹Õ±°ì(€€€Í½É”è¹Õµ‰•Èì(€€€½‘•ÌèÍÑÉ¥¹œì(€€€ÁÉ¥”è¹Õµ‰•Èğ¹Õ±°ì(€€€¥Í}™É•”è¹Õµ‰•Èì(€€€½‰Ñ…¥¸èÍÑÉ¥¹œğ¹Õ±°ì(€€€•áÁ¥É•Í}…ĞèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÁÕ‰±¥Í¡•‘}…ĞèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÁÕÍ¡•‘}…ĞèÍÑÉ¥¹œğ¹Õ±°ì(€€€ÍÑ…ÑÕÌèÍÑÉ¥¹œì(€€€…¤èÍÑÉ¥¹œğ¹Õ±°ì(€€€…¹½¹¥…±}¥è¹Õµ‰•Èğ¹Õ±°ì(€ôø (€€€M1P¥°Í½ÕÉ•}¥°Ñ¥Ñ±”°ÍÕµµ…Éä°ÕÉ°°…Ñ•½Éä°­¥¹°Í½É”°½‘•Ì°ÁÉ¥”°¥Í}™É•”°½‰Ñ…¥¸°•áÁ¥É•Í}…Ğ°ÁÕ‰±¥Í¡•‘}…Ğ°ÁÕÍ¡•‘}…Ğ°ÍÑ…ÑÕÌ°…¤°…¹½¹¥…±}¥(€€€€€€I=4¥Ñ•µÌ]!I¥%8€ ‘íÁ¡ô¥€°€(€€€€¸¸¹¥‘Ì°(€€¤ì(€½¹ÍĞÉ½İ5…À€ô¹•Ü5…À¡‘‰I½İÌ¹µ…À ¡È¤€ôømÈ¹¥°Ét¤¤ì(€½¹ÍĞÉÕ±•Ì€ô±½…‘Ñ¥Ù•	±½­IÕ±•Ì ¤ì(€½¹ÍĞÍÕ‰-•åİ½É‘Ì€ô…±°ñì­•åİ½ÉèÍÑÉ¥¹œôø ‰Í•±•Ğ­•åİ½É™É½´ÍÕ‰ÍÉ¥ÁÑ¥½¹Ìˆ¤¹µ…À ¡È¤€ôøÈ¹­•åİ½É¤ì(€½¹ÍĞ¡…ÍI½ÕÑ•Ì€ôÌ¹É½ÕÑ•Ìü¹Í½µ” ¡È¤€ôøÈ¹•¹…‰±•¤ì((€½¹ÍĞÉ•™É•Í¡•èEÕ•Õ•%Ñ•µmt€ômtì(€™½È€¡½¹ÍĞÄ½˜É…İQ…­”¤ì(€€€½¹ÍĞÈ€ôÉ½İ5…À¹•Ğ¡Ä¹¥¤ì(€€€€¼¼ƒ¢.”ã^[{.KˆŞZÙYÊûÈZh.kX¾ŠùRşh˜¾XªXŠ™šNûÈh‰n[{.X[>™zÒş[{.hêûÈÎ‹{>‹ø~ûÉ¾ˆº^iŠşYÊ[©>KŠŞX‰KŠ^jÎhÈiÈikx«nh˜xŞj8 ¢–b‚"ÇÂ"ç7FGW2ÓÒ&7F—fR"ÇÂ"çW6†VEöBÓÒçVÆÂ’6öçF–çVS°¢–b†—4&Æö6¶VB‡"Â'VÆW2’’6öçF–çVS°¢ÆWB6öFW3¢7G&–æuµÒÒµÓ°¢G'’°¢6öFW2Ò¥4ôâç'6R‡"æ6öFW2óò%µÒ"’27G&–æuµÓ°¢Ò6F6‚°¢6öFW2ÒµÓ°¢Ğ¢6öç7B”ÖWFÒ'6T”ÖWF‡"æ’“°¢6öç7Bg&W6ƒ¢g&W6„—FVÒÒ°¢–C¢"æ–BÀ¢F—FÆS¢"çF—FÆRÀ¢W&Ã¢"çW&ÂÀ¢66÷&S¢"ç66÷&RÀ¢6öFW2À¢W‡—&W4C¢"æW‡—&W5öBÀ¢V&Æ—6†VDC¢"çV&Æ—6†VEöBÀ¢&–6S¢"ç&–6RÀ¢—4g&VS¢"æ—5ög&VRÓÓÒÀ¢”¶VW¢”ÖWFæ”¶VWÀ¢•&V6öã¢”ÖWFæ•&V6öâÀ¢¶–æC¢"æ¶–æBÀ¢6FVv÷'“¢"æ6FVv÷'’À¢ö'F–ã¢"æö'F–âÀ¢7VÖÖ'“¢"ç7VÖÖ'’À¢6æöæ–6Ä–C¢"æ6æöæ–6Åö–BÀ¢Ó°¢–b‚76W5W6„f–ÇFW'2‡²ââæg&W6‚Â6÷W&6T–C¢"ç6÷W&6Uö–BÒÂ2’’6öçF–çVS°¢6öç7B7V$†—G2ÒÖF6…7V'67&—F–öç2†g&W6‚Â7V$¶W—v÷&G2“°¢6öç7B&÷WFRÒ†5&÷WFW2òÖF6…W6…&÷WFR†g&W6‚Â2ç&÷WFW2’¢çVÆÃ°¢6öç7BBÒFV6–FR†g&W6‚Â2Â7V$†—G2Â&÷WFR“°¢–b‚6äVçFW$&F6‚†g&W6‚Â2ÂB’’6öçF–çVS°¢&Vg&W6†VBçW6‚‡²–C¢"æ–BÂ6÷W&6T–C¢"ç6÷W&6Uö–BÂ—FVÓ¢g&W6‚Â7V$†—G2Â&÷WFRÂ&V6öã¢ç&V6öâÒ“°¢Ğ ¢ÆWBF¶RÒ&Vg&W6†VC°¢–b‡2æFVGWT'•F—FÆRbb&Vg&W6†VBæÆVæwF‚’°¢6öç7BVçG&–W2Ò&Vg&W6†VBæÖ‚‡’Óâ‡²F—FÆS¢æ—FVÒçF—FÆRÂÒ’“°¢6öç7BFVGWW"ÒæWrF—FÆTFVGWW"†VçG&–W2Â&V6VçEW6†VE6VVG2†fÇ6R’“°¢F¶RÒµÓ°¢f÷"†6öç7BVçG'’öbVçG&–W2’°¢–b†FVGWW"æ—4GWÆ–6FR†VçG'’’’6öçF–çVS°¢FVGWW"æÖ&µ6VVâ†VçG'’“°¢F¶RçW6‚†VçG'’ç“°¢Ğ¢Ğ¢òò’ŠúŞK˜Xë¾˜xŞûÉ®iI.h›Xù˜X˜ŞXhŞKˆî[{.hê˜Šë[Ù^jùNZûKˆjÊûÈÎ™‹.8ÎYÎkK¾XªKˆŞYÎhê®‹éî8Ş˜xŞZHŞ‹Ûx+€¢–b‡F¶RæÆVæwF‚’°¢6öç7B²–çFW&6WFVBÒÒv—Bf–ÇFW%W6„GWÆ–6FW5v—F„’€¢F¶RæÖ‚‡’Óâ‡°¢–C¢æ–BÀ¢F—FÆS¢æ—FVÒçF—FÆRÀ¢7VÖÖ'“¢æ—FVÒç7VÖÖ'’óòçVÆÂÀ¢¶–æC¢æ—FVÒæ¶–æBóòçVÆÂÀ¢6FVv÷'“¢æ—FVÒæ6FVv÷'’óòçVÆÂÀ¢6æöæ–6Ä–C¢æ—FVÒæ6æöæ–6Ä–BóòçVÆÂÀ¢Ò’’À¢&V6VçEW6†VDVçG&–W2†vWD•6WGF–æw2‚’æ”FVGWv–æF÷t†÷W'2’À¢“°¢–b†–çFW&6WFVBæÆVæwF‚’°¢6öç7BG&÷–G2ÒæWr6WB†–çFW&6WFVBæÖ‚‡‚’Óâ‚æ—FVÒæ–B’“°¢F¶RÒF¶Ræf–ÇFW"‚‡’ÓâG&÷–G2æ†2‡æ–B’“°¢6öç6öÆRæÆör†·W6…ÒiI.h›’’ŠúŞK˜Xë¾˜xŞhºnhŠ¢G¶–çFW&6WFVBæÆVæwF‡ÒiÚ˜xŞZHÖ“°¢Ğ¢Ğ¢òò‹ùh›˜xÎŠ*¾K¨ÎjÊY¹îiúRòXë¾˜xŞhÊhèy¨NiÚyºîKˆŞKÉ®XhŞXùûÉ®h¨®Zè>KºÎy¨N[è^XùŠÎXŠhèûÈÎXŠ¾yYYÊŠ˜xÎXùh‰X;^[€¢6öç7BF¶T–G2ÒæWr6WB‡F¶RæÖ‚‡’Óâæ–B’“°¢6öç7BF—66&FVBÒ&uF¶Ræf–ÇFW"‚‡’ÓâF¶T–G2æ†2‡æ–B’’æÖ‚‡’Óâæ–B“°¢–b†F—66&FVBæÆVæwF‚’&VÖ÷fUVæF–ær†F—66&FVB“°¢–b‚F¶RæÆVæwF‚’&WGW&â°¢òòjøşiÚiÚyºîXXk‹.iù>h‰KˆYÙ~xºÎz¸¾jÚ>ih~ûÉ¾‹zşyKZKN[îK¨îZè>Kˆ¾™Ú.˜*>KˆiÚûÈÎXˆ~jë^i{nKˆŞˆ;ŞŠ*¾Xˆ~[È ¢6öç7B&VæFW&VC¢&F6…6VvÖVçD—FVÕµÒÒF¶RæÖ‚‡Â’’Óâ°¢6öç7BÆ–æW3¢7G&–æuµÒÒµÓ°¢–b††5&÷WFW2bbç&÷WFR’Æ–æW2çW6‚†²G·ç&÷WFRæ†VFW"ÇÂç&÷WFRææÖWÕÖ“°¢Æ–æW2çW6‚‚ââæ—FVÔ&Æö6²‡ç6÷W&6T–BÂæ—FVÒÂ2Â’²Âç7V$†—G2óòµÒ’“°¢&WGW&â²–C¢æ–BÂFW‡C¢Æ–æW2æ¦ö–â‚%Æâ"’Ó°¢Ò“°¢6öç7B&F6…F—FÆRÒ2æ7W7FöÔ†VFW ¢òG·2æ7W7FöÔ†VFW'Ò+r
-íM­‚G·F¶RæÆVæwF‡Ò– ¢¢	ù:b	İí-½Rİ]íM­‚‚G·F¶RæÆVæwF‡Ò–°¢òòhÈiÚyºî‹ëyXÎXˆ~jë^ûÈKˆjëR(šBÔ…ôÔU54tUô4„%>ûÈûÉ®Xú®iÈKˆjë^i{nKˆîiz~ŠÎK‹®˜	ZÙ~ˆ¨.Kˆˆ{@¢6öç7B6VvÖVçG2Ò7Æ—D&F6„–çFõ6VvÖVçG2†&F6…F—FÆRÂ&VæFW&VBÂÔ…ôÔU54tUô4„%2“°¢6öç7B'”–BÒæWrÖ‡F¶RæÖ‚‡’Óâ·æ–BÂÒ’“° ¢ÆWB6VçD6÷VçBÒ°¢f÷"†6öç7B¶–æFW‚Â6VvÖVçEÒöb6VvÖVçG2æVçG&–W2‚’’°¢6öç7B6VvÖVçD—FV×2Ò6VvÖVçBæ—FVÔ–G2æÖ‚†–B’Óâ'”–BævWB†–B’“°¢6öç7B6VvÖVçD–G2Ò6VvÖVçD—FV×2æÖ‚‡’Óâæ–B“°¢–b‡6VvÖVçBçFW‡BæÆVæwF‚âÔ…ôÔU54tUô4„%2bb6VvÖVçD–G2æÆVæwF‚ÓÓÒ’°¢òòXÙ^KŠ®iÚyºîˆz®[{[‹h^™[şûÈÎXˆ~KˆŞXªûÉ®xZ~j~XùX{®Xë¾8.hÚ.iÚ^KˆiÚiˆîzîy¨BC²Æ7EöW'&÷.ûÈkK˜^ZK‹J^ûÈûÈÀ¢òòjùN™Ù›¹KŠ.hè[Ë®ûÈÎK™şˆ;ŞYÊ™Ú.iÛşKˆ®yÈ¾Šx8 ¢6öç6öÆRçv&â€¢·W6…ÒiÚyºâG·6VvÖVçD–G5³×ÒXÙ^iÚjÚ>ihrG·6VvÖVçBçFW‡BæÆVæwF‡ÒZÙ~zÊnûÈÎ‹h^‹ørG´Ô…ôÔU54tUô4„%7ŞûÈÎXúşˆ;ŞŠ*²FVÆVw&Òh¹.{¹ÖÀ¢“°¢Ğ¢G'’°¢v—B6VæEFVÆVw&Ò‡6VvÖVçBçFW‡B“°¢6öç7Bæ÷rÒæWrFFR‚’çFô•4õ7G&–ær‚“°¢òòXù˜h‰X©şYâ¢®z¸¾X‹²¢®‰Ş[©>ûÈYÎKˆKŠ®K¨¾XªûÈûÉ®XŠ[è^XùŠÂ²XŠŠêNš(b²j~ŠëW6†VEöNûÈÎXú®™(Zû’¢®iÊÎjëR¢®y¨NiÚyºî8 ¢òò[Jk¨>z©~Xú2Ò8ÆfWF6‚‹ùNY¹î8ŞX‹8ÎK¨¾XªhùKªN8ŞK˜¾™{NûÈÎ[{.{¸şXè¾X‹iÈ[şûÉ°¢òò‹ùjë^z©~Xú>˜xÎŠ*¾iØhèûÈÎzyşiÉşX‹iÉşYîYÎKˆiÚKÉ®Š*¾˜xŞikŠêNš(nXhŞXùKˆjÊ(	N(	Nhê˜ŠúŞK˜iŠòBÖÆV7BÖöæ6^ûÈÀ¢òòŠxFö72öFWÆ÷’æÖN8Îhê˜ŠúŞK˜8Ş8 ¢G‚‚‚’Óâ°¢f÷"†6öç7Böb6VvÖVçD—FV×2’°¢'Vâ‚%UDDR—FV×24UBW6†VEöBÒòÂF—FÆUö¶W’Òòt„U$R–BÒò"Âæ÷rÂF—FÆT¶W’‡æ—FVÒçF—FÆR’Âæ–B“°¢Ğ¢&VÖ÷fUVæF–ær‡6VvÖVçD–G2“°¢ÆöuW6‚‚&&F6‚"Â6VvÖVçD–G2Â6VvÖVçBçFW‡BÂ6VvÖVçD—FV×2æÆVæwF‚ÂG'VRÂçVÆÂÂ7VÖÖ&—¦U&V6öç2‡6VvÖVçD—FV×2æÖ‚‡’Óâç&V6öâ’’“°¢Ò“°¢6VçD6÷VçB³Ò6VvÖVçD—FV×2æÆVæwFƒ°¢Ò6F6‚†W'"’°¢6öç7B×6rÒW'"–ç7Fæ6VöbW'&÷"òW'"æÖW76vR¢7G&–ær†W'"“°¢6öç7Bv†W&RÒ6VvÖVçG2æÆVæwF‚âòzÊÂG¶–æFW‚²ÒòG·6VvÖVçG2æÆVæwF‡Òjë^ûÈ‚G·6VvÖVçD–G2æÆVæwF‡ÒiÚûÈ–¢G·6VvÖVçD–G2æÆVæwF‡ÒiÚ°¢6öç6öÆRæW'&÷"‚%·W6…ÒiI.h›hê˜ZK‹J^ûÈ‚"²v†W&R².ûÈ“¢"Â×6r“°¢ÆöuW6‚‚&&F6‚"Â6VvÖVçD–G2Â6VvÖVçBçFW‡BÂÂfÇ6RÂ×6rÂ7VÖÖ&—¦U&V6öç2‡6VvÖVçD—FV×2æÖ‚‡’Óâç&V6öâ’’“°¢òòZK‹J^Xú®[ÛY8Ò¢®iÊÎjëR¢®ûÉ®hÈXúş˜xŞŠùRòkK˜^ZK‹J^Xˆn{¾ZHNynûÈÎ[{.h‰X©şjë^‰Ş˜xÎy¨NiÚyºîKˆŞKÉ®Y¹î™‰ş8KˆŞKÉ®˜xŞXù¢6öç7BW&ÖæVçBÒ—5W&ÖæVçEFVÆVw&ÔW'&÷"†W'"“°¢6öç7B&WG'–&ÆRÒÖ&µVæF–ætf–ÇW&R‡6VvÖVçD–G2ÂW'"“°¢–b‡W&ÖæVçB’°¢6öç6öÆRçv&â€¢·W6…ÒG·v†W&WÒYŞKŠŞkK˜^ZK‹J^ûÈƒG‡‚˜XŞ{Úîh
~™zîš)ûÈÎKˆŞŠêGFV×G>8KˆŞXhŞ˜xŞŠù^ûÈÆÆ7EöW'&÷"[{.ŠëXZRW6…÷VæF–æ~ûÈ“¢°¢6VvÖVçD–G2æ¦ö–â‚"Â"’À¢“°¢Ğ¢6öç7Bv—fUWÒ6VvÖVçD—FV×2æf–ÇFW"‚‡’Óâ&WG'–&ÆRæ†2‡æ–B’bbW&ÖæVçB“°¢–b†v—fUWæÆVæwF‚’°¢6öç6öÆRçv&â€¢·W6…ÒG¶v—fUWæÆVæwF‡ÒiÚ‹ùî{ºŞZK‹JRG´Ô…õ4TäEôEDTÕE7ÒjÊûÈÎiKî[È>˜xŞŠù^ûÈ†Æ7EöW'&÷"[{.ŠëXZRW6…÷VæF–æ~ûÈ“¢°¢v—fUWæÖ‚‡’Óâæ–B’æ¦ö–â‚"Â"’À¢“°¢Ğ¢òòŠêNš(n{¹şKˆyKfÇW6„&F6„–ææW"y¨Bf–æÆÇ’˜x®iKîûÉ®ZK‹J^y¨NKˆ¾KˆjÊfÇW6‚z¸¾X‹¾ˆ;Ş˜xŞŠù^ûÈÎKˆŞ[ø^zØzyşiÉşX‹iÉğ¢VWVRçVç6†–gB‚ââç6VvÖVçD—FV×2æf–ÇFW"‚‡’Óâ&WG'–&ÆRæ†2‡æ–B’’“°¢Ğ¢Ğ ¢–b‡6VçD6÷VçB’°¢6öç6öÆRæÆör‚%·W6…ÒiI.h›hê˜"²6VçD6÷VçB²"iÚ"²‡6VvÖVçG2æÆVæwF‚âò.ûÈXˆb"²6VvÖVçG2æÆVæwF‚²"jë^ûÈ’"¢""’“°¢Ğ¢&WGW&â6VçD6÷VçC°§Ğ ¢ò¢ÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒ ¢¢hê˜Šë[Ù^Kˆîx«nh¢¢ÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒ¢ğ ¢ò¢¢h¨®Kˆh›iÚyºîy¨NYŞKŠŞXéşYºXè¾h‰KˆŠÎiŠhûÉ®Xë¾hè‹zşyKX˜Ş{È8h¨®8Îš¹Xˆbs8Ş[Ù.Kˆh‰8Îš¹Xˆn8ŞûÈÎXhŞhÈiÚi[hé.[¨ş8"¢ğ¦gVæ7F–öâ7VÖÖ&—¦U&V6öç2‡&V6öç3¢‡7G&–ærÂVæFVf–æVB•µÒ“¢7G&–ær°¢6öç7B6÷VçG2ÒæWrÖÇ7G&–ærÂçVÖ&W#â‚“°¢f÷"†6öç7B"öb&V6öç2’°¢6öç7B¶W’Ò‡#òçG&–Ò‚’ÇÂ-	"ıíMí­R"’ç&WÆ6R‚õåÅµµåÅÕÒµÅÕÇ2¢òÂ""’ç&WÆ6R‚ı	-½í­’½µÇ2¥ÆB²òÂ-	-½í­’½²"“°¢6÷VçG2ç6WB†¶W’Â†6÷VçG2ævWB†¶W’’óò’²“°¢Ğ¢&WGW&â²ââæ6÷VçG2æVçG&–W2‚•Ğ¢ç6÷'B‚†Â"’Óâ%³ÒÒ³Ò¢æÖ‚…¶²ÂåÒ’Óâ²²""²â¢æ¦ö–â‚"+r"“°§Ğ ¦gVæ7F–öâÆöuW6‚€¢¶–æC¢7G&–ærÀ¢–G3¢çVÖ&W%µÒÀ¢FW‡C¢7G&–ærÀ¢6÷VçC¢çVÖ&W"À¢ö³¢&ööÆVâÀ¢W'&÷#¢7G&–ærÂçVÆÂÀ¢&V6öã¢7G&–ærÂçVÆÂÒçVÆÂÀ¢“¢fö–B°¢'Vâ€¢$”å4U%B”åDòW6…öÆör†¶–æBÂ—FVÕö–G2ÂFW‡BÂ6÷VçBÂö²ÂW'&÷"Â&V6öâÂ7&VFVEöB’dÅTU2ƒòÂòÂòÂòÂòÂòÂòÂò’"À¢¶–æBÀ¢¥4ôâç7G&–æv–g’†–G2’À¢FW‡Bç6Æ–6RƒÂC’À¢6÷VçBÀ¢ö²ò¢À¢W'&÷#òç6Æ–6RƒÂC’óòçVÆÂÀ¢&V6öãòç6Æ–6RƒÂ3’óòçVÆÂÀ¢æWrFFR‚’çFô•4õ7G&–ær‚’À¢“°§Ğ ¦W‡÷'BgVæ7F–öâ&V6VçEW6„Æör†Æ–Ö—BÒ3’°¢&WGW&âÆÃÇ°¢–C¢çVÖ&W#°¢¶–æC¢7G&–æs°¢—FVÕö–G3¢7G&–æs°¢FW‡C¢7G&–æs°¢6÷VçC¢çVÖ&W#°¢ö³¢çVÖ&W#°¢W'&÷#¢7G&–ærÂçVÆÃ°¢&V6öã¢7G&–ærÂçVÆÃ°¢7&VFVEöC¢7G&–æs°¢Óâ‚%4TÄT5B¢e$ôÒW6…öÆörõ$DU"%’–BDU42Ä”Ô•Bò"ÂÆ–Ö—B“°§Ğ ¦W‡÷'BgVæ7F–öâW6…7FG2‚’°¢6öç7B6–æ6RÒæWrFFR„FFRææ÷r‚’Ò5ócó’çFô•4õ7G&–ær‚“°¢6öç7BF’ÒæWrFFR„FFRææ÷r‚’ÒƒeóCó’çFô•4õ7G&–ær‚“°¢6öç7BVæF–ærÒW6…VæF–æu7FG2‚“°¢&WGW&â°¢W6†VDÆ7D†÷W#¢W6†VDÆ7D†÷W"‚’À¢W6†VDÆ7C#Fƒ ¢vWCÇ²ã¢çVÖ&W"Óâ‚%4TÄT5B4õTåB‚¢’2âe$ôÒ—FV×2t„U$RW6†VEöB•2äõBåTÄÂäBW6†VEöBãÒò"ÂF’“òæâóòÀ¢F÷FÅW6†VC¢vWCÇ²ã¢çVÖ&W"Óâ‚%4TÄT5B4õTåB‚¢’2âe$ôÒ—FV×2t„U$RW6†VEöB•2äõBåTÄÂ"“òæâóòÀ¢òò™‰şX‰~˜xÎ‹ùˆ;ŞXùy¨NiÚi[ûÉ®KˆŞY
¾8Î[{.iKî[È>˜xŞŠù^8ŞKˆî8ÎkK˜^ZK‹J^8ŞûÈÎ˜*>KŠNKŠ®XÙ^xºÎi«N™Ë.ûÈÎY
nX‰i[Nh›ZK‹J^KÉ®yÈ¾‹[~iÚ^KˆXˆ~jÚ>[‹€¢VWVVC¢VæF–ærçVæF–ærÀ¢v—fVåW¢VæF–æræv—fVåWÀ¢W&ÖæVçFÇ”f–ÆVC¢VæF–ærçW&ÖæVçFÇ”f–ÆVBÀ¢Æ7D†÷W$Æöw3¢vWCÇ²ã¢çVÖ&W"Óâ‚%4TÄT5B4õTåB‚¢’2âe$ôÒW6…öÆört„U$R7&VFVEöBãÒò"Â6–æ6R“òæâóòÀ¢f–ÇW&W3¢vWCÇ²ã¢çVÖ&W"Óâ‚%4TÄT5B4õTåB‚¢’2âe$ôÒW6…öÆört„U$Rö²ÒäB7&VFVEöBãÒò"ÂF’“òæâóòÀ¢Ó°§Ğ ¢ò¢ÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒ ¢¢š(NŠxûÉ®hÈ[Ù>X˜ŞXZZY~hê˜zÙ¾˜iÚK»nzé~Kˆ˜ŞûÈÎ[›n{¹X{®YN{»N[ªnhºnhŠ®Šø®ijĞ¢¢ÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒí---------------------------------------- */

export function previewPush(limit = 6): {
  instant: string[];
  batch: string[];
  queued: number;
  scanned: number;
  matched: number;
  /** æ˜Ÿæ€¯ã€Œå³æ—¶ã€çš„æ€»æ¡æ•°ï¼ˆä¸å«å•ç‹¬æš´éœ²çš„æ¡æ•°ï¼‰ */
  instantTotal: number;
  /** æŒ‰æ¿å½“å³æ—¶ä¸Šé™ä¸å°Ÿæ—¶å¢›å››ï¼Œè¿™ä¸€ä¹™æ—§çš–å¿…é‡å³æ—¶å‘é€çš„æ–‡ç›® */
  sendableInstant: number;
  /** å¤§æ¨¹ã€Œæ’Ræ‰¹ã€çš„æ¡æ•°ï¼ˆå·²è¢«ä¸Šæµ‹è¯•å³æ—¶ä¸Šé™æŒ¤è¿‡æ¥çš„éƒ¨åˆ†ï¼‰ */
  batchTotal: number;
  /** è¿›ç¨‹é‡åˆ†å³æ—¶ä¸Šé™ä¹Ÿç®—è¿›å¤œï¼Œå·²æ¨é€çš„è¡Œï¼Œæœ‰ä¸€æ®µæ—¶ä¸èƒ½è¢«åˆ‡å¼€ */
  deferred: number;
  /** æœ¬å°æ—¶å·²æ¨é€æ·²ç»™å‡ºå’Œå‘é€ç®—äºº */
  usedThisHour: number;
  caps: { maxPerInstant: number; maxPerHour: number; maxPerBatch: number; batchIntervalMin: number; budget: number };
  rejectedBy: {
    blocked: number;
    duplicate: 0,
    stale: number;
    source: number;
    lang: number;
    kind: number;
    category: number;
    price: number;
    ai: number;
    obtain: number;
    route: number;
    lowScore: number;
  };
} {
  const s = getPushSettings();
  const rules = loadActiveBlockRules();
  const subKeywords = all<{ keyword: string }>("SELECT keyword FROM subscriptions").map((r) => r.keyword);
  const lookbackHours = s.maxAgeHours > 0 ? Math.min(s.maxAgeHours, 168) : 168;
  const rows = all<{
    id: number;
    source_id: string;
    title: string;
    summary: string | null;
    url: string;
    category: string | null;
    kind: string | null;
    score: number;
    codes: string;
    price: number | null;
    is_free: number;
    obtain: string | null;
    expires_at: string | null;
    pushed_at: string | null;
    published_at: string | null;
    ai: string | null;
    canonical_id: number | null;
  }>(
    `SELECT id, source_id, title, summary, url, category, kind, score, codes, price, is_free, obtain, expires_at, pushed_at, published_at, ai, canonical_id
     FROM items WHERE status = 'active' AND pushed_at IS NULL AND COALESCE(published_at, first_seen_at) >= ?
     ORDER BY score DESC LIMIT 180`,(®G«
    new Date(Date.now() - lookbackHours * 3_600_000).toISOString(),
  );

  const instant: string[] = [];
  const batch: string[] = [];
  let matched = 0;
  /** åƒ®é‡å§çœ§æ¡æ˜Ÿæ€¯ã€Œå³æ—¶ã€çš„æ€»æ¡æ•°ï¼ˆä¸å«å•ç‹¬æš´éœ²çš„æ¡æ•°ï¼‰ */
  let instantTotal = 0;
  /** æ»é‡åæ—©æ‹¼ã€Œé«˜åˆ†ï¼ˆæŒ‰é‡åŒæ¨è¿‡æ¥çš„å…¬å¼€ç‚¹ï¼Œæ–°é‡å‘ï¼Œå››æ™‚å››æ™‚çš„å‡ æ·±ï¼Œä¸å½“å…³åŠ ä¸€æ¡çš„ã€æŠŠæ¥çš„ã€ */
  let batchTotal = 0;
  const rejectedBy = {
    blocked: 0,
    duplicate: 0,
    stale: 0,
    source: 0,
    lang: 0,
    kind: 0,
    category: 0,
    price: 0,
    ai: 0,
    obtain: 0,
    route: 0,
    lowScore: 0,
  };
  const deduper = s.dedupeByTitle ? new TitleDeduper(rows, recentPushedSeeds(true)) : null;
  const hasRoutes = s.routes?.some((r) => r.enabled);

  for (const r of rows) {
    if (isBlocked(r, rules)) {
      rejectedBy.blocked += 1;
      continue;
    }
    if (deduper?.isDuplicate(r)) {
      rejectedBy.duplicate += 1;
      continue;
    }
    // é›¶æˆæœ¬å¤ç”¨ AI è¯­ä¹‰å»é‡è½åº“çš„èšç±»é”®ï¼šåŒç°‡å·²æ¨é€è¿‡çš„æ¡ç›®åœ¨é¢„è§ˆé‡Œä¹Ÿå¦‚å®æ˜¾ç¤ºä¸ºé‡å¤
    if (r.canonical_id != null) {
      const pushedSibling = get<{ id: number }>(
        "SELECT id FROM items WHERE pushed_at IS NOT NULL AND canonical_id = ? AND id != ? LIMIT 1",
        r.canonical_id,
        r.id,
      );
      if (pushedSibling) {
        rejectedBy.duplicate += 1;
        continue;
      }
    }
    let codes: string[] = [];
    try {
      codes = JSON.parse(r.codes ?? "[]") as string[];
    } catch {
      codes = [];
    }
    const aiMeta = parseAiMeta(r.ai);
    const fresh: FreshItem = {
      id: r.id,
      title: r.title,
      url: r.url,
      score: r.score,
      codes,
      expiresAt: r.expires_at,
      publishedAt: r.published_at,
      price: r.price,
      isFree: r.is_free === 1,
      aiKeep: aiMeta.aiKeep,
      aiReason: aiMeta.aiReason,
      kind: r.kind,
      category: r.category,
      obtain: r.obtain,
      summary: r.summary,
      canonicalId: r.canonical_id,
    };
    const reject = checkPushFilter({ ...fresh, sourceId: r.source_id }, s);
    if (reject) {
      rejectedBy[reject] = (rejectedBy[reject] ?? 0) + 1;
      continue;
    }

    matched += 1;
    const subHits = matchSubscriptions(fresh, subKeywords);
    const route = hasRoutes ? matchPushRoute(fresh, s.routes) : null;
    const d = decide(fresh, s, subHits, route);
    const batchable = canEnterBatch(fresh, s, d);
    if (d.push) instantTotal += 1;
    else if (batchable) batchTotal += 1;
    else {
      rejectedBy.lowScore += 1;
      continue;
    }
    const block = itemBlock(r.source_id, fresh, s, undefined, subHits).join("\n");
    deduper?.markSeen(r);
    if (d.push && instant.length < limit) {
      const prefix = route?.header ? route.header + " Â· " : s.customHeader ? s.customHeader + " Â· " : "âš¡ ";
      instant.push(prefix + d.reason + "\n" + block);
    } else if (!d.push && batchable && batch.length < limit) {
      const routeNote = hasRoutes && route ? `[è·¯ç”±: ${route.name}]\n` : "";
      batch.push(routeNote + block);
    }
  }
  const usedThisHour = pushedLastHour();
  // å¤ç”¨çœŸå®æ¨é€é‚£å¥—ç®—æ³•ï¼šé¢„è§ˆè¯´ã€Œèƒ½å‘ N æ¡ã€ï¼Œå®é™…å°±å‘ N æ¡
  const plan = planInstant(instantTotal, s, usedThisHour);
  const sendableInstant = plan.send;
  const deferred = plan.defer;
  return {
    instant,
    batch,
    queued: queueSize(),
    scanned: rows.length,
    matched,
    instantTotal,
    sendableInstant,
    batchTotal: batchTotal + deferred,
    deferred,
    usedThisHour,
    caps: {
      maxPerInstant: s.maxPerInstant,
      maxPerHour: s.maxPerHour,
      maxPerBatch: s.maxPerBatch,
      batchIntervalMin: s.batchIntervalMin,
      budget: plan.budget,
    },
    rejectedBy,
  };
}
