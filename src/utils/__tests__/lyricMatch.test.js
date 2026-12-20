import {
    normalizeLyricName,
    scoreLyricCandidate,
} from "../lyricMatch";
import { parseLyricMeta } from "../lyricSearchQuery";

const target = {
    title: "晴天",
    artist: "周杰伦",
    duration: 269,
};

describe("normalizeLyricName", () => {
    test("忽略大小写、空白、标点与括号装饰", () => {
        expect(normalizeLyricName("晴天 (Live)")).toBe("晴天");
        expect(normalizeLyricName(" 周杰伦 ")).toBe("周杰伦");
        expect(normalizeLyricName("7 Rings")).toBe("7rings");
        expect(normalizeLyricName("Ｈｅｌｌｏ")).toBe("hello");
        expect(normalizeLyricName("晴天 feat. 费玉清")).toBe("晴天");
        expect(normalizeLyricName("")).toBe("");
        expect(normalizeLyricName(undefined)).toBe("");
    });
});

describe("scoreLyricCandidate", () => {
    test("歌手/歌名/时长全部一致得分最高", () => {
        const all = scoreLyricCandidate(
            { title: "晴天", artist: "周杰伦", duration: 270 },
            target,
        );
        const titleAndArtist = scoreLyricCandidate(
            { title: "晴天", artist: "周杰伦" },
            target,
        );
        const titleAndDuration = scoreLyricCandidate(
            { title: "晴天", artist: "朱孝天", duration: 270 },
            target,
        );
        const titleOnly = scoreLyricCandidate(
            { title: "晴天", artist: "朱孝天" },
            target,
        );

        expect(all.titleExact).toBe(true);
        expect(all.artistExact).toBe(true);
        expect(all.durationClose).toBe(true);
        expect(all.score).toBeGreaterThan(titleAndArtist.score);
        expect(titleAndArtist.score).toBeGreaterThan(titleAndDuration.score);
        expect(titleAndDuration.score).toBeGreaterThan(titleOnly.score);
    });

    test("歌名相同且时长接近时, 歌手不同也可接受", () => {
        const result = scoreLyricCandidate(
            { title: "晴天", artist: "朱孝天", duration: 271 },
            target,
        );
        expect(result).not.toBeNull();
        expect(result.titleExact).toBe(true);
        expect(result.artistMatch).toBe(false);
        expect(result.durationClose).toBe(true);
    });

    test("多歌手、括号装饰与 feat 信息也能匹配", () => {
        expect(
            scoreLyricCandidate(
                { title: "晴天 (Live)", artist: "周杰伦" },
                target,
            ),
        ).not.toBeNull();
        expect(
            scoreLyricCandidate(
                { title: "千里之外", artist: "周杰伦/费玉清" },
                { title: "千里之外", artist: "周杰伦", duration: 250 },
            )?.artistMatch,
        ).toBe(true);
    });

    test("时长差过大时得分降低", () => {
        const close = scoreLyricCandidate(
            { title: "晴天", artist: "周杰伦", duration: 270 },
            target,
        );
        const far = scoreLyricCandidate(
            { title: "晴天", artist: "周杰伦", duration: 400 },
            target,
        );
        expect(far.durationFar).toBe(true);
        expect(far.score).toBeLessThan(close.score);
    });

    test("歌名不匹配直接返回 null", () => {
        expect(
            scoreLyricCandidate(
                { title: "七里香", artist: "周杰伦", duration: 269 },
                target,
            ),
        ).toBeNull();
        expect(
            scoreLyricCandidate({ title: "", artist: "周杰伦" }, target),
        ).toBeNull();
    });

    test("歌名仅相似且无歌手/时长佐证时不匹配", () => {
        const fuzzyTarget = { title: "梦醒时分", artist: "伍佰" };
        expect(
            scoreLyricCandidate(
                { title: "梦醒时分吧", artist: "其他歌手" },
                fuzzyTarget,
            ),
        ).toBeNull();
        expect(
            scoreLyricCandidate(
                { title: "梦醒时分吧", artist: "伍佰" },
                fuzzyTarget,
            ),
        ).not.toBeNull();
    });

    test("时长单位为毫秒时也能归一化比较", () => {
        const result = scoreLyricCandidate(
            { title: "晴天", artist: "周杰伦", duration: 269000 },
            target,
        );
        expect(result.durationKnown).toBe(true);
        expect(result.durationClose).toBe(true);
    });

    test("歌名中同时包含歌手名和歌曲名时, 用拆分后的候选匹配", () => {
        const parsed = parseLyricMeta({
            title: "烟把儿乐队-纸短情长 (完整版)",
            artist: "无损音乐合集",
        });
        const parsedTarget = {
            title: parsed.primaryTitle,
            artist: "无损音乐合集",
            titleCandidates: parsed.titleCandidates,
            artistCandidates: parsed.artistCandidates,
            duration: 245,
        };
        const result = scoreLyricCandidate(
            { title: "纸短情长", artist: "烟把儿乐队", duration: 245 },
            parsedTarget,
        );
        expect(result).not.toBeNull();
        expect(result.titleExact).toBe(true);
        expect(result.artistExact).toBe(true);
        expect(result.durationClose).toBe(true);
    });

    test("匹配时忽略候选与目标括号内的标识", () => {
        const parsed = parseLyricMeta({
            title: "纸短情长 (cover 某某)",
            artist: "烟把儿乐队",
        });
        const result = scoreLyricCandidate(
            { title: "纸短情长 (完整版)", artist: "烟把儿乐队 (乐队)" },
            {
                title: parsed.primaryTitle,
                artist: "烟把儿乐队",
                titleCandidates: parsed.titleCandidates,
                artistCandidates: parsed.artistCandidates,
            },
        );
        expect(result).not.toBeNull();
        expect(result.titleExact).toBe(true);
        expect(result.artistExact).toBe(true);
    });
});
