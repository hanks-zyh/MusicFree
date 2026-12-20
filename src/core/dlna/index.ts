import { atom, getDefaultStore, useAtomValue } from "jotai";

import TrackPlayer, { RNTrackPlayer } from "@/core/trackPlayer";
import i18n from "@/core/i18n";
import getUrlExt from "@/utils/getUrlExt";
import delay from "@/utils/delay";
import { errorLog } from "@/utils/log";
import {
    fetchControlUrls,
    getTransportStatus,
    IDlnaControlUrls,
    pause as soapPause,
    play as soapPlay,
    seek as soapSeek,
    setAVTransportURI,
    setVolume as soapSetVolume,
    stop as soapStop,
} from "./soap";
import { startAudioProxy, stopAudioProxy } from "./proxy";

/**
 * DLNA 投屏核心模块
 *
 * 原生模块（expo-dlna-player）只负责 SSDP 发现；发现结果里的设备描述地址
 * 由 soap.ts 解析成 AVTransport/RenderingControl 的 controlURL，再通过 SOAP
 * 控制播放。这样即使原生层解析不出控制地址（部分设备把服务放在内嵌 device
 * 中，或 serviceType 非标准格式）也能正常投屏。
 *
 * 播放控制通过外部播放处理器挂到 TrackPlayer，投屏时本地播放器暂停，
 * 播控按钮仍然走原有的 TrackPlayer 接口。
 */

export interface IDlnaDevice {
    id: string;
    name: string;
    model?: string;
    manufacturer?: string;
    ipAddress?: string;
    type: "dlna" | "airplay" | "miracast";
    location?: string;
    controlURL?: string;
    renderControlURL?: string;
}

export interface IDlnaPlaybackStatus {
    isPlaying: boolean;
    duration: number;
    position: number;
    volume: number;
    rate?: number;
    isMuted?: boolean;
    isBuffering?: boolean;
    isCompleted?: boolean;
    error?: string;
}

interface INativeDlnaModule {
    startDiscovery(): Promise<void>;
    stopDiscovery(): Promise<void>;
    getDevices(): Promise<IDlnaDevice[]>;
    connectToDevice(deviceId: string): Promise<boolean>;
    disconnectFromDevice(): Promise<void>;
    isConnected(): Promise<boolean>;
    getConnectedDevice(): Promise<IDlnaDevice | null>;
    play(url: string, title?: string, mimeType?: string): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    stop(): Promise<void>;
    seek(position: number): Promise<void>;
    setVolume(volume: number): Promise<void>;
    getPlaybackStatus(): Promise<IDlnaPlaybackStatus>;
    addListener(
        event: string,
        listener: (...args: any[]) => void,
    ): { remove(): void };
}

const devicesAtom = atom<IDlnaDevice[]>([]);
const discoveredAtom = atom(false);
const connectedDeviceAtom = atom<IDlnaDevice | null>(null);
const playbackStatusAtom = atom<IDlnaPlaybackStatus | null>(null);

export const useDlnaDevices = () => useAtomValue(devicesAtom);
export const useDlnaDiscovering = () => useAtomValue(discoveredAtom);
export const useDlnaConnectedDevice = () => useAtomValue(connectedDeviceAtom);
export const useDlnaCasting = () => useAtomValue(connectedDeviceAtom) !== null;
export const useDlnaPlaybackStatus = () => useAtomValue(playbackStatusAtom);

let cachedNativeModule: INativeDlnaModule | null | undefined;

/** 按需加载原生模块，避免 iOS 未链接模块时 import 即抛错 */
function getNativeModule(): INativeDlnaModule | null {
    if (cachedNativeModule !== undefined) {
        return cachedNativeModule;
    }
    try {
        const exported = require("expo-dlna-player");
        cachedNativeModule = (exported?.default ?? exported) as INativeDlnaModule;
    } catch (e) {
        cachedNativeModule = null;
        errorLog("DLNA 原生模块不可用", e);
    }
    return cachedNativeModule;
}

function getMimeType(url: string) {
    const ext = (getUrlExt(url) ?? "").toLowerCase();
    if (ext === ".m3u8") {
        return "application/x-mpegURL";
    }
    if (ext === ".mp4" || ext === ".m4a") {
        return "audio/mp4";
    }
    if (ext === ".flac") {
        return "audio/flac";
    }
    if (ext === ".ogg" || ext === ".oga") {
        return "audio/ogg";
    }
    if (ext === ".wav") {
        return "audio/wav";
    }
    return "audio/mpeg";
}

