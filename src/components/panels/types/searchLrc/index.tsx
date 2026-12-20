import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import rpx, { vmax, vw } from "@/utils/rpx";

import { fontSizeConst, fontWeightConst } from "@/constants/uiConst";
import Button from "@/components/base/textButton.tsx";
import IconButton from "@/components/base/iconButton.tsx";
import ThemeText from "@/components/base/themeText.tsx";
import useColors from "@/hooks/useColors";
import PanelBase from "../../base/panelBase";
import { TextInput } from "react-native-gesture-handler";
import useSearchLrc from "./useSearchLrc";
import {
    buildLyricSearchVariants,
    splitTitleWords,
} from "@/utils/lyricSearchQuery";
import { hidePanel } from "../../usePanel";
import PluginManager from "@/core/pluginManager";
import { SceneMap, TabBar, TabView } from "react-native-tab-view";
import LyricList from "./LyricList";
import globalStyle from "@/constants/globalStyle";
import NoPlugin from "@/components/base/noPlugin";
import { useI18N } from "@/core/i18n";

interface INewMusicSheetProps {
    musicItem?: IMusic.IMusicItem | null;
}

export default function SearchLrc(props: INewMusicSheetProps) {
    const { musicItem } = props;
    const rawTitle = musicItem?.alias || musicItem?.title || "";
    /** 标题按空格 / 标点拆出的候选词, 点击后填入输入框 */
    const titleWords = useMemo(() => splitTitleWords(rawTitle), [rawTitle]);
    /** 输入框内已选中的词 (以词条形式展示, 可单独删除) */
    const [selectedWords, setSelectedWords] = useState<string[]>([]);
    /** 正在输入、尚未成为词条的文本 */
    const [draft, setDraft] = useState("");
    const colors = useColors();
    const { t } = useI18N();

    const searchLrc = useSearchLrc();

    useEffect(() => {
        if (musicItem) {
            // 初始搜索词使用去序号/拆分后的期望歌名, 命中率更高
            const { targetTitle } = buildLyricSearchVariants(
                musicItem.alias || musicItem.title,
            );
            searchLrc(targetTitle || musicItem.title, 1);
        }
    }, []);

    const addWord = (word: string) => {
        const trimmed = word.trim();
        if (!trimmed) {
            return;
        }
        setSelectedWords(prev =>
            prev.includes(trimmed) ? prev : [...prev, trimmed],
        );
    };

    const removeWord = (word: string) => {
        setSelectedWords(prev => prev.filter(_ => _ !== word));
    };

    /** 把正在输入的文本固化成词条, 返回当前完整搜索词 */
    const commitDraft = () => {
        const trimmed = draft.trim();
        if (!trimmed) {
            return selectedWords;
        }
        setDraft("");
        if (selectedWords.includes(trimmed)) {
            return selectedWords;
        }
        const nextWords = [...selectedWords, trimmed];
        setSelectedWords(nextWords);
        return nextWords;
    };

    const submitSearch = () => {
        const query = commitDraft().join(" ");
        if (query) {
            searchLrc(query, 1);
        }
    };

    return (
        <PanelBase
            keyboardAvoidBehavior="none"
            height={vmax(80)}
            positionMethod='top'
            renderBody={() => (
                <View style={style.wrapper}>
                    <View style={style.header}>
                        <ThemeText
                            style={style.headerTitle}
                            fontSize="subTitle"
                            fontWeight="medium"
                            numberOfLines={1}>
                            {rawTitle || t("panel.searchLrc.notSupported")}
                        </ThemeText>
                        <IconButton
                            name="x-mark"
                            sizeType="normal"
                            onPress={hidePanel}
                        />
                    </View>
                    <View style={style.titleContainer}>
                        <View
                            style={[
                                style.inputBox,
                                { backgroundColor: colors.placeholder },
                            ]}>
                            {selectedWords.map(word => (
                                <View
                                    key={`search-lrc-word-${word}`}
                                    style={[
                                        style.wordChip,
                                        { backgroundColor: colors.placeholder },
                                    ]}>
                                    <ThemeText
                                        fontSize="subTitle"
                                        fontColor="text"
                                        numberOfLines={1}
                                        style={style.wordChipText}>
                                        {word}
                                    </ThemeText>
                                    <IconButton
                                        name="x-mark"
                                        sizeType="small"
                                        style={style.wordChipClose}
                                        onPress={() => removeWord(word)}
                                    />
                                </View>
                            ))}
                            <TextInput
                                value={draft}
                                onChangeText={setDraft}
                                onSubmitEditing={submitSearch}
                                style={[style.input, { color: colors.text }]}
                                placeholderTextColor={colors.textSecondary}
                                placeholder={
                                    selectedWords.length
                                        ? ""
                                        : t("panel.searchLrc.inputPlaceholder")
                                }
                                maxLength={80}
                            />
                        </View>
                        <Button style={style.searchBtn} onPress={submitSearch}>
                            {t("common.search")}
                        </Button>
                    </View>
                    {titleWords.length > 0 && (
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            style={style.candidates}
                            contentContainerStyle={style.candidatesContent}>
                            {titleWords.map(word => (
                                <Pressable
                                    key={`search-lrc-candidate-${word}`}
                                    onPress={() => addWord(word)}
                                    style={[
                                        style.candidateChip,
                                        { backgroundColor: colors.placeholder },
                                    ]}>
                                    <ThemeText
                                        fontSize="subTitle"
                                        numberOfLines={1}>
                                        {word}
                                    </ThemeText>
                                </Pressable>
                            ))}
                        </ScrollView>
                    )}
                    <LyricResultBodyWrapper />
                </View>
            )}
        />
    );
}

