import { getLyricPluginPriority, sortLyricPlugins } from "../lyricPluginOrder";

describe("lyricPluginOrder", () => {
    test("歌词网优先于 one-酷狗，其余插件保持原顺序", () => {
        const plugins = [
            { name: "其他插件A" },
            { name: "one-酷狗" },
            { name: "歌词网" },
            { name: "其他插件B" },
        ];
        expect(sortLyricPlugins(plugins).map(it => it.name)).toEqual([
            "歌词网",
            "one-酷狗",
            "其他插件A",
            "其他插件B",
        ]);
    });

    test("名称大小写/空格/下划线变体也能识别", () => {
        expect(getLyricPluginPriority("One 酷狗")).toBe(1);
        expect(getLyricPluginPriority("one_酷狗")).toBe(1);
        expect(getLyricPluginPriority("歌词网歌词源")).toBe(0);
        expect(getLyricPluginPriority("某插件")).toBe(Number.MAX_SAFE_INTEGER);
        expect(getLyricPluginPriority(undefined)).toBe(Number.MAX_SAFE_INTEGER);
    });
});