function getTrackTitle(musicItem: IMusic.IMusicItem) {
    return [musicItem.title, musicItem.artist].filter(Boolean).join(" - ");
}

const defaultStatus: IDlnaPlaybackStatus = {
    isPlaying: false,
    duration: 0,
    position: 0,
    volume: 100,
};

class DlnaManager {
    private listenersReady = false;
    private discoveryTimer?: ReturnType<typeof setTimeout>;
    private pollingTimer?: ReturnType<typeof setInterval>;
    private polling = false;
    /** 当前投屏设备的 SOAP 控制地址（DLNA 直连模式） */
    private controlUrls: IDlnaControlUrls | null = null;
    /** 用于避免「播放后重试」覆盖用户主动的暂停/停止 */
    private playGeneration = 0;

    /** 当前平台是否具备 DLNA 能力 */
    isSupported() {
        return getNativeModule() !== null;
    }

    /** 播控是否已经被代理到 DLNA 设备 */
    isActive() {
        return getDefaultStore().get(connectedDeviceAtom) !== null;
    }

    private ensureListeners() {
        if (this.listenersReady) {
            return;
        }
        const native = getNativeModule();
        if (!native) {
            return;
        }
        this.listenersReady = true;

        native.addListener("onDeviceFound", (device: IDlnaDevice) => {
            // 安卓为 DLNA(UPnP) 设备，iOS 上库提供的是 AirPlay 设备
            if (!device?.id || !["dlna", "airplay"].includes(device.type)) {
                return;
            }
            getDefaultStore().set(devicesAtom, prev => {
                const index = prev.findIndex(it => it.id === device.id);
                if (index === -1) {
                    return [...prev, device];
                }
                const next = prev.slice();
                next[index] = device;
                return next;
            });
        });

        native.addListener("onDeviceDisappeared", (deviceId: string) => {
            getDefaultStore().set(devicesAtom, prev =>
                prev.filter(it => it.id !== deviceId),
            );
            if (getDefaultStore().get(connectedDeviceAtom)?.id === deviceId) {
                this.resetConnection();
            }
        });

        native.addListener(
            "onConnectionChanged",
            (event: { deviceId: string; connected: boolean }) => {
                if (!event?.connected) {
                    this.resetConnection();
                }
            },
        );

        native.addListener("onError", (event: { message?: string }) => {
            errorLog("DLNA 错误", event?.message);
        });
    }

    /**
     * 开始搜索设备，默认 10 秒后自动停止（SSDP 会持续组播，不宜常开）
     */
    async startDiscovery(timeout = 10000) {
        this.ensureListeners();
        const native = getNativeModule();
        if (!native) {
            return false;
        }
        try {
            await native.startDiscovery();
            getDefaultStore().set(discoveredAtom, true);
            if (this.discoveryTimer) {
                clearTimeout(this.discoveryTimer);
            }
            this.discoveryTimer = setTimeout(() => {
                this.stopDiscovery();
            }, timeout);
            return true;
        } catch (e) {
            errorLog("DLNA 设备搜索失败", e);
            getDefaultStore().set(discoveredAtom, false);
            return false;
        }
    }

    async stopDiscovery() {
        if (this.discoveryTimer) {
            clearTimeout(this.discoveryTimer);
            this.discoveryTimer = undefined;
        }
        getDefaultStore().set(discoveredAtom, false);
        try {
            await getNativeModule()?.stopDiscovery();
        } catch (e) {
            errorLog("停止 DLNA 设备搜索失败", e);
        }
    }

    async refreshDevices() {
        getDefaultStore().set(devicesAtom, []);
        return this.startDiscovery();
    }

