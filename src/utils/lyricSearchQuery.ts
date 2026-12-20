/**
 * 歌词搜索候选生成器
 *
 * 针对歌单/本地音乐中常见的 "序号 作者 - 歌名" 类标题,
 * 生成多组搜索词依次尝试, 提高自动匹配歌词的命中率:
 *
 *   "11.11 伍佰 - 梦醒时分"
 *     → ["11.11 伍佰 - 梦醒时分", "伍佰 - 梦醒时分", "伍佰",
 *        "梦醒时分", "梦醒时分 伍佰"]
 *
 * 期望歌名 (targetTitle) 取横杠拆分后的最后一段 (或去序号后的完整标题),
 * 用于结果匹配时的编辑距离基准。
 */

/** 横杠分隔 (两侧带空格的 - / – / —) */
const DASH_SPLIT = /\s+[-–—]\s+/;

/**
 * 前导序号 (要求后跟显式分隔符, 避免误伤 "7 rings" 这类歌名):
 *   01. / 1、 / 1- / (1) / 11.11 等
 */
const LEADING_INDEX_WITH_SEP = /^\s*\d{1,3}(?:\.\d{1,3})?\s*[.\-–—、·．)）]\s*/;

/** 前导纯数字序号 + 空格 (仅在标题含横杠结构时剥离) */
const LEADING_INDEX_LOOSE = /^\s*\d{1,3}(?:\.\d{1,3})?\s+/;

/**
 * 标题拆词分隔符: 空白 + 常见中英文标点
 * 分号 ;； 小括号 ()（） 方括号 []【】 大括号 {} 书名号 《》<>
 * 句号 / 点 。．. 冒号 :： 逗号 ,， 顿号 、 问号 / 叹号 ?？!！
 * 斜杠 / 反斜杠 \ 竖线 | 连字符 -–— 下划线 _ 波浪号 ~～ 引号 '""''
 * 星号 * 井号 # 省略号 … 加号 +
 */
const TITLE_WORD_SEPARATORS =
    /[\s;；()（）[\]【】{}〈〉《》<>,，.．。:：、!！?？/\\|_－\-–—~～'"“”‘’*#…+]+/;

/**
 * 把歌曲标题按空白与常见标点拆成可点击的候选词 (如分号、小括号、英文括号、
 * 句号 / 点、冒号等), 去重后保持原标题中的出现顺序。
 */
export function splitTitleWords(rawTitle: string): string[] {
    const title = (rawTitle ?? "").trim();
    if (!title) {
        return [];
    }
    const words = title
        .split(TITLE_WORD_SEPARATORS)
        .map(_ => _.trim())
        .filter(Boolean);
    return Array.from(new Set(words));
}

/** 括号内的附加信息, 如 (Live) [伴奏] 【现场】 */
const BRACKET_CONTENT = /[（(\[【{〈《][^）)\]】}〉》]*[）)\]】}〉》]/g;

/** 尾部 feat / ft. 等合作歌手信息 */
const FEAT_SUFFIX = /\s*(?:feat\.?|ft\.?|featuring)\s+.+$/i;

/**
 * 去掉歌名中的括号附加信息、feat 等信息, 得到更干净的歌名
 */
export function stripTitleDecorations(rawTitle: string): string {
    const title = (rawTitle ?? "").trim();
    if (!title) {
        return "";
    }
    const stripped = title
        .replace(BRACKET_CONTENT, " ")
        .replace(FEAT_SUFFIX, " ")
        .replace(/\s+/g, " ")
        .trim();
    return stripped || title;
}

/** 分词时忽略的特殊词 / 噪声词 */
const LYRIC_NOISE_WORDS = new Set([
    "live",
    "remix",
    "dj",
    "version",
    "cover",
    "mv",
    "official",
    "audio",
    "lyrics",
    "feat",
    "ft",
    "instrumental",
    "karaoke",
    "ost",
    "hd",
    "flac",
    "mp3",
    "伴奏",
    "纯音乐",
    "现场",
    "现场版",
    "翻唱",
    "完整版",
    "无损",
    "高音质",
    "铃声",
    "版",
    "正式版",
    "原版",
    "试听",
    "片段",
]);

