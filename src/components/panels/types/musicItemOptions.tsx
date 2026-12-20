import React from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import rpx, { vh } from "@/utils/rpx";
import Icon from "@/components/base/icon.tsx";
import useColors from "@/hooks/useColors";
import ThemeText from "@/components/base/themeText";
import { ImgAsset } from "@/constants/assetsConst";
import Clipboard from "@react-native-clipboard/clipboard";

import FastImage from "@/components/base/fastImage";
import Toast from "@/utils/toast";
import LocalMusicSheet from "@/core/localMusicSheet";
import { localMusicSheetId, musicHistorySheetId } from "@/constants/commonConst";
import { ROUTE_PATH } from "@/core/router";

import { useSafeAreaInsets } from "react-native-safe-area-context";
import PanelBase from "../base/panelBase";
import { FlatList } from "react-native-gesture-handler";
import musicHistory from "@/core/musicHistory";
import { showDialog } from "@/components/dialogs/useDialog";
import { hidePanel, showPanel } from "../usePanel";
import Divider from "@/components/base/divider";
import { iconSizeConst } from "@/constants/uiConst";
import Config from "@/core/appConfig";
import TrackPlayer from "@/core/trackPlayer";
import mediaCache from "@/core/mediaCache";
import { IIconName } from "@/components/base/icon.tsx";
import MusicSheet from "@/core/musicSheet";
import downloader from "@/core/downloader";
import { getMediaExtraProperty } from "@/utils/mediaExtra";
import lyricManager, { useLyricState } from "@/core/lyricManager";
import LyricUtil from "@/native/lyricUtil";
import { getDocumentAsync } from "expo-document-picker";
import { readAsStringAsync } from "expo-file-system";
import { useI18N } from "@/core/i18n";
import pluginManager from "@/core/pluginManager";
import PersistStatus from "@/utils/persistStatus";
import i18n from "@/core/i18n";
import Share from "react-native-share";
import { B64Asset } from "@/constants/assetsConst";

interface IMusicItemOptionsProps {
    /** 歌曲信息 */
    musicItem: IMusic.IMusicItem;
    /** 歌曲所在歌单 */
    musicSheet?: IMusic.IMusicSheetItem;
    /** 来源 */
    from?: string;
}

interface IOption {
    icon: IIconName;
    title: string;
    onPress?: () => void;
    show?: boolean;
}