const style = StyleSheet.create({
    wrapper: {
        width: rpx(750),
        paddingTop: rpx(16),
        flex: 1,
    },
    header: {
        flexDirection: "row",
        alignItems: "center",
        height: rpx(72),
        paddingHorizontal: rpx(24),
    },
    headerTitle: {
        flex: 1,
        marginRight: rpx(16),
    },
    titleContainer: {
        flexDirection: "row",
        alignItems: "center",
        marginBottom: rpx(6),
        paddingHorizontal: rpx(24),
    },
    inputBox: {
        flex: 1,
        minHeight: rpx(88),
        borderRadius: rpx(12),
        paddingHorizontal: rpx(12),
        paddingVertical: rpx(10),
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
    },
    wordChip: {
        height: rpx(56),
        paddingHorizontal: rpx(12),
        borderRadius: rpx(28),
        flexDirection: "row",
        alignItems: "center",
        marginRight: rpx(8),
        marginBottom: rpx(4),
    },
    wordChipText: {
        maxWidth: rpx(240),
    },
    wordChipClose: {
        marginLeft: rpx(6),
        marginTop: -rpx(12),
    },
    input: {
        fontSize: fontSizeConst.content,
        lineHeight: fontSizeConst.content * 1.5,
        padding: 0,
        minWidth: rpx(140),
        flex: 1,
    },
    searchBtn: {
        marginLeft: rpx(12),
    },
    candidates: {
        maxHeight: rpx(80),
        marginBottom: rpx(8),
    },
    candidatesContent: {
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: rpx(24),
        paddingRight: rpx(48),
    },
    candidateChip: {
        height: rpx(56),
        paddingHorizontal: rpx(18),
        borderRadius: rpx(28),
        justifyContent: "center",
        marginRight: rpx(12),
    },
});

function LyricResultBodyWrapper() {
    const [index, setIndex] = useState(0);
    const { t } = useI18N();

    const routes = useMemo(() => PluginManager.getSortedSearchablePlugins("lyric")?.map?.(
        _ => ({
            key: _.hash,
            title: _.name,
        }),
    ) ?? [], []);

    const sceneMap = useMemo(() => {
        const scene: Record<string, any> = {};
        routes.forEach(r => {
            scene[r.key] = LyricList;
        });
        return SceneMap(scene);

    }, [routes]);


    const colors = useColors();
    return routes?.length ? (
        <TabView
            style={globalStyle.fwflex1}
            lazy
            navigationState={{
                index,
                routes,
            }}
            renderTabBar={_ => (
                <TabBar
                    {..._}
                    scrollEnabled
                    style={{
                        backgroundColor: "transparent",
                        shadowColor: "transparent",
                        borderColor: "transparent",
                    }}
                    tabStyle={{
                        width: "auto",
                    }}
                    pressColor="transparent"
                    inactiveColor={colors.text}
                    activeColor={colors.primary}
                    renderLabel={({ route, focused, color }) => (
                        <Text
                            numberOfLines={1}
                            style={{
                                width: rpx(160),
                                fontWeight: focused
                                    ? fontWeightConst.bolder
                                    : fontWeightConst.medium,
                                color,
                                textAlign: "center",
                            }}>
                            {route.title ?? t("panel.searchLrc.unnamed")}
                        </Text>
                    )}
                    indicatorStyle={{
                        backgroundColor: colors.primary,
                        height: rpx(4),
                    }}
                />
            )}
            renderScene={sceneMap}
            onIndexChange={setIndex}
            initialLayout={{ width: vw(100) }}
        />
    ) : (
        <NoPlugin notSupportType={t("panel.searchLrc.notSupported")} />
    );
}