/**
 * 把歌名拆成适合作为搜索词的有效词条:
 * 去掉括号装饰信息后按符号/空格分词, 过滤短词、纯数字和噪声词
 */
export function splitLyricWords(rawTitle: string): string[] {
    return splitTitleWords(stripTitleDecorations(rawTitle)).filter(word => {
        if (word.length < 2) {
            return false;
        }
        if (/^\d+$/.test(word)) {
            return false;
        }
        return !LYRIC_NOISE_WORDS.has(word.toLowerCase());
    });
}

/** 歌手名分隔符: / & , 、 ; | feat. ft. with vs x × 等 */
const ARTIST_SEPARATORS =
    /\s*(?:[/&,，、;；|]|\bfeat\.?(?=\s|$)|\bft\.?(?=\s|$)|\bfeaturing\b|\bwith\b|\bvs\.?(?=\s|$)|\s+x\s+|×)\s*/i;

/**
 * 拆分多个歌手 (如 "周杰伦/费玉清"、"A & B"、"A feat. B")
 */
export function splitArtistWords(rawArtist?: string): string[] {
    const artist = (rawArtist ?? "").trim();
    if (!artist) {
        return [];
    }
    const words = artist
        .split(ARTIST_SEPARATORS)
        .map(word => word.trim())
        .filter(word => word.length >= 2 && !/^\d+$/.test(word));
    return Array.from(new Set(words));
}

export interface LyricSearchMeta {
    title?: string;
    artist?: string;
    alias?: string;
}

function toHalfWidth(str: string): string {
    let out = "";
    for (const ch of str) {
        const code = ch.charCodeAt(0);
        if (code >= 0xff01 && code <= 0xff5e) {
            out += String.fromCharCode(code - 0xfee0);
        } else if (code === 0x3000) {
            out += " ";
        } else {
            out += ch;
        }
    }
    return out;
}

/** 只保留字母、数字、CJK 字符 */
function keepWordChars(str: string): string {
    let out = "";
    for (const ch of str) {
        const code = ch.charCodeAt(0);
        if (
            (code >= 48 && code <= 57) ||
            (code >= 97 && code <= 122) ||
            (code >= 0x4e00 && code <= 0x9fff) ||
            (code >= 0x3040 && code <= 0x30ff) ||
            (code >= 0xac00 && code <= 0xd7af)
        ) {
            out += ch;
        }
    }
    return out;
}

/**
 * 归一化歌名/歌手名: 去掉括号装饰信息、feat 信息、标点与空白, 全角转半角并小写
 */
export function normalizeLyricName(raw?: string): string {
    if (!raw) {
        return "";
    }
    return keepWordChars(toHalfWidth(stripTitleDecorations(raw)).toLowerCase());
}

/** 时长归一化为秒 (部分插件返回毫秒) */
export function normalizeLyricDuration(duration?: number): number {
    if (typeof duration !== "number" || !isFinite(duration) || duration <= 0) {
        return 0;
    }
    return duration > 10000 ? duration / 1000 : duration;
}

/** 判断一个拆分出的片段是否为噪声词 (纯数字 / 版本标识 / 无有效字符) */
function isNoiseSegment(segment: string): boolean {
    const trimmed = (segment ?? "").trim();
    if (!trimmed) {
        return true;
    }
    if (!/[\u4e00-\u9fa5a-zA-Z0-9]/.test(trimmed)) {
        return true;
    }
    if (/^\d+$/.test(trimmed)) {
        return true;
    }
    return LYRIC_NOISE_WORDS.has(trimmed.toLowerCase());
}