export default function MusicItemOptions(props: IMusicItemOptionsProps) {
    const { musicItem, musicSheet, from } = props ?? {};
    const { t } = useI18N();

    const safeAreaInsets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const colors = useColors();
    // 卡片宽度保持在 160~220rpx 之间，按屏幕宽度自适应列数
    const columns = width >= 720 ? 4 : width >= 480 ? 3 : 2;

    const downloaded = LocalMusicSheet.isLocalMusic(musicItem);
    const associatedLrc = getMediaExtraProperty(musicItem, "associatedLrc");
    const rate = PersistStatus.useValue("music.rate", 100);
    const { hasTranslation } = useLyricState();
    const showTranslation = PersistStatus.useValue(
        "lyric.showTranslation",
        false,
    );
    const isFromMusicDetail = from === ROUTE_PATH.MUSIC_DETAIL;

    const copyText = (value?: string | string[]) => {
        if (!value) {
            return;
        }
        try {
            Clipboard.setString(Array.isArray(value) ? value.join(", ") : value);
            Toast.success(t("toast.copiedToClipboard"));
        } catch {
            Toast.warn(t("toast.copiedToClipboardFailed"));
        }
    };

    const options: IOption[] = [
        {
            icon: "motion-play",
            title: t("musicListEditor.addToNextPlay"),
            onPress: () => {
                TrackPlayer.addNext(musicItem);
                hidePanel();
            },
        },
        {
            icon: "folder-plus",
            title: t("musicListEditor.addToSheet"),
            onPress: () => {
                showPanel("AddToMusicSheet", { musicItem });
            },
        },
        {
            icon: "equalizer",
            title: t("panel.musicItemOptions.quality"),
            show: isFromMusicDetail,
            onPress: () => {
                if (!musicItem) {
                    return;
                }
                showPanel("MusicQuality", {
                    musicItem,
                    async onQualityPress(quality) {
                        const changeResult =
                            await TrackPlayer.changeQuality(quality);
                        if (!changeResult) {
                            Toast.warn(
                                i18n.t(
                                    "toast.currentQualityNotAvailableForCurrentMusic",
                                ),
                            );
                        }
                    },
                });
            },
        },
        {
            icon: "speed",
            title: t("panel.musicItemOptions.playRate"),
            show: isFromMusicDetail,
            onPress: () => {
                showPanel("PlayRate", {
                    async onRatePress(newRate) {
                        if (rate !== newRate) {
                            try {
                                await TrackPlayer.setRate(newRate / 100);
                                PersistStatus.set("music.rate", newRate);
                            } catch {}
                        }
                    },
                });
            },
        },
        {
            icon: "cast",
            title: t("panel.musicItemOptions.dlna"),
            show: isFromMusicDetail,
            onPress: () => {
                showPanel("DlnaDevices", { musicItem });
            },
        },
        {
            icon: "arrow-down-tray",
            title: t("common.download"),
            show: !downloaded,
            onPress: async () => {
                showPanel("MusicQuality", {
                    musicItem,
                    type: "download",
                    async onQualityPress(quality) {
                        downloader.download(musicItem, quality);
                    },
                });
            },
        },
        {
            icon: "check-circle-outline",
            title: t("panel.musicItemOptions.downloaded"),
            show: !!downloaded,
        },
        {
            icon: "trash-outline",
            title: t("common.delete"),
            show: !!musicSheet,
            onPress: async () => {
                if (musicSheet?.id === localMusicSheetId) {
                    await LocalMusicSheet.removeMusic(musicItem);
                } else if (musicSheet?.id === musicHistorySheetId) {
                    await musicHistory.removeMusic(musicItem);
                } else {
                    await MusicSheet.removeMusic(musicSheet!.id, musicItem);
                }
                Toast.success(t("toast.deleteSuccess"));
                hidePanel();
            },
        },
        {
            icon: "trash-outline",
            title: t("panel.musicItemOptions.deleteLocalDownload"),
            show: !!downloaded,
            onPress: () => {
                showDialog("SimpleDialog", {
                    title: t("panel.musicItemOptions.deleteLocalDownload"),
                    content: t("panel.musicItemOptions.deleteLocalDownloadConfirm"),
                    async onOk() {
                        try {
                            await LocalMusicSheet.removeMusic(musicItem, true);
                            Toast.success(t("toast.deleteSuccess"));
                        } catch (e: any) {
                            Toast.warn(`${t("panel.musicItemOptions.deleteFailed")} ${e?.message ?? e}`);
                        }
                    },
                });
                hidePanel();
            },
        },
        {
            icon: "chat-bubble-oval-left-ellipsis",
            title: t("panel.musicItemOptions.readComment"),
            show: !!pluginManager.getByMedia(musicItem)?.supportedMethods.has("getMusicComments"),
            onPress: () => {
                if (!musicItem) {
                    return;
                }
                showPanel("MusicComment", {
                    musicItem: musicItem,
                });
            },
        },
        {
            icon: "share",
            title: t("panel.musicItemOptions.share"),
            show: isFromMusicDetail,
            onPress: async () => {
                try {
                    await Share.open({
                        type: "image/jpeg",
                        title: "MusicFree-一个插件化的免费音乐播放器",
                        message: "MusicFree-一个插件化的免费音乐播放器",
                        url: B64Asset.share,
                        subject: "MusicFree分享",
                    });
                } catch {}
            },
        },
        {
            icon: "link",
            title: associatedLrc
                ? t("panel.musicItemOptions.associatedLyric", { platform: associatedLrc.platform, id: associatedLrc.id })
                : t("panel.musicItemOptions.associateLyric"),
            onPress: async () => {
                if (
                    Config.getConfig("basic.associateLyricType") === "input"
                ) {
                    showPanel("AssociateLrc", {
                        musicItem,
                    });
                } else {
                    showPanel("SearchLrc", {
                        musicItem,
                    });
                }
            },
        },
        {
            icon: "link-slash",
            title: t("panel.musicItemOptions.unassociateLyric"),
            show: !!associatedLrc,
            onPress: async () => {
                lyricManager.unassociateLyric(musicItem);
                Toast.success(t("panel.musicItemOptions.unassociateLyricSuccess"));
                hidePanel();
            },
        },
        {
            icon: "font-size",
            title: t("panel.musicItemLyricOptions.fontSize"),
            show: isFromMusicDetail,
            onPress: () => {
                showPanel("SetFontSize", {
                    defaultSelect: Config.getConfig("lyric.detailFontSize") ?? 1,
                    onSelectChange(value) {
                        PersistStatus.set("lyric.detailFontSize", value);
                    },
                });
            },
        },
        {
            icon: "arrows-left-right",
            title: t("panel.musicItemLyricOptions.lyricOffset"),
            show: isFromMusicDetail,
            onPress: () => {
                showPanel("SetLyricOffset", {
                    musicItem,
                    onSubmit(offset) {
                        lyricManager.updateLyricOffset(musicItem, offset);
                        hidePanel();
                    },
                });
            },
        },
        {
            icon: "translation",
            title: showTranslation
                ? t("panel.musicItemLyricOptions.hideTranslation")
                : t("panel.musicItemLyricOptions.showTranslation"),
            show: isFromMusicDetail && !!hasTranslation,
            onPress: () => {
                PersistStatus.set("lyric.showTranslation", !showTranslation);
            },
        },
        {
            icon: "lyric",
            title: t("panel.musicItemLyricOptions.toggleDesktopLyric", {
                status: Config.getConfig("lyric.showStatusBarLyric")
                    ? t("panel.musicItemLyricOptions.disableDesktopLyric")
                    : t("panel.musicItemLyricOptions.enableDesktopLyric"),
            }),
            show: isFromMusicDetail,
            async onPress() {
                const showStatusBarLyric = Config.getConfig(
                    "lyric.showStatusBarLyric",
                );
                if (!showStatusBarLyric) {
                    const hasPermission =
                        await LyricUtil.checkSystemAlertPermission();
                    if (hasPermission) {
                        const statusBarLyricConfig = {
                            topPercent: Config.getConfig("lyric.topPercent"),
                            leftPercent: Config.getConfig("lyric.leftPercent"),
                            align: Config.getConfig("lyric.align"),
                            color: Config.getConfig("lyric.color"),
                            backgroundColor: Config.getConfig(
                                "lyric.backgroundColor",
                            ),
                            widthPercent: Config.getConfig("lyric.widthPercent"),
                            fontSize: Config.getConfig("lyric.fontSize"),
                        };
                        LyricUtil.showStatusBarLyric(
                            "MusicFree",
                            statusBarLyricConfig ?? {},
                        );
                        Config.setConfig("lyric.showStatusBarLyric", true);
                    } else {
                        LyricUtil.requestSystemAlertPermission().finally(() => {
                            Toast.warn(
                                t("panel.musicItemLyricOptions.desktopLyricPermissionError"),
                            );
                        });
                    }
                } else {
                    LyricUtil.hideStatusBarLyric();
                    Config.setConfig("lyric.showStatusBarLyric", false);
                }
                hidePanel();
            },
        },
        {
            icon: "arrow-up-tray",
            title: t("panel.musicItemLyricOptions.uploadLocalLyric"),
            show: isFromMusicDetail,
            async onPress() {
                try {
                    const result = await getDocumentAsync({
                        copyToCacheDirectory: true,
                    });
                    if (result.canceled) {
                        return;
                    }
                    const pickedDoc = result.assets[0].uri;
                    const lyricContent = await readAsStringAsync(pickedDoc, {
                        encoding: "utf8",
                    });
                    await lyricManager.uploadLocalLyric(musicItem, lyricContent);
                    Toast.success(t("toast.settingSuccess"));
                    hidePanel();
                } catch (e: any) {
                    Toast.warn(
                        t("panel.musicItemLyricOptions.settingFail", {
                            reason: e?.message,
                        }),
                    );
                }
            },
        },
        {
            icon: "arrow-up-tray",
            title: t("panel.musicItemLyricOptions.uploadLocalLyricTranslation"),
            show: isFromMusicDetail,
            async onPress() {
                try {
                    const result = await getDocumentAsync({
                        copyToCacheDirectory: true,
                    });
                    if (result.canceled) {
                        return;
                    }
                    const pickedDoc = result.assets[0].uri;
                    const lyricContent = await readAsStringAsync(pickedDoc, {
                        encoding: "utf8",
                    });
                    await lyricManager.uploadLocalLyric(
                        musicItem,
                        lyricContent,
                        "translation",
                    );
                    Toast.success(t("toast.settingSuccess"));
                    hidePanel();
                } catch (e: any) {
                    Toast.warn(
                        t("panel.musicItemLyricOptions.settingFail", {
                            reason: e?.message,
                        }),
                    );
                }
            },
        },
        {
            icon: "trash-outline",
            title: t("panel.musicItemLyricOptions.deleteLocalLyric"),
            show: isFromMusicDetail,
            async onPress() {
                try {
                    lyricManager.removeLocalLyric(musicItem);
                    hidePanel();
                } catch (e: any) {
                    Toast.warn(
                        t("panel.musicItemLyricOptions.deleteFail", {
                            reason: e?.message,
                        }),
                    );
                }
            },
        },
        {
            icon: "alarm-outline",
            title: t("panel.musicItemOptions.timingClose"),
            show: from === ROUTE_PATH.MUSIC_DETAIL,
            onPress: () => {
                showPanel("TimingClose");
            },
        },
        {
            icon: "archive-box-x-mark",
            title: t("panel.musicItemOptions.clearPluginCache"),
            onPress: () => {
                mediaCache.removeMediaCache(musicItem);
                Toast.success(t("panel.musicItemOptions.cacheCleared"));
            },
        },
    ];

    const visibleOptions = options.filter(item => item.show !== false);

    return (
        <PanelBase
            height={vh(70)}
            renderBody={() => (
                <>
                    <View style={style.header}>
                        <FastImage
                            style={style.artwork}
                            source={musicItem?.artwork}
                            placeholderSource={ImgAsset.albumDefault}
                        />
                        <View style={style.content}>
                            <Pressable
                                onPress={() => copyText(musicItem?.title)}>
                                <ThemeText
                                    numberOfLines={2}
                                    style={style.title}>
                                    {musicItem?.title}
                                </ThemeText>
                            </Pressable>
                            <View style={style.meta}>
                                {musicItem?.artist ? (
                                    <Pressable
                                        onPress={() =>
                                            copyText(musicItem.artist)
                                        }>
                                        <ThemeText
                                            fontColor="textSecondary"
                                            numberOfLines={1}
                                            fontSize="description">
                                            {Array.isArray(musicItem.artist)
                                                ? musicItem.artist.join(", ")
                                                : musicItem.artist}
                                        </ThemeText>
                                    </Pressable>
                                ) : null}
                                {musicItem?.artist && musicItem?.album ? (
                                    <ThemeText
                                        fontColor="textSecondary"
                                        fontSize="description">
                                        {" - "}
                                    </ThemeText>
                                ) : null}
                                {musicItem?.album ? (
                                    <Pressable
                                        onPress={() =>
                                            copyText(String(musicItem.album))
                                        }>
                                        <ThemeText
                                            fontColor="textSecondary"
                                            numberOfLines={1}
                                            fontSize="description">
                                            {String(musicItem.album)}
                                        </ThemeText>
                                    </Pressable>
                                ) : null}
                            </View>
                        </View>
                    </View>
                    <Divider />
                    <View style={style.wrapper}>
                        <FlatList
                            data={visibleOptions}
                            numColumns={columns}
                            columnWrapperStyle={style.columnWrapper}
                            style={[
                                style.listWrapper,
                                {
                                    marginBottom: safeAreaInsets.bottom,
                                },
                            ]}
                            contentContainerStyle={style.gridContent}
                            keyExtractor={item => item.title}
                            renderItem={({ item }) => (
                                <Pressable
                                    style={({ pressed }) => [
                                        style.card,
                                        { backgroundColor: colors.musicBar },
                                        pressed && style.cardPressed,
                                    ]}
                                    onPress={item.onPress}>
                                    <View
                                        style={[
                                            style.cardIcon,
                                            {
                                                backgroundColor:
                                                    colors.placeholder,
                                            },
                                        ]}>
                                        <Icon
                                            name={item.icon}
                                            size={iconSizeConst.light}
                                            color={colors.text}
                                        />
                                    </View>
                                    <ThemeText
                                        fontSize="description"
                                        style={style.cardTitle}
                                        numberOfLines={2}>
                                        {item.title}
                                    </ThemeText>
                                </Pressable>
                            )}
                        />
                    </View>
                </>
            )}
        />
    );
}