    /** 连接设备并把当前歌曲推送过去 */
    async connect(device: IDlnaDevice) {
        const native = getNativeModule();
        if (!native) {
            throw new Error(i18n.t("panel.dlna.unsupported"));
        }
        this.ensureListeners();

        let connectedDevice = device;
        if (device.type === "dlna") {
            // 不依赖原生层解析出的 controlURL：直接从设备描述 XML 解析
            let urls: IDlnaControlUrls;
            try {
                urls = await fetchControlUrls(device.location);
            } catch (e) {
                errorLog("解析 DLNA 设备描述失败", e);
                throw e;
            }
            this.controlUrls = urls;
            connectedDevice = {
                ...device,
                controlURL: urls.controlURL,
                renderControlURL: urls.renderingControlURL,
            };
        } else {
            // iOS 上库提供的是 AirPlay 设备，继续走原生控制通道
            this.controlUrls = null;
            const connected = await native.connectToDevice(device.id);
            if (!connected) {
                throw new Error(i18n.t("panel.dlna.connectFail"));
            }
        }

        if (!TrackPlayer.currentMusic) {
            this.resetConnection();
            throw new Error(i18n.t("panel.dlna.noMusic"));
        }

        getDefaultStore().set(connectedDeviceAtom, connectedDevice);
        this.startPolling();

        try {
            const position = (await TrackPlayer.getProgress().catch(() => ({
                position: 0,
            })))?.position ?? 0;
            await this.pushCurrentTrack(position);
        } catch (e) {
            // 推送失败时不要留下「已连接但没声音」的假状态
            this.resetConnection();
            throw e;
        }
        return connectedDevice;
    }

    /** 面板里的「重试推送」：重新把当前歌曲推给已连接设备 */
    async repushCurrent() {
        if (!this.isActive()) {
            throw new Error(i18n.t("panel.dlna.connectFail"));
        }
        const position = (await TrackPlayer.getProgress().catch(() => ({
            position: 0,
        })))?.position ?? 0;
        await this.pushCurrentTrack(position);
    }

    async disconnect() {
        const native = getNativeModule();
        const status = await this.getPlaybackStatus();
        await stopAudioProxy();
        if (this.controlUrls) {
            await soapStop(this.controlUrls).catch(() => {});
        } else if (native) {
            await native.stop().catch(() => {});
            await native.disconnectFromDevice().catch(() => {});
        }
        this.resetConnection();

        // 切回本地播放，尽量续上投屏时的进度
        if (TrackPlayer.currentMusic) {
            await TrackPlayer.play().catch(() => {});
            if (status && typeof status.position === "number" && status.position > 0) {
                await TrackPlayer.seekTo(status.position).catch(() => {});
            }
        }
    }

    /** 外部播控处理器：由 TrackPlayer 在投屏状态下调用 */
    async playExternal(
        musicItem: IMusic.IMusicItem,
        source: IPlugin.IMediaSourceResult,
        position = 0,
    ) {
        const native = getNativeModule();
        if (!source.url) {
            return;
        }
        const mimeType = getMimeType(source.url);
        if (this.controlUrls && !/^https?:\/\//i.test(source.url)) {
            // 音箱无法拉取手机本地文件或 content:// 地址
            throw new Error("当前歌曲是本地文件，DLNA 音箱无法直接播放，请播放在线歌曲");
        }
        let playUrl = source.url;
        if (
            this.controlUrls &&
            (Object.keys(source.headers ?? {}).length > 0 || source.userAgent)
        ) {
            // 音源需要请求头：先本地缓存，再用局域网代理地址推给音箱
            const proxy = await startAudioProxy(
                source.url,
                source.headers,
                mimeType,
                source.userAgent,
            );
            playUrl = proxy.url;
        }
        await this.pauseLocal();
        const generation = ++this.playGeneration;
        if (this.controlUrls) {
            const urls = this.controlUrls;
            await setAVTransportURI(
                urls,
                playUrl,
                getTrackTitle(musicItem),
                mimeType,
            );
            // 小爱音箱等设备在 SetAVTransportURI 后立刻 Play 会被忽略
            await delay(600, false);
            await soapPlay(urls);
            if (position > 0) {
                await soapSeek(urls, position).catch(() => {});
            }
            setTimeout(async () => {
                if (
                    generation !== this.playGeneration ||
                    !this.isActive() ||
                    this.controlUrls !== urls
                ) {
                    return;
                }
                const status = await this.getPlaybackStatus();
                if (status && !status.isPlaying && status.position === 0) {
                    await soapPlay(urls).catch(e =>
                        errorLog("DLNA 重试播放失败", e),
                    );
                }
            }, 1500);
        } else if (native) {
            await native.play(
                source.url,
                getTrackTitle(musicItem),
                getMimeType(source.url),
            );
            if (position > 0) {
                await native.seek(position).catch(() => {});
            }
        } else {
            return;
        }
        getDefaultStore().set(playbackStatusAtom, {
            ...defaultStatus,
            position,
            isPlaying: true,
        });
        this.startPolling();
    }

