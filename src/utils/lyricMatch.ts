/**
 * 歌词自动匹配评分
 *
 * 匹配优先级:
 *   1. 歌手名、歌曲名、时长全部一致 (最高)
 *   2. 歌曲名相同且时长接近 (歌手名不同也可接受)
 *   3. 歌曲名相同 (歌手名/时长无法确认时作为兜底)
 *
 * 匹配时忽略歌名/歌手括号内的标识信息 (如 (Live)、(cover xxx)、(完整版))
 */
import minDistance from "@/utils/minDistance";
import {
    normalizeLyricDuration,
    normalizeLyricName,
    splitArtistWords,
} from "@/utils/lyricSearchQuery";

export { normalizeLyricDuration, normalizeLyricName };

export interface ILyricMatchTarget {
    title?: string;
    artist?: string;
    alias?: string;
    duration?: number;
    /** 可能为歌名的候选 (含从标题中拆出的歌手/歌名段) */
    titleCandidates?: string[];
    /** 可能为歌手的候选 (含从标题中拆出的歌手段) */
    artistCandidates?: string[];
}

export interface ILyricMatchCandidate {
    title?: string;
    artist?: string;
    duration?: number;
}

export interface ILyricMatchResult {
    /** 歌名完全一致 (归一化后) */
    titleExact: boolean;
    /** 歌名高度相似 */
    titleSimilar: boolean;
    /** 歌手完全一致 */
    artistExact: boolean;
    /** 歌手部分匹配 (多歌手 / 包含关系) */
    artistPartial: boolean;
    /** 歌手匹配 (完全或部分) */
    artistMatch: boolean;
    durationKnown: boolean;
    /** 时长差 <= 2s */
    durationClose: boolean;
    /** 时长差 <= 5s */
    durationNear: boolean;
    /** 时长差 > 5s */
    durationFar: boolean;
    score: number;
}

function isSimilarName(a: string, b: string): boolean {
    if (!a || !b) {
        return false;
    }
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    if (shorter.length >= 3 && longer.includes(shorter)) {
        return true;
    }
    const maxLen = Math.max(a.length, b.length);
    if (maxLen < 3) {
        return false;
    }
    return minDistance(a, b) / maxLen <= 0.25;
}

function isArtistPartial(targetArtist: string, candidateArtist: string): boolean {
    const targetTokens = splitArtistWords(targetArtist)
        .map(normalizeLyricName)
        .filter(Boolean);
    const candidateTokens = splitArtistWords(candidateArtist)
        .map(normalizeLyricName)
        .filter(Boolean);
    for (const t of targetTokens) {
        for (const c of candidateTokens) {
            if (t === c) {
                return true;
            }
            if (t.length >= 2 && c.includes(t)) {
                return true;
            }
            if (c.length >= 2 && t.includes(c)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * 对候选歌词结果打分, 返回 null 表示不匹配
 */
export function scoreLyricCandidate(
    candidate: ILyricMatchCandidate,
    target: ILyricMatchTarget,
): ILyricMatchResult | null {
    const candidateTitleNorm = normalizeLyricName(candidate.title);
    if (!candidateTitleNorm) {
        return null;
    }

    const targetTitleNorms = Array.from(
        new Set(
            [target.title, target.alias, ...(target.titleCandidates ?? [])]
                .map(normalizeLyricName)
                .filter(Boolean),
        ),
    );
    if (!targetTitleNorms.length) {
        return null;
    }

    const primaryTitleNorm = normalizeLyricName(target.title || target.alias);
    let titleExact = false;
    let titleSimilar = false;
    let primaryTitleMatch = false;
    for (const targetTitleNorm of targetTitleNorms) {
        if (candidateTitleNorm === targetTitleNorm) {
            titleExact = true;
            if (targetTitleNorm === primaryTitleNorm) {
                primaryTitleMatch = true;
            }
        } else if (
            !titleExact &&
            isSimilarName(candidateTitleNorm, targetTitleNorm)
        ) {
            titleSimilar = true;
        }
    }

    if (!titleExact && !titleSimilar) {
        return null;
    }

    const candidateArtistNorm = normalizeLyricName(candidate.artist);
    const targetArtistRawList = Array.from(
        new Set(
            [target.artist, ...(target.artistCandidates ?? [])].filter(
                Boolean,
            ) as string[],
        ),
    );
    let artistExact = false;
    let artistPartial = false;

    if (candidateArtistNorm) {
        for (const rawArtist of targetArtistRawList) {
            const targetArtistNorm = normalizeLyricName(rawArtist);
            if (!targetArtistNorm) {
                continue;
            }
            if (candidateArtistNorm === targetArtistNorm) {
                artistExact = true;
                break;
            }
            if (
                targetArtistNorm.length >= 2 &&
                candidateArtistNorm.length >= 2 &&
                (targetArtistNorm.includes(candidateArtistNorm) ||
                    candidateArtistNorm.includes(targetArtistNorm))
            ) {
                artistPartial = true;
            } else if (isArtistPartial(rawArtist, candidate.artist ?? "")) {
                artistPartial = true;
            }
        }
    }
    const artistMatch = artistExact || artistPartial;

    const targetDuration = normalizeLyricDuration(target.duration);
    const candidateDuration = normalizeLyricDuration(candidate.duration);
    const durationKnown = targetDuration > 0 && candidateDuration > 0;
    let durationClose = false;
    let durationNear = false;
    let durationFar = false;
    if (durationKnown) {
        const diff = Math.abs(targetDuration - candidateDuration);
        durationClose = diff <= 2;
        durationNear = !durationClose && diff <= 5;
        durationFar = diff > 5;
    }

    // 歌名只是相似时, 必须要有歌手或时长佐证
    if (!titleExact && !(artistMatch || durationClose)) {
        return null;
    }

    let score = 0;
    score += titleExact ? 120 : 20;
    if (primaryTitleMatch) {
        score += 10;
    }
    if (artistExact) {
        score += 50;
    } else if (artistPartial) {
        score += 15;
    }
    if (durationKnown) {
        if (durationClose) {
            score += 35;
        } else if (durationNear) {
            score += 15;
        } else {
            score -= 25;
        }
    }

    return {
        titleExact,
        titleSimilar,
        artistExact,
        artistPartial,
        artistMatch,
        durationKnown,
        durationClose,
        durationNear,
        durationFar,
        score,
    };
}