/** 去除前导序号 (如 "01. " / "11.11 " / "1、" ) */
function stripLeadingIndex(raw: string, hasSegmentSeparator = false): string {
    const title = (raw ?? "").trim();
    if (!title) {
        return "";
    }
    let out = title.replace(LEADING_INDEX_WITH_SEP, "").trim();
    if (hasSegmentSeparator) {
        const loose = title.replace(LEADING_INDEX_LOOSE, "").trim();
        if (loose.length >= 2) {
            out = loose;
        }
    }
    return out || title;
}

/** 歌手/歌名之间的连接符 */
const SEGMENT_SEPARATOR_CHAR = /[-–—－_|｜~～]/;

/**
 * 按横杠/下划线/竖线等连接符拆分 "歌手-歌名" 或 "歌名-歌手" 类标题:
 * 只保留两侧都至少有 2 个字符的分隔符, 避免误拆 "A-Lin"、"B-side" 这类名称
 */
function splitBySegmentSeparators(input: string): string[] {
    const chars = Array.from(input);
    const result: string[] = [];
    let current = "";
    for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (SEGMENT_SEPARATOR_CHAR.test(ch)) {
            let j = i + 1;
            let next = "";
            while (j < chars.length && !SEGMENT_SEPARATOR_CHAR.test(chars[j])) {
                next += chars[j];
                j++;
            }
            if (current.trim().length >= 2 && next.trim().length >= 2) {
                result.push(current.trim());
                current = "";
                continue;
            }
        }
        current += ch;
    }
    if (current.trim()) {
        result.push(current.trim());
    }
    return result;
}

/**
 * 拆分标题中的歌手/歌名片段:
 *   "烟把儿乐队-纸短情长 (完整版)" → ["烟把儿乐队", "纸短情长"]
 *   "01 周杰伦 - 晴天 - Live" → ["周杰伦", "晴天"]
 */
export function splitTitleSegments(rawTitle: string): string[] {
    const cleaned = stripTitleDecorations(rawTitle);
    if (!cleaned) {
        return [];
    }
    const hasSeparator = SEGMENT_SEPARATOR_CHAR.test(cleaned);
    const normalized = stripLeadingIndex(cleaned, hasSeparator);
    const segments = splitBySegmentSeparators(normalized)
        .map(seg => stripLeadingIndex(seg, false))
        .filter(seg => !isNoiseSegment(seg));
    return Array.from(new Set(segments));
}

export interface ParsedLyricMeta {
    /** 主歌名 (可信度最高) */
    primaryTitle: string;
    /** 主歌手 (meta 歌手) */
    primaryArtist: string;
    /** 可能的歌名候选 (含从标题拆出的另一段, 兼容歌手/歌名顺序互换) */
    titleCandidates: string[];
    /** 可能的歌手候选 (meta 歌手分词 + 从标题拆出的歌手段) */
    artistCandidates: string[];
    /** 歌名分词 (用于搜索) */
    titleTokens: string[];
    /** 歌手分词 (用于搜索) */
    artistTokens: string[];
}

/**
 * 解析歌曲 meta: 把 song 字段中可能同时包含的歌手名与歌曲名拆开,
 * 兼容 "歌手-歌名" 与 "歌名-歌手" 两种顺序, 并丢弃括号内的标识信息
 */
