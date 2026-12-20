import React, { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import rpx from "@/utils/rpx";
import ThemeText from "@/components/base/themeText";
import Icon from "@/components/base/icon.tsx";
import useColors from "@/hooks/useColors";
import { iconSizeConst } from "@/constants/uiConst";
import { useI18N } from "@/core/i18n";
import Toast from "@/utils/toast";
import { errorLog } from "@/utils/log";

import PanelBase from "../base/panelBase";
import PanelHeader from "../base/panelHeader";
import { hidePanel } from "../usePanel";
import {
    dlnaManager,
    IDlnaDevice,
    useDlnaConnectedDevice,
    useDlnaDevices,
    useDlnaDiscovering,
    useDlnaPlaybackStatus,
} from "@/core/dlna";

interface IDlnaDevicesProps {
    musicItem?: IMusic.IMusicItem;
}

export default function DlnaDevices(props: IDlnaDevicesProps) {
    const { musicItem } = props;
    const { t } = useI18N();
    const colors = useColors();
    const safeAreaInsets = useSafeAreaInsets();

    const devices = useDlnaDevices();
    const discovering = useDlnaDiscovering();
    const connectedDevice = useDlnaConnectedDevice();
    const playbackStatus = useDlnaPlaybackStatus();
    const [connectingId, setConnectingId] = useState<string | null>(null);
    const [supported] = useState(() => dlnaManager.isSupported());

    useEffect(() => {
        dlnaManager.startDiscovery();
        return () => {
            dlnaManager.stopDiscovery();
        };
    }, []);

    const handleConnect = async (device: IDlnaDevice) => {
        if (connectingId) {
            return;
        }
        setConnectingId(device.id);
        try {
            await dlnaManager.connect(device);
            Toast.success(t("panel.dlna.connectSuccess", { name: device.name }));
        } catch (e: any) {
            errorLog("DLNA 连接失败", e);
            Toast.warn(e?.message ?? t("panel.dlna.connectFail"));
        } finally {
            setConnectingId(null);
        }
    };

    const handleDisconnect = async () => {
        try {
            await dlnaManager.disconnect();
            Toast.success(t("panel.dlna.disconnect"));
        } catch (e: any) {
            errorLog("DLNA 断开失败", e);
            Toast.warn(e?.message ?? t("panel.dlna.connectFail"));
        }
    };

    const handleRepush = async () => {
        try {
            await dlnaManager.repushCurrent();
            Toast.success(t("panel.dlna.repush"));
        } catch (e: any) {
            errorLog("DLNA 重试推送失败", e);
            Toast.warn(e?.message ?? t("panel.dlna.connectFail"));
        }
    };

    return (
        <PanelBase
            height={rpx(700)}
            renderBody={() => (
                <>
                    <PanelHeader
                        title={t("panel.dlna.title")}
                        cancelText={t("common.cancel")}
                        okText={t("panel.dlna.retry")}
                        onCancel={hidePanel}
                        onOk={() => dlnaManager.refreshDevices()}
                    />
                    <View style={style.body}>
                        {musicItem ? (
                            <View style={style.trackBar}>
                                <ThemeText
                                    fontSize="description"
                                    fontColor="textSecondary"
                                    numberOfLines={1}>
                                    {musicItem.title}
                                    {musicItem.artist
                                        ? ` - ${musicItem.artist}`
                                        : ""}
                                </ThemeText>
                            </View>
                        ) : null}
                        {connectedDevice ? (
                            <View style={style.connectedBar}>
                                <Icon
                                    name="cast"
                                    size={iconSizeConst.light}
                                    color={colors.primary}
                                />
                                <View style={style.connectedInfo}>
                                    <ThemeText
                                        fontSize="description"
                                        fontColor="primary"
                                        numberOfLines={1}>
                                        {t("panel.dlna.connected", {
                                            name: connectedDevice.name,
                                        })}
                                    </ThemeText>
                                    <ThemeText
                                        fontSize="description"
                                        fontColor="textSecondary"
                                        numberOfLines={1}>
                                        {playbackStatus?.isPlaying
                                            ? t("panel.dlna.playing")
                                            : t("panel.dlna.stopped")}
                                    </ThemeText>
                                </View>
                                <Pressable
                                    onPress={handleRepush}
                                    style={({ pressed }) => [
                                        style.disconnectButton,
                                        pressed && style.pressed,
                                    ]}>
                                    <ThemeText
                                        fontSize="description"
                                        fontColor="primary">
                                        {t("panel.dlna.repush")}
                                    </ThemeText>
                                </Pressable>
                                <Pressable
                                    onPress={handleDisconnect}
                                    style={({ pressed }) => [
                                        style.disconnectButton,
                                        pressed && style.pressed,
                                    ]}>
                                    <ThemeText
                                        fontSize="description"
                                        fontColor="textSecondary">
                                        {t("panel.dlna.disconnect")}
                                    </ThemeText>
                                </Pressable>
                            </View>
                        ) : null}

                        {!supported ? (
                            <View style={style.empty}>
                                <ThemeText fontColor="textSecondary">
                                    {t("panel.dlna.unsupported")}
                                </ThemeText>
                            </View>
                        ) : devices.length === 0 ? (
                            <View style={style.empty}>
                                <Icon
                                    name="cast"
                                    size={rpx(96)}
                                    color={colors.textSecondary}
                                />
                                <ThemeText
                                    style={style.emptyText}
                                    fontColor="textSecondary">
                                    {discovering
                                        ? t("panel.dlna.searching")
                                        : t("panel.dlna.noDevices")}
                                </ThemeText>
                            </View>
                        ) : (
                            <FlatList
                                data={devices}
                                keyExtractor={item => item.id}
                                contentContainerStyle={[
                                    style.list,
                                    {
                                        paddingBottom: safeAreaInsets.bottom,
                                    },
                                ]}
                                renderItem={({ item }) => {
                                    const isConnected =
                                        connectedDevice?.id === item.id;
                                    return (
                                        <Pressable
                                            onPress={() => handleConnect(item)}
                                            style={({ pressed }) => [
                                                style.deviceCard,
                                                pressed && style.pressed,
                                                isConnected && [
                                                    style.connectedCard,
                                                    { borderColor: colors.primary },
                                                ],
                                            ]}>
                                            <View
                                                style={[
                                                    style.deviceIcon,
                                                    {
                                                        backgroundColor:
                                                            colors.placeholder,
                                                    },
                                                ]}>
                                                <Icon
                                                    name="cast"
                                                    size={iconSizeConst.normal}
                                                    color={colors.text}
                                                />
                                            </View>
                                            <View style={style.deviceInfo}>
                                                <ThemeText
                                                    fontSize="content"
                                                    numberOfLines={1}>
                                                    {item.name}
                                                </ThemeText>
                                                <ThemeText
                                                    fontSize="description"
                                                    fontColor="textSecondary"
                                                    numberOfLines={1}>
                                                    {[
                                                        item.manufacturer,
                                                        item.ipAddress,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(" · ")}
                                                </ThemeText>
                                            </View>
                                            {isConnected ? (
                                                <Icon
                                                    name="check-circle"
                                                    size={iconSizeConst.light}
                                                    color={colors.primary}
                                                />
                                            ) : null}
                                            {connectingId === item.id ? (
                                                <ThemeText
                                                    fontSize="description"
                                                    fontColor="textSecondary">
                                                    ...
                                                </ThemeText>
                                            ) : null}
                                        </Pressable>
                                    );
                                }}
                            />
                        )}
                    </View>
                </>
            )}
        />
    );
}

const style = StyleSheet.create({
    body: {
        flex: 1,
        width: "100%",
    },
    trackBar: {
        paddingHorizontal: rpx(24),
        paddingTop: rpx(12),
    },
    connectedBar: {
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: rpx(24),
        paddingVertical: rpx(16),
        gap: rpx(16),
    },
    connectedInfo: {
        flex: 1,
    },
    disconnectButton: {
        paddingHorizontal: rpx(20),
        paddingVertical: rpx(12),
        borderRadius: rpx(12),
    },
    list: {
        paddingHorizontal: rpx(24),
        paddingTop: rpx(8),
    },
    deviceCard: {
        flexDirection: "row",
        alignItems: "center",
        padding: rpx(20),
        borderRadius: rpx(18),
        marginBottom: rpx(16),
        gap: rpx(20),
    },
    connectedCard: {
        borderWidth: 1,
    },
    deviceIcon: {
        width: rpx(80),
        height: rpx(80),
        borderRadius: rpx(16),
        alignItems: "center",
        justifyContent: "center",
    },
    deviceInfo: {
        flex: 1,
        gap: rpx(6),
    },
    empty: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: rpx(20),
    },
    emptyText: {
        marginTop: rpx(8),
    },
    pressed: {
        opacity: 0.6,
    },
});