    async pause() {
        if (!this.isActive()) {
            return;
        }
        this.playGeneration++;
        if (this.controlUrls) {
            await soapPause(this.controlUrls);
        } else {
            await getNativeModule()?.pause();
        }
        getDefaultStore().set(playbackStatusAtom, prev =>
            prev ? { ...prev, isPlaying: false } : prev,
        );
    }

    async resume() {
        if (!this.isActive()) {
            return;
        }
        if (this.controlUrls) {
            await soapPlay(this.controlUrls);
        } else {
            await getNativeModule()?.resume();
        }
        getDefaultStore().set(playbackStatusAtom, prev =>
            prev ? { ...prev, isPlaying: true } : prev,
        );
    }

    async seek(position: number) {
        if (!this.isActive()) {
            return;
        }
        if (this.controlUrls) {
            await soapSeek(this.controlUrls, position);
        } else {
            await getNativeModule()?.seek(position);
        }
        getDefaultStore().set(playbackStatusAtom, prev =>
            prev ? { ...prev, position } : prev,
        );
    }

    async stop() {
        if (!this.isActive()) {
            return;
        }
        this.playGeneration++;
        if (this.controlUrls) {
            await soapStop(this.controlUrls);
        } else {
            await getNativeModule()?.stop();
        }
        getDefaultStore().set(playbackStatusAtom, {
            ...defaultStatus,
        });
    }

    async setVolume(volume: number) {
        if (!this.isActive()) {
            return;
        }
        if (this.controlUrls) {
            await soapSetVolume(this.controlUrls, volume);
        } else {
            await getNativeModule()?.setVolume(volume);
        }
    }

    async getPlaybackStatus() {
        try {
            if (this.controlUrls) {
                return await getTransportStatus(this.controlUrls);
            }
            return (await getNativeModule()?.getPlaybackStatus()) ?? null;
        } catch (e) {
            errorLog("获取 DLNA 播放状态失败", e);
            return null;
        }
    }

    private async pauseLocal() {
        try {
            await RNTrackPlayer.pause();
        } catch {}
    }

    private async pushCurrentTrack(position: number) {
        const source = await TrackPlayer.getCurrentSource();
        if (!source?.url) {
            throw new Error(i18n.t("panel.dlna.noSource"));
        }
        const musicItem = TrackPlayer.currentMusic;
        if (!musicItem) {
            throw new Error(i18n.t("panel.dlna.noMusic"));
        }
        await this.playExternal(musicItem, source, position);
    }

    private startPolling() {
        this.stopPolling();
        this.pollingTimer = setInterval(async () => {
            if (this.polling || !this.isActive()) {
                return;
            }
            this.polling = true;
            try {
                const status = await this.getPlaybackStatus();
                if (status) {
                    getDefaultStore().set(playbackStatusAtom, status);
                }
            } finally {
                this.polling = false;
            }
        }, 1000);
    }

    private stopPolling() {
        if (this.pollingTimer) {
            clearInterval(this.pollingTimer);
            this.pollingTimer = undefined;
        }
    }

    private resetConnection() {
        this.stopPolling();
        this.playGeneration++;
        this.controlUrls = null;
        stopAudioProxy();
        getDefaultStore().set(connectedDeviceAtom, null);
        getDefaultStore().set(playbackStatusAtom, null);
    }
}

export const dlnaManager = new DlnaManager();

/**
 * 把播控代理注册进 TrackPlayer。
 * 只有连接 DLNA 设备后 isActive 才会返回 true，不影响本地播放。
 */
TrackPlayer.setExternalPlaybackHandler({
    isActive: () => dlnaManager.isActive(),
    play: (musicItem, source, position) =>
        dlnaManager.playExternal(musicItem, source, position),
    pause: () => dlnaManager.pause(),
    resume: () => dlnaManager.resume(),
    seek: position => dlnaManager.seek(position),
    stop: () => dlnaManager.stop(),
});