export function parseLyricMeta(meta: LyricSearchMeta): ParsedLyricMeta {
    const rawTitle = (meta.title ?? "").trim();
    const rawAlias = (meta.alias ?? "").trim();
    const rawArtist = (meta.artist ?? "").trim();

    const sourceTitle = rawTitle || rawAlias;
    const segments = splitTitleSegments(sourceTitle);
    const aliasSegments =
        rawAlias && rawAlias !== rawTitle ? splitTitleSegments(rawAlias) : [];
    const metaArtistTokens = splitArtistWords(rawArtist);

    const titleCandidates: string[] = [];
    const artistCandidates: string[] = [];
    const usedTitles = new Set<string>();
    const usedArtists = new Set<string>();
    const pushTitle = (value?: string) => {
        const v = (value ?? "").trim();
        if (!v || v.length < 2 || usedTitles.has(v) || isNoiseSegment(v)) {
            return;
        }
        usedTitles.add(v);
        titleCandidates.push(v);
    };
    const pushArtist = (value?: string) => {
        const v = (value ?? "").trim();
        if (!v || v.length < 2 || usedArtists.has(v) || isNoiseSegment(v)) {
            return;
        }
        usedArtists.add(v);
        artistCandidates.push(v);
    };

    // 歌手候选: meta 歌手优先, 再加上从标题拆分出的所有片段
    if (rawArtist) {
        pushArtist(rawArtist);
    }
    for (const token of metaArtistTokens) {
        pushArtist(token);
    }
    for (const segment of segments) {
        pushArtist(segment);
    }
    for (const segment of aliasSegments) {
        pushArtist(segment);
    }

    // 推断主歌名: 若某段与 meta 歌手匹配, 取另一段; 否则取最后一段
    const metaArtistNorms = [rawArtist, ...metaArtistTokens]
        .map(normalizeLyricName)
        .filter(Boolean);
    const isArtistSegment = (segment: string) => {
        const norm = normalizeLyricName(segment);
        if (!norm) {
            return false;
        }
        return metaArtistNorms.some(
            artistNorm =>
                artistNorm === norm ||
                artistNorm.includes(norm) ||
                norm.includes(artistNorm),
        );
    };

    let primaryTitle = "";
    if (segments.length >= 2) {
        const artistMatchedIndex = segments.findIndex(isArtistSegment);
        if (artistMatchedIndex !== -1) {
            const rest = segments.filter((_, index) => index !== artistMatchedIndex);
            primaryTitle = rest[rest.length - 1] ?? "";
        } else {
            primaryTitle = segments[segments.length - 1];
        }
    } else if (segments.length === 1) {
        primaryTitle = segments[0];
    }
    if (!primaryTitle) {
        primaryTitle = stripTitleDecorations(sourceTitle) || sourceTitle;
    }

    // 歌名候选: 主歌名优先, 再补充其他片段 (兼容顺序颠倒)
    pushTitle(primaryTitle);
    for (const segment of segments) {
        if (segment !== primaryTitle) {
            pushTitle(segment);
        }
    }
    for (const segment of aliasSegments) {
        if (segment !== primaryTitle) {
            pushTitle(segment);
        }
    }
    const cleanFull = stripTitleDecorations(sourceTitle);
    if (cleanFull && cleanFull !== primaryTitle) {
        pushTitle(cleanFull);
    }
    const cleanAlias = rawAlias ? stripTitleDecorations(rawAlias) : "";
    if (cleanAlias && cleanAlias !== primaryTitle && cleanAlias !== cleanFull) {
        pushTitle(cleanAlias);
    }
    if (!titleCandidates.length && cleanFull) {
        titleCandidates.push(cleanFull);
    }

    // 歌名分词
    const titleTokens: string[] = [];
    const usedTitleTokens = new Set<string>();
    const pushTitleToken = (word?: string) => {
        const w = (word ?? "").trim();
        if (
            w.length < 2 ||
            usedTitleTokens.has(w) ||
            isNoiseSegment(w)
        ) {
            return;
        }
        usedTitleTokens.add(w);
        titleTokens.push(w);
    };
    for (const candidate of titleCandidates) {
        for (const word of splitLyricWords(candidate)) {
            pushTitleToken(word);
        }
    }
    for (const word of splitLyricWords(rawTitle)) {
        pushTitleToken(word);
    }
    for (const word of splitLyricWords(rawAlias)) {
        pushTitleToken(word);
    }

    // 歌手分词
    const artistTokens: string[] = [];
    const usedArtistTokens = new Set<string>();
    const pushArtistToken = (word?: string) => {
        const w = (word ?? "").trim();
        if (
            w.length < 2 ||
            usedArtistTokens.has(w) ||
            isNoiseSegment(w)
        ) {
            return;
        }
        usedArtistTokens.add(w);
        artistTokens.push(w);
    };
    for (const token of metaArtistTokens) {
        pushArtistToken(token);
    }
    for (const candidate of artistCandidates) {
        // 主歌名不参与歌手分词, 避免把歌名当成歌手搜索
        if (candidate === primaryTitle) {
            continue;
        }
        for (const word of splitArtistWords(candidate)) {
            pushArtistToken(word);
        }
    }

    return {
        primaryTitle,
        primaryArtist: rawArtist,
        titleCandidates,
        artistCandidates,
        titleTokens,
        artistTokens,
    };
}

