import {
    buildLyricSearchRounds,
    buildLyricSearchVariants,
    parseLyricMeta,
    splitArtistWords,
    splitLyricWords,
    splitTitleSegments,
    splitTitleWords,
    stripTitleDecorations,
} from "../lyricSearchQuery";

describe("buildLyricSearchVariants", () => {
    test("序号 + 作者 - 歌名", () => {
        const { queries, targetTitle } = buildLyricSearchVariants(
            "11.11 伍佰 - 梦醒时分",
        );
        expect(targetTitle).toBe("梦醒时分");
        expect(queries).toContain("11.11 伍佰 - 梦醒时分");
        expect(queries).toContain("伍佰 - 梦醒时分");
        expect(queries).toContain("梦醒时分");
        expect(queries).toContain("梦醒时分 伍佰");
        expect(queries[0]).toBe("11.11 伍佰 - 梦醒时分");
    });

    test("序号 + 空格 + 作者 - 歌名", () => {
        const { queries, targetTitle } = buildLyricSearchVariants(
            "01 伍佰 - 突然的自我",
        );
        expect(targetTitle).toBe("突然的自我");
        expect(queries).toContain("伍佰 - 突然的自我");
        expect(queries).toContain("突然的自我");
    });

    test("序号 + 点号分隔 (无横杠)", () => {
        const { queries, targetTitle } = buildLyricSearchVariants("01. 晴天");
        expect(targetTitle).toBe("晴天");
        expect(queries).toContain("晴天");
        expect(queries[0]).toBe("01. 晴天");
    });

    test("顿号分隔序号", () => {
        const { targetTitle } = buildLyricSearchVariants("1、突然的自我");
        expect(targetTitle).toBe("突然的自我");
    });

    test("纯歌名不误伤 (数字开头的歌名)", () => {
        const { queries, targetTitle } = buildLyricSearchVariants("7 rings");
        expect(targetTitle).toBe("7 rings");
        expect(queries[0]).toBe("7 rings");
        expect(queries).toContain("rings");
        expect(queries).not.toContain("7");
    });

    test("纯歌名无序号", () => {
        const { queries, targetTitle } = buildLyricSearchVariants("梦醒时分");
        expect(targetTitle).toBe("梦醒时分");
        expect(queries).toEqual(["梦醒时分"]);
    });

    test("多段横杠", () => {
        const { queries, targetTitle } = buildLyricSearchVariants(
            "03 周杰伦 - 晴天 - Live",
        );
        // 歌名本身含横杠: 除首段(作者)外的段整体视为歌名
        expect(targetTitle).toBe("晴天 - Live");
        expect(queries).toContain("周杰伦");
        expect(queries).toContain("晴天");
        expect(queries).toContain("晴天 - Live");
        expect(queries).toContain("晴天 - Live 周杰伦");
    });

    test("分号/括号等分隔的标题会追加分词候选", () => {
        const { queries } = buildLyricSearchVariants("晴天;周杰伦");
        expect(queries).toContain("晴天");
        expect(queries).toContain("周杰伦");
    });

    test("分词候选会过滤纯数字", () => {
        const { queries } = buildLyricSearchVariants("01. 晴天");
        expect(queries).toContain("晴天");
        expect(queries).not.toContain("01");
    });
});

describe("splitTitleWords", () => {
    test("空格与序号点号拆词", () => {
        expect(splitTitleWords("01. 伍佰 - 梦醒时分")).toEqual([
            "01",
            "伍佰",
            "梦醒时分",
        ]);
    });

    test("分号、小括号、英文括号、方括号", () => {
        expect(splitTitleWords("晴天;周杰伦(Live)[Remix]【现场】")).toEqual([
            "晴天",
            "周杰伦",
            "Live",
            "Remix",
            "现场",
        ]);
    });

    test("中文句号、点、冒号、逗号、顿号", () => {
        expect(splitTitleWords("歌名。副标题.A:B，C、D")).toEqual([
            "歌名",
            "副标题",
            "A",
            "B",
            "C",
            "D",
        ]);
    });

    test("保留顺序并去重", () => {
        expect(splitTitleWords("晴天 晴天;晴天(Live)")).toEqual([
            "晴天",
            "Live",
        ]);
    });

    test("空标题返回空数组", () => {
        expect(splitTitleWords("")).toEqual([]);
        expect(splitTitleWords("   ")).toEqual([]);
    });
});

describe("stripTitleDecorations", () => {
    test("去掉括号附加信息与 feat 信息", () => {
        expect(stripTitleDecorations("晴天 (Live)")).toBe("晴天");
        expect(stripTitleDecorations("晴天【伴奏】")).toBe("晴天");
        expect(stripTitleDecorations("晴天 feat. 费玉清")).toBe("晴天");
    });

    test("全部被括号包裹时保留原标题", () => {
        expect(stripTitleDecorations("《晴天》")).toBe("《晴天》");
    });
});

describe("splitLyricWords", () => {
    test("过滤噪声词、纯数字与单字", () => {
        expect(splitLyricWords("晴天 (Live)")).toEqual(["晴天"]);
        expect(splitLyricWords("01. 晴天")).toEqual(["晴天"]);
        expect(splitLyricWords("晴天;周杰伦")).toEqual(["晴天", "周杰伦"]);
    });
});

