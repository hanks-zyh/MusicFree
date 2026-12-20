/**
 * 歌词插件优先级
 *
 * 自动搜索歌词和歌词搜索面板里，优先使用「歌词网」和「one-酷狗」，
 * 其余插件保持原有的用户排序。
 */

const PRIORITY_PATTERNS: Array<{ pattern: RegExp; rank: number }> = [
    { pattern: /歌词网/, rank: 0 },
    { pattern: /one[-_ ]?酷狗/i, rank: 1 },
];

export function getLyricPluginPriority(name?: string) {
    const normalized = (name ?? "").trim();
    if (!normalized) {
        return Number.MAX_SAFE_INTEGER;
    }
    const matched = PRIORITY_PATTERNS.find(item =>
        item.pattern.test(normalized),
    );
    return matched ? matched.rank : Number.MAX_SAFE_INTEGER;
}

/** 稳定排序：优先级相同的插件保持传入顺序 */
export function sortLyricPlugins<T extends { name?: string }>(
    plugins: T[],
): T[] {
    return [...plugins].sort(
        (a, b) =>
            getLyricPluginPriority(a.name) - getLyricPluginPriority(b.name),
    );
}