const style = StyleSheet.create({
    wrapper: {
        width: rpx(750),
        flex: 1,
    },
    header: {
        width: rpx(750),
        height: rpx(200),
        flexDirection: "row",
        padding: rpx(24),
    },
    listWrapper: {
        paddingTop: rpx(24),
    },
    gridContent: {
        paddingBottom: rpx(24),
    },
    columnWrapper: {
        gap: rpx(16),
        paddingHorizontal: rpx(24),
    },
    card: {
        flex: 1,
        minWidth: 0,
        minHeight: rpx(64),
        marginBottom: rpx(16),
        paddingVertical: rpx(24),
        paddingHorizontal: rpx(24),
        borderRadius: rpx(18),
        flexDirection: "row",
        alignItems: "center",
        gap: rpx(14),
    },
    cardPressed: {
        opacity: 0.6,
    },
    cardIcon: {
        width: rpx(56),
        height: rpx(56),
        borderRadius: rpx(14),
        alignItems: "center",
        justifyContent: "center",
    },
    cardTitle: {
        flex: 1,
        textAlign: "left",
    },
    artwork: {
        width: rpx(140),
        height: rpx(140),
        borderRadius: rpx(16),
    },
    content: {
        marginLeft: rpx(36),
        width: rpx(526),
        height: rpx(140),
        justifyContent: "space-around",
    },
    title: {
        paddingRight: rpx(24),
    },
    meta: {
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
    },
});