describe("splitArtistWords", () => {
    test("按斜杠、顿号、& 与 feat 拆分歌手", () => {
        expect(splitArtistWords("周杰伦/费玉清")).toEqual([
            "周杰伦",
            "费玉清",
        ]);
        expect(splitArtistWords("周杰伦、费玉清 & 林俊杰")).toEqual([
            "周杰伦",
            "费玉清",
            "林俊杰",
        ]);
        expect(splitArtistWords("周杰伦 feat. 费玉清")).toEqual([
            "周杰伦",
            "费玉清",
        ]);
        expect(splitArtistWords("")).toEqual([]);
    });
});

describe("buildLyricSearchRounds", () => {
    test("第一轮包含歌名与歌手的精确组合", () => {
        const rounds = buildLyricSearchRounds({
            title: "晴天",
            artist: "周杰伦",
        });
        expect(rounds[0]).toContain("晴天 周杰伦");
        expect(rounds[0]).toContain("周杰伦 晴天");
        expect(rounds[0]).toContain("晴天");
        expect(rounds[0]).toContain("周杰伦");
    });

    test("带序号/装饰的标题会生成去装饰候选与分词轮次", () => {
        const rounds = buildLyricSearchRounds({
            title: "01. 晴天 (Live)",
            artist: "周杰伦",
        });
        const all = rounds.flat();
        expect(all).toContain("晴天 周杰伦");
        expect(all).toContain("01. 晴天 周杰伦");
        expect(all).toContain("周杰伦");
        expect(all).toContain("晴天");
        expect(all.join("|")).not.toContain("Live");
    });

    test("多歌手会拆出歌手分词组合", () => {
        const rounds = buildLyricSearchRounds({
            title: "千里之外",
            artist: "周杰伦/费玉清",
        });
        const all = rounds.flat();
        expect(all).toContain("千里之外 周杰伦");
        expect(all).toContain("千里之外 费玉清");
    });

    test("所有候选去重且每轮不超过上限", () => {
        const rounds = buildLyricSearchRounds({
            title: "晴天;周杰伦",
            artist: "周杰伦",
        });
        const all = rounds.flat();
        expect(new Set(all).size).toBe(all.length);
        rounds.forEach(round => expect(round.length).toBeLessThanOrEqual(12));
    });

    test("空 meta 返回空数组", () => {
        expect(buildLyricSearchRounds({})).toEqual([]);
    });
});

describe("splitTitleSegments", () => {
    test("无空格横杠分隔的 歌手-歌名 也能拆分并丢弃括号标识", () => {
        expect(splitTitleSegments("烟把儿乐队-纸短情长 (完整版)")).toEqual([
            "烟把儿乐队",
            "纸短情长",
        ]);
        expect(splitTitleSegments("纸短情长 - 烟把儿乐队")).toEqual([
            "纸短情长",
            "烟把儿乐队",
        ]);
    });

    test("不误拆 A-Lin、B-side 这类名称", () => {
        expect(splitTitleSegments("A-Lin")).toEqual(["A-Lin"]);
        expect(splitTitleSegments("B-side")).toEqual(["B-side"]);
    });

    test("多段横杠会去掉序号与噪声段", () => {
        expect(splitTitleSegments("01 周杰伦 - 晴天 - Live")).toEqual([
            "周杰伦",
            "晴天",
        ]);
    });
});

describe("parseLyricMeta", () => {
    test("song 中包含 歌手-歌名 (完整版) 时拆出歌名与歌手", () => {
        const parsed = parseLyricMeta({
            title: "烟把儿乐队-纸短情长 (完整版)",
            artist: "无损音乐合集",
        });
        expect(parsed.primaryTitle).toBe("纸短情长");
        expect(parsed.titleCandidates).toContain("纸短情长");
        expect(parsed.titleCandidates).toContain("烟把儿乐队");
        expect(parsed.artistCandidates).toContain("烟把儿乐队");
        expect(parsed.titleTokens).toContain("纸短情长");
        expect(parsed.titleTokens).toContain("烟把儿乐队");
        expect(parsed.titleTokens).not.toContain("完整版");
    });

    test("歌名-歌手 顺序颠倒时两段都作为候选", () => {
        const parsed = parseLyricMeta({
            title: "纸短情长-烟把儿乐队",
            artist: "无损音乐合集",
        });
        expect(parsed.titleCandidates).toContain("纸短情长");
        expect(parsed.titleCandidates).toContain("烟把儿乐队");
        expect(parsed.artistCandidates).toContain("烟把儿乐队");
    });

    test("搜索词包含拆分后的歌名与歌手组合, 且丢弃括号标识", () => {
        const rounds = buildLyricSearchRounds({
            title: "烟把儿乐队-纸短情长 (完整版)",
            artist: "无损音乐合集",
        });
        const all = rounds.flat();
        expect(all).toContain("纸短情长");
        expect(all).toContain("纸短情长 烟把儿乐队");
        expect(all).toContain("烟把儿乐队");
        expect(all.join("|")).not.toContain("完整版");
    });

    test("cover 等括号标识被丢弃", () => {
        const parsed = parseLyricMeta({
            title: "纸短情长 (cover 某某)",
            artist: "烟把儿乐队",
        });
        expect(parsed.primaryTitle).toBe("纸短情长");
        expect(parsed.titleCandidates).toContain("纸短情长");
        expect(parsed.titleTokens).not.toContain("cover");
    });
});