const MAX_QUERIES_PER_ROUND = 12;

/**
 * 基于歌曲 meta (歌名 + 歌手) 生成多轮歌词搜索词:
 *   第 1 轮: 歌名/歌手的精确组合 (歌名 歌手 / 歌手 歌名 / 拆分出的歌名与歌手组合)
 *   第 2 轮: 歌名分词 + 歌手 / 歌手分词组合
 *   第 3 轮: 歌手分词、原 buildLyricSearchVariants 变体、更多分词组合
 * 每轮内按优先级排列并去重; 括号内的版本/cover 标识会被丢弃。
 */
export function buildLyricSearchRounds(meta: LyricSearchMeta): string[][] {
    const rawTitle = (meta.title ?? "").trim();
    const rawAlias = (meta.alias ?? "").trim();
    const rawArtist = (meta.artist ?? "").trim();

    const parsed = parseLyricMeta(meta);
    const {
        primaryTitle,
        titleCandidates,
        artistCandidates,
        titleTokens,
        artistTokens,
    } = parsed;

    if (!titleCandidates.length && !rawTitle && !rawAlias) {
        return [];
    }

    const rounds: string[][] = [[], [], []];
    const used = new Set<string>();
    const add = (roundIndex: number, rawQuery?: string) => {
        const query = (rawQuery ?? "").trim().replace(/\s+/g, " ");
        if (query.length < 2 || used.has(query)) {
            return;
        }
        if (rounds[roundIndex].length >= MAX_QUERIES_PER_ROUND) {
            return;
        }
        used.add(query);
        rounds[roundIndex].push(query);
    };

    // 第 1 轮: 主歌名 + 歌手的精确组合
    if (primaryTitle) {
        if (rawArtist) {
            add(0, `${primaryTitle} ${rawArtist}`);
            add(0, `${rawArtist} ${primaryTitle}`);
        }
        add(0, primaryTitle);
    }
    // 其他歌名候选 (拆分出的另一段, 兼容歌名/歌手顺序互换)
    for (const candidate of titleCandidates.slice(0, 3)) {
        if (candidate === primaryTitle) {
            continue;
        }
        add(0, candidate);
        if (rawArtist) {
            add(0, `${candidate} ${rawArtist}`);
        }
    }
    // 原始标题 / 去装饰标题 / 别名 (括号内的标识信息直接丢弃)
    const cleanFull = stripTitleDecorations(rawTitle);
    if (rawTitle) {
        if (cleanFull === rawTitle) {
            add(0, rawTitle);
            if (rawArtist) {
                add(0, `${rawTitle} ${rawArtist}`);
            }
        } else if (cleanFull && cleanFull !== primaryTitle) {
            add(0, cleanFull);
            if (rawArtist) {
                add(0, `${cleanFull} ${rawArtist}`);
            }
        }
    }
    const cleanAlias = rawAlias ? stripTitleDecorations(rawAlias) : "";
    if (cleanAlias && rawAlias !== rawTitle) {
        add(0, cleanAlias);
        if (rawArtist) {
            add(0, `${cleanAlias} ${rawArtist}`);
        }
    }
    // 歌名候选 + 从标题拆出的歌手段组合 (排除主歌名自身)
    const segmentArtists = artistCandidates
        .filter(
            artistCandidate =>
                artistCandidate !== rawArtist &&
                artistCandidate !== primaryTitle,
        )
        .slice(0, 3);
    for (const titleCandidate of titleCandidates.slice(0, 2)) {
        for (const artistCandidate of segmentArtists) {
            if (titleCandidate === artistCandidate) {
                continue;
            }
            add(0, `${titleCandidate} ${artistCandidate}`);
            add(0, `${artistCandidate} ${titleCandidate}`);
        }
    }
    if (rawArtist) {
        add(0, rawArtist);
    }

    // 第 2 轮: 歌名分词 + 歌手
    for (const token of titleTokens) {
        add(1, token);
        if (rawArtist && token !== rawArtist) {
            add(1, `${token} ${rawArtist}`);
        }
        for (const artistToken of artistTokens.slice(0, 2)) {
            if (artistToken !== rawArtist && token !== artistToken) {
                add(1, `${token} ${artistToken}`);
            }
        }
    }
    for (const token of splitLyricWords(rawAlias)) {
        add(1, token);
        if (rawArtist && token !== rawArtist) {
            add(1, `${token} ${rawArtist}`);
        }
    }

    // 第 3 轮: 歌手分词、标题变体与更多分词组合
    for (const artistToken of artistTokens) {
        add(2, artistToken);
    }
    const variants = buildLyricSearchVariants(rawAlias || rawTitle);
    for (const query of variants.queries) {
        add(2, query);
    }
    for (const candidate of titleCandidates) {
        const words = splitLyricWords(candidate);
        if (words.length >= 2) {
            const combined = `${words[0]} ${words[1]}`;
            add(2, combined);
            if (artistTokens[0]) {
                add(2, `${combined} ${artistTokens[0]}`);
            }
        }
    }
    for (const titleToken of titleTokens.slice(0, 4)) {
        for (const artistToken of artistTokens.slice(0, 2)) {
            if (titleToken !== artistToken) {
                add(2, `${titleToken} ${artistToken}`);
            }
        }
    }

    return rounds.filter(round => round.length > 0);
}

export interface LyricSearchVariants {
    /** 搜索词候选 (按优先级排列, 已去重) */
    queries: string[];
    /** 期望歌名 (用于编辑距离基准) */
    targetTitle: string;
}

export function buildLyricSearchVariants(rawTitle: string): LyricSearchVariants {
    // 先去掉括号内的版本 / cover 等标识信息
    const title = stripTitleDecorations(rawTitle);
    const queries: string[] = [];
    const push = (q?: string) => {
        const t = (q ?? "").trim();
        if (t && t.length >= 2 && !queries.includes(t)) {
            queries.push(t);
        }
    };

    // 原始标题优先
    push(title);

    const hasDash = DASH_SPLIT.test(title);

    // 剥离前导序号
    let stripped = title;
    if (hasDash) {
        stripped = title.replace(LEADING_INDEX_LOOSE, "").trim();
    } else {
        stripped = title.replace(LEADING_INDEX_WITH_SEP, "").trim();
    }
    if (stripped && stripped !== title) {
        push(stripped);
    }

    // 横杠拆分
    const parts = stripped
        .split(DASH_SPLIT)
        .map(_ => _.trim())
        .filter(_ => _.length >= 2);

    if (parts.length >= 2) {
        // 各段单独作为候选
        for (const p of parts) {
            push(p);
        }
        // 歌名本身可能含横杠: 除首段(作者)外的相邻段组合
        if (parts.length >= 3) {
            for (let i = 1; i < parts.length - 1; i++) {
                push(parts.slice(i).join(" - "));
            }
        }
        // 歌名 + 作者 组合
        push(parts.slice(1).join(" "));
        push(parts.slice(1).join(" - ") + " " + parts[0]);
    }

    // 分词兜底：标题里用分号、括号、冒号等分隔时，按词逐个尝试
    const words = splitLyricWords(title);
    for (const word of words) {
        push(word);
    }

    const targetTitle =
        parts.length >= 3
            ? parts.slice(1).join(" - ")
            : parts.length === 2
                ? parts[1]
                : stripped || title;

    return {
        queries: queries.slice(0, 12),
        targetTitle,
    };
}
