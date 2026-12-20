import {
    emptyFunction,
    localPluginHash,
    localPluginPlatform,
} from "@/constants/commonConst";
import pathConst from "@/constants/pathConst";
import {
    IInstallPluginConfig,
    IInstallPluginResult,
    IPluginManager,
} from "@/types/core/pluginManager";
import { removeAllMediaExtra } from "@/utils/mediaExtra";
import axios from "axios";
import { compare } from "compare-versions";
import EventEmitter from "eventemitter3";
import { readAsStringAsync } from "expo-file-system";
import { atom, getDefaultStore, useAtomValue } from "jotai";
import { nanoid } from "nanoid";
import { useEffect, useState } from "react";
import { InteractionManager, ToastAndroid } from "react-native";
import { copyFile, readDir, readFile, unlink, writeFile } from "react-native-fs";
import { devLog, errorLog } from "../../utils/log";
import pluginMeta from "./meta";
import { localFilePlugin, Plugin, PluginState } from "./plugin";
import i18n from "../i18n";
import getOrCreateMMKV from "@/utils/getOrCreateMMKV";
import { safeParse } from "@/utils/jsonUtil";
import { IInjectable } from "@/types/infra";
import { IAppConfig } from "@/types/core/config";
import { sortLyricPlugins } from "@/utils/lyricPluginOrder";

const pluginsAtom = atom<Plugin[]>([]);
const pluginCacheStore = getOrCreateMMKV("plugin.cache");

const ee = new EventEmitter<{
    "order-updated": () => void;
    "enabled-updated": (pluginName: string, enabled: boolean) => void;
}>();

/** 安全比较插件版本号, 无法比较时返回 null */
function comparePluginVersion(a?: string, b?: string): number | null {
    const va = (a ?? "").trim();
    const vb = (b ?? "").trim();
    if (!va || !vb) {
        return null;
    }
    try {
        if (compare(va, vb, ">")) {
            return 1;
        }
        if (compare(va, vb, "<")) {
            return -1;
        }
        return 0;
    } catch {
        return null;
    }
}

/** 同名插件去重时判断新加载的插件是否应替换已有插件 */
function isPluginNewer(
    incoming: Plugin,
    existing: Plugin,
    incomingMtime: number,
    existingMtime: number,
) {
    const cmp = comparePluginVersion(
        existing.instance.version,
        incoming.instance.version,
    );
    if (cmp !== null) {
        return cmp < 0;
    }
    return incomingMtime > existingMtime;
}

class PluginManager implements IPluginManager, IInjectable {
    private appConfigService!: IAppConfig;
    /** 插件安装/卸载的串行队列, 避免并发读写插件列表导致重复或丢失 */
    private installQueue: Promise<unknown> = Promise.resolve();

    private runInstallTask<T>(task: () => Promise<T>): Promise<T> {
        const result = this.installQueue.then(task, task);
        this.installQueue = result.then(emptyFunction, emptyFunction);
        return result;
    }

    injectDependencies(config: IAppConfig): void {
        this.appConfigService = config;
    }

    /**
     * 获取当前存储的插件列表
     * @returns 插件实例数组
     */
    private getPlugins() {
        return getDefaultStore().get(pluginsAtom);
    }

    /**
     * 更新存储中的插件列表
     * @param plugins - 要设置的插件实例数组
     */
    private setPlugins(plugins: Plugin[]) {
        getDefaultStore().set(pluginsAtom, plugins);

        // 只刷新新挂载/变更的插件缓存，避免启动时逐个全量重写
        plugins.forEach(it => {
            if (it.cacheDirty) {
                this.updatePluginCache(it);
            }
        });
    }

    private updatePluginCache(plugin: Plugin) {
        if (plugin.path && plugin.state === PluginState.Mounted) {
            pluginCacheStore.set(
                plugin.path,
                JSON.stringify({
                    name: plugin.name,
                    hash: plugin.hash,
                    path: plugin.path,
                    instance: plugin.instance,
                    supportedMethods: [...plugin.supportedMethods],
                    mtime: plugin.fileMtime,
                    size: plugin.fileSize,
                }),
            );
        } else if (plugin.path && plugin.cacheDirty) {
            // 解析失败或状态异常的插件不保留旧缓存
            pluginCacheStore.delete(plugin.path);
        }
        plugin.cacheDirty = false;
    }

    /** 懒加载插件挂载完成后刷新缓存 */
    onPluginMounted(plugin: Plugin) {
        this.updatePluginCache(plugin);
    }

    /** 校验插件缓存是否仍然有效（文件未变更） */
    private isPluginCacheValid(lazyProps: any, fileItem: any) {
        if (
            !lazyProps ||
            typeof lazyProps !== "object" ||
            !lazyProps.name ||
            !lazyProps.path ||
            !Array.isArray(lazyProps.supportedMethods)
        ) {
            return false;
        }
        // 旧版本缓存没有 mtime/size，直接信任，避免升级后首次启动全量重载
        if (lazyProps.mtime === undefined || lazyProps.size === undefined) {
            return true;
        }
        const mtime = fileItem.mtime ? new Date(fileItem.mtime).getTime() : 0;
        const size = fileItem.size ?? 0;
        return lazyProps.mtime === mtime && lazyProps.size === size;
    }

    /** 按 hash 与同名规则将插件加入列表，返回是否被保留 */
    private addPluginWithDedupe(
        plugin: Plugin,
        allPlugins: Plugin[],
        pluginMtimes: Map<Plugin, number>,
        mtime: number,
    ) {
        const _pluginIndex = allPlugins.findIndex(p => p.hash === plugin.hash);
        if (_pluginIndex !== -1) {
            // 重复插件，直接忽略
            return false;
        }
        if (
            plugin.state !== PluginState.Mounted &&
            plugin.state !== PluginState.Initializing
        ) {
            return false;
        }
        // 同名插件只保留一个 (如自动下载并发写入产生的重复文件)
        const _dupNameIndex = allPlugins.findIndex(
            p => p.name === plugin.name,
        );
        if (_dupNameIndex !== -1) {
            const existing = allPlugins[_dupNameIndex];
            if (
                isPluginNewer(
                    plugin,
                    existing,
                    mtime,
                    pluginMtimes.get(existing) ?? 0,
                )
            ) {
                allPlugins[_dupNameIndex] = plugin;
                pluginMtimes.set(plugin, mtime);
                return true;
            }
            return false;
        }
        allPlugins.push(plugin);
        pluginMtimes.set(plugin, mtime);
        return true;
    }

    /** 首帧渲染后，空闲时逐个补齐未命中缓存的插件，避免阻塞启动 */
    private schedulePendingPluginLoad(
        pendingFiles: Array<{ path: string; mtime: number; size: number }>,
    ) {
        let cursor = 0;
        const processNext = async () => {
            while (cursor < pendingFiles.length) {
                const item = pendingFiles[cursor++];
                let funcCode: string;
                try {
                    funcCode = await readFile(item.path, "utf8");
                } catch {
                    continue;
                }
                const plugin = new Plugin(funcCode, item.path);
                plugin.fileMtime = item.mtime;
                plugin.fileSize = item.size;

                if (plugin.state !== PluginState.Mounted) {
                    // 记录失败标记，下次启动不再重复解析
                    plugin.cacheDirty = false;
                    pluginCacheStore.set(
                        item.path,
                        JSON.stringify({
                            error: true,
                            path: item.path,
                            mtime: item.mtime,
                            size: item.size,
                        }),
                    );
                    continue;
                }

                const allPlugins = [...this.getPlugins()];
                const pluginMtimes = new Map<Plugin, number>();
                allPlugins.forEach(p =>
                    pluginMtimes.set(p, p.fileMtime ?? 0),
                );
                const kept = this.addPluginWithDedupe(
                    plugin,
                    allPlugins,
                    pluginMtimes,
                    item.mtime,
                );
                if (kept) {
                    this.setPlugins(allPlugins);
                } else {
                    // 重复插件也写入缓存，下次启动可直接跳过解析
                    this.updatePluginCache(plugin);
                }
                // 让出 JS 线程，避免后台解析造成连续掉帧
                await new Promise(resolve => setTimeout(resolve, 200));
            }
        };
        InteractionManager.runAfterInteractions(() => {
            setTimeout(() => {
                processNext().catch(emptyFunction);
            }, 800);
        });
    }

    /**
     * 初始化插件管理器，从文件系统加载所有插件
     * 读取插件目录中的所有.js文件并创建插件实例
     * @throws 如果插件初始化失败则抛出异常
     */
    async setup() {
        try {
            await pluginMeta.migratePluginMeta();
            // 加载插件
            const pluginsFileItems = (await readDir(pathConst.pluginPath)).filter(
                pluginFileItem =>
                    pluginFileItem.isFile() &&
                    (pluginFileItem.name?.endsWith?.(".js") ||
                        pluginFileItem.path?.endsWith?.(".js")),
            );

            const allPlugins: Array<Plugin> = [];
            /** 记录插件文件的修改时间, 版本号相同时用于判断保留哪个 */
            const pluginMtimes = new Map<Plugin, number>();
            /** 未命中缓存的文件，首帧后后台解析 */
            const pendingFiles: Array<{
                path: string;
                mtime: number;
                size: number;
            }> = [];
            const knownPaths = new Set<string>();

            for (let i = 0; i < pluginsFileItems.length; ++i) {
                const pluginFileItem = pluginsFileItems[i];
                knownPaths.add(pluginFileItem.path);
                const mtime = pluginFileItem.mtime
                    ? new Date(pluginFileItem.mtime).getTime()
                    : 0;
                const size = pluginFileItem.size ?? 0;

                const cachedRaw = pluginCacheStore.getString(
                    pluginFileItem.path,
                );
                const lazyProps = cachedRaw ? safeParse(cachedRaw) : null;
                if (lazyProps && lazyProps.error) {
                    // 之前解析失败的插件，文件未变化则跳过
                    const sameFile =
                        lazyProps.mtime === undefined ||
                        lazyProps.size === undefined ||
                        (lazyProps.mtime === mtime &&
                            lazyProps.size === size);
                    if (sameFile) {
                        continue;
                    }
                }
                if (!this.isPluginCacheValid(lazyProps, pluginFileItem)) {
                    pendingFiles.push({
                        path: pluginFileItem.path,
                        mtime,
                        size,
                    });
                    continue;
                }
                // 命中缓存：仅构造轻量插件壳，真正使用时再读取并解析插件代码
                lazyProps.loadFuncCode = async () =>
                    await readFile(pluginFileItem.path, "utf8");
                const plugin = new Plugin(
                    null,
                    pluginFileItem.path,
                    lazyProps,
                );
                plugin.fileMtime = lazyProps.mtime ?? mtime;
                plugin.fileSize = lazyProps.size ?? size;
                this.addPluginWithDedupe(
                    plugin,
                    allPlugins,
                    pluginMtimes,
                    mtime,
                );
            }

            // 清理磁盘上已不存在的插件缓存
            const cachedKeys = pluginCacheStore.getAllKeys();
            cachedKeys.forEach(key => {
                if (!knownPaths.has(key)) {
                    pluginCacheStore.delete(key);
                }
            });

            this.setPlugins(allPlugins);

            if (pendingFiles.length) {
                this.schedulePendingPluginLoad(pendingFiles);
            }
        } catch (e: any) {
            ToastAndroid.show(
                `插件初始化失败:${e?.message ?? e}`,
                ToastAndroid.LONG,
            );
            errorLog("插件初始化失败", e?.message);
            throw e;
        }

        Plugin.injectDependencies(this);
    }

    /**
     * 从本地文件安装插件
     * @param pluginPath - 插件文件路径
     * @param config - 安装配置选项
     * @param config.notCheckVersion - 为true时跳过版本检查
     * @param config.useExpoFs - 为true时使用Expo文件系统代替React Native的文件系统
     * @returns 安装结果，包含成功状态和相关信息
     */
    async installPluginFromLocalFile(
        pluginPath: string,
        config?: IInstallPluginConfig & {
            useExpoFs?: boolean;
        },
    ): Promise<IInstallPluginResult> {
        let funcCode: string;
        if (config?.useExpoFs) {
            funcCode = await readAsStringAsync(pluginPath);
        } else {
            funcCode = await readFile(pluginPath, "utf8");
        }

        if (!funcCode) {
            return {
                success: false,
                message: "插件无法识别",
            };
        }

        // 插件列表的读写必须串行, 否则并发安装会相互覆盖或产生重复插件
        return this.runInstallTask(async () => {
            const plugin = new Plugin(funcCode, pluginPath);
            let allPlugins = [...this.getPlugins()];

            const _pluginIndex = allPlugins.findIndex(
                p => p.hash === plugin.hash,
            );
            if (_pluginIndex !== -1) {
                // 静默忽略
                return {
                    success: true,
                    message: "插件已安装",
                    pluginName: plugin.name,
                    pluginHash: plugin.hash,
                };
            }
            const oldVersionPlugin = allPlugins.find(
                p => p.name.trim() === plugin.name.trim(),
            );
            if (oldVersionPlugin && !config?.notCheckVersion) {
                const cmp = comparePluginVersion(
                    oldVersionPlugin.instance.version,
                    plugin.instance.version,
                );
                if (cmp !== null && cmp > 0) {
                    return {
                        success: false,
                        message: "已安装更新版本的插件",
                        pluginName: plugin.name,
                        pluginHash: plugin.hash,
                    };
                }
            }

            if (plugin.state === PluginState.Mounted) {
                const fn = nanoid();
                if (oldVersionPlugin) {
                    allPlugins = allPlugins.filter(
                        _ => _.hash !== oldVersionPlugin.hash,
                    );
                    try {
                        await unlink(oldVersionPlugin.path);
                        pluginCacheStore.delete(oldVersionPlugin.path);
                    } catch {}
                }
                const _pluginPath = `${pathConst.pluginPath}${fn}.js`;
                await copyFile(pluginPath, _pluginPath);
                plugin.path = _pluginPath;
                allPlugins = allPlugins.concat(plugin);
                this.setPlugins(allPlugins);

                return {
                    success: true,
                    pluginName: plugin.name,
                    pluginHash: plugin.hash,
                };
            }
            return {
                success: false,
                message: "插件无法解析",
            };
        });
    }

    /**
     * 从URL安装插件
     * @param url - 下载插件的URL
     * @param config - 安装配置选项
     * @param config.notCheckVersion - 为true时跳过版本检查
     * @returns 安装结果，包含成功状态和相关信息
     */
    async installPluginFromUrl(
        url: string,
        config?: IInstallPluginConfig,
    ): Promise<IInstallPluginResult> {
        try {
            const funcCode = (
                await axios.get(url, {
                    headers: {
                        "Cache-Control": "no-cache",
                        Pragma: "no-cache",
                        Expires: "0",
                    },
                })
            ).data;
            if (!funcCode) {
                return {
                    success: false,
                    message: "插件无法识别",
                    pluginUrl: url,
                };
            }

            // 下载可以并行, 但插件列表的读写必须串行
            return await this.runInstallTask(async () => {
                const plugin = new Plugin(funcCode, "");
                let allPlugins = [...this.getPlugins()];
                const pluginIndex = allPlugins.findIndex(
                    p => p.hash === plugin.hash,
                );
                if (pluginIndex !== -1) {
                    // 静默忽略
                    return {
                        success: true,
                        message: "插件已安装",
                        pluginName: plugin.name,
                        pluginHash: plugin.hash,
                        pluginUrl: url,
                    };
                }
                const oldVersionPlugin = allPlugins.find(
                    p => p.name.trim() === plugin.name.trim(),
                );
                if (oldVersionPlugin && !config?.notCheckVersion) {
                    const cmp = comparePluginVersion(
                        oldVersionPlugin.instance.version,
                        plugin.instance.version,
                    );
                    if (cmp !== null && cmp > 0) {
                        return {
                            success: false,
                            message: "已安装更新版本的插件",
                            pluginName: plugin.name,
                            pluginHash: plugin.hash,
                            pluginUrl: url,
                        };
                    }
                }

                if (plugin.hash !== "") {
                    const fn = nanoid();
                    const _pluginPath = `${pathConst.pluginPath}${fn}.js`;
                    await writeFile(_pluginPath, funcCode, "utf8");
                    plugin.path = _pluginPath;
                    allPlugins = allPlugins.concat(plugin);
                    if (oldVersionPlugin) {
                        allPlugins = allPlugins.filter(
                            _ => _.hash !== oldVersionPlugin.hash,
                        );
                        try {
                            await unlink(oldVersionPlugin.path);
                            pluginCacheStore.delete(oldVersionPlugin.path);
                        } catch {}
                    }
                    this.setPlugins(allPlugins);
                    return {
                        success: true,
                        pluginName: plugin.name,
                        pluginHash: plugin.hash,
                        pluginUrl: url,
                    };
                }
                return {
                    success: false,
                    message: "插件无法解析",
                    pluginUrl: url,
                };
            });
        } catch (e: any) {
            devLog("error", "URL安装插件失败", e, e?.message);
            errorLog("URL安装插件失败", e);

            if (e?.response?.statusCode === 404) {
                return {
                    success: false,
                    message: "插件不存在，请联系插件作者",
                    pluginUrl: url,
                };
            } else {
                return {
                    success: false,
                    message: e?.message ?? "",
                    pluginUrl: url,
                };
            }
        }
    }

    /**
     * 通过哈希值卸载插件
     * @param hash - 要卸载的插件哈希值
     */
    async uninstallPlugin(hash: string) {
        let plugins = [...this.getPlugins()];
        const targetIndex = plugins.findIndex(_ => _.hash === hash);
        if (targetIndex !== -1) {
            try {
                const pluginName = plugins[targetIndex].name;
                await unlink(plugins[targetIndex].path);
                pluginCacheStore.delete(plugins[targetIndex].path);
                plugins = plugins.filter(_ => _.hash !== hash);
                this.setPlugins(plugins);
                // 防止其他重名
                if (plugins.every(_ => _.name !== pluginName)) {
                    removeAllMediaExtra(pluginName);
                }
            } catch {}
        }
    }

    /**
     * 卸载系统中的所有插件
     * 同时清理媒体额外数据并删除插件文件
     */
    async uninstallAllPlugins() {
        await Promise.all(
            this.getPlugins().map(async plugin => {
                try {
                    const pluginName = plugin.name;
                    await unlink(plugin.path);
                    removeAllMediaExtra(pluginName);
                } catch (e) {}
            }),
        );
        this.setPlugins([]);
        pluginCacheStore.clearAll();

        /** 清除空余文件，异步做就可以了 */
        readDir(pathConst.pluginPath)
            .then(fns => {
                fns.forEach(fn => {
                    unlink(fn.path).catch(emptyFunction);
                });
            })
            .catch(emptyFunction);
    }

    /**
     * 使用插件的源URL更新插件
     * @param plugin - 要更新的插件实例
     * @throws 如果插件没有源URL或更新失败时抛出错误
     */
    async updatePlugin(plugin: Plugin) {
        const updateUrl = plugin.instance.srcUrl;
        if (!updateUrl) {
            throw new Error("没有更新源");
        }
        try {
            await this.installPluginFromUrl(updateUrl);
        } catch (e: any) {
            if (e.message === "插件已安装") {
                throw new Error(i18n.t("checkUpdate.error.latestVersion"));
            } else {
                throw e;
            }
        }
    }

    /**
     * 通过媒体项的平台信息获取对应的插件
     * @param mediaItem - 包含平台信息的媒体项
     * @returns 与媒体平台匹配的插件实例或undefined
     */
    getByMedia(mediaItem: ICommon.IMediaBase) {
        return this.getByName(mediaItem?.platform);
    }

    /**
     * 通过名称获取插件
     * @param name - 要查找的插件名称
     * @returns 匹配名称的插件实例或本地文件插件
     */
    getByName(name: string) {
        return name === localPluginPlatform
            ? localFilePlugin
            : this.getPlugins().find(_ => _.name === name);
    }

    /**
     * 通过哈希值获取插件
     * @param hash - 要查找的插件哈希值
     * @returns 匹配哈希的插件实例或本地文件插件
     */
    getByHash(hash: string) {
        return hash === localPluginHash
            ? localFilePlugin
            : this.getPlugins().find(_ => _.hash === hash);
    }

    /**
     * 获取所有已启用的插件
     * @returns 已启用的插件实例数组
     */
    getEnabledPlugins() {
        return this.getPlugins().filter(it =>
            pluginMeta.isPluginEnabled(it.name),
        );
    }

    /**
     * 获取按顺序排序的所有插件
     * @returns 按定义顺序排序的插件实例数组
     */
    getSortedPlugins() {
        const order = pluginMeta.getPluginOrder();
        return [...this.getPlugins()].sort((a, b) =>
            (order[a.name] ?? Infinity) - (order[b.name] ?? Infinity) < 0
                ? -1
                : 1,
        );
    }

    /**
     * 获取所有支持搜索功能的已启用插件
     * @param supportedSearchType - 可选的搜索媒体类型过滤器
     * @returns 可搜索的插件实例数组
     */
    getSearchablePlugins(supportedSearchType?: ICommon.SupportMediaType) {
        // 同名插件只返回一个, 避免歌词/搜索等界面出现重复的插件 Tab
        const seenNames = new Set<string>();
        return this.getPlugins().filter(it => {
            if (
                !pluginMeta.isPluginEnabled(it.name) ||
                !it.supportedMethods.has("search")
            ) {
                return false;
            }
            if (
                supportedSearchType &&
                it.instance.supportedSearchType &&
                !it.instance.supportedSearchType.includes(supportedSearchType)
            ) {
                return false;
            }
            if (seenNames.has(it.name)) {
                return false;
            }
            seenNames.add(it.name);
            return true;
        });
    }

    /**
     * 获取所有支持搜索功能的已启用插件，并按顺序排序
     * @param supportedSearchType - 可选的搜索媒体类型过滤器
     * @returns 按顺序排序的可搜索插件实例数组
     */
    getSortedSearchablePlugins(supportedSearchType?: ICommon.SupportMediaType) {
        const order = pluginMeta.getPluginOrder();
        const sorted = [...this.getSearchablePlugins(supportedSearchType)].sort(
            (a, b) =>
                (order[a.name] ?? Infinity) - (order[b.name] ?? Infinity) < 0
                    ? -1
                    : 1,
        );
        // 歌词搜索时「歌词网」「one-酷狗」优先展示
        return supportedSearchType === "lyric"
            ? sortLyricPlugins(sorted)
            : sorted;
    }

    /**
     * 获取所有实现特定功能的已启用插件
     * @param ability - 要检查的方法/功能名称
     * @returns 具有指定功能的插件实例数组
     */
    getPluginsWithAbility(ability: keyof IPlugin.IPluginInstanceMethods) {
        return this.getPlugins().filter(
            it =>
                pluginMeta.isPluginEnabled(it.name) &&
                it.supportedMethods.has(ability),
        );
    }

    /**
     * 获取所有实现特定功能的已启用插件，并按顺序排序
     * @param ability - 要检查的方法/功能名称
     * @returns 按顺序排序的具有指定功能的插件实例数组
     */
    getSortedPluginsWithAbility(ability: keyof IPlugin.IPluginInstanceMethods) {
        const order = pluginMeta.getPluginOrder();
        return [...this.getPluginsWithAbility(ability)].sort((a, b) =>
            (order[a.name] ?? Infinity) - (order[b.name] ?? Infinity) < 0
                ? -1
                : 1,
        );
    }

    /**
     * 设置插件的启用状态并发送事件通知
     * @param plugin - 要修改的插件实例
     * @param enabled - 是否启用插件
     */
    setPluginEnabled(plugin: Plugin, enabled: boolean) {
        ee.emit("enabled-updated", plugin.name, enabled);
        pluginMeta.setPluginEnabled(plugin.name, enabled);
    }

    /**
     * 检查插件是否已启用
     * @param plugin - 要检查的插件实例
     * @returns 表示插件是否启用的布尔值
     */
    isPluginEnabled(plugin: Plugin) {
        return pluginMeta.isPluginEnabled(plugin.name);
    }

    /**
     * 设置插件的排序顺序并发送顺序更新事件
     * @param sortedPlugins - 按期望顺序排列的插件实例数组
     */
    setPluginOrder(sortedPlugins: Plugin[]) {
        const orderMap: Record<string, number> = {};
        sortedPlugins.forEach((plugin, index) => {
            orderMap[plugin.name] = index;
        });
        pluginMeta.setPluginOrder(orderMap);
        ee.emit("order-updated");
    }

    setUserVariables(plugin: Plugin, userVariables: Record<string, string>) {
        pluginMeta.setUserVariables(plugin.name, userVariables);
    }

    getUserVariables(plugin: Plugin) {
        return pluginMeta.getUserVariables(plugin.name);
    }

    setAlternativePluginName(plugin: Plugin, alternativePluginName: string) {
        pluginMeta.setAlternativePlugin(plugin.name, alternativePluginName);
    }

    getAlternativePluginName(plugin: Plugin) {
        return pluginMeta.getAlternativePlugin(plugin.name);
    }

    getAlternativePlugin(plugin: Plugin) {
        const alternativePluginName = this.getAlternativePluginName(plugin);
        if (alternativePluginName) {
            return this.getByName(alternativePluginName);
        }
        return null;
    }
}

const pluginManager = new PluginManager();

export const usePlugins = () => useAtomValue(pluginsAtom);

export function useSortedPlugins() {
    const plugins = useAtomValue(pluginsAtom);
    const [sortedPlugins, setSortedPlugins] = useState<Plugin[]>(
        pluginManager.getSortedPlugins(),
    );

    useEffect(() => {
        const callback = () => {
            const order = pluginMeta.getPluginOrder();
            setSortedPlugins(
                [...plugins].sort((a, b) =>
                    (order[a.name] ?? Infinity) - (order[b.name] ?? Infinity) <
                    0
                        ? -1
                        : 1,
                ),
            );
        };

        ee.on("order-updated", callback);
        callback();
        return () => {
            ee.off("order-updated", callback);
        };
    }, [plugins]);

    return sortedPlugins;
}

export function usePluginEnabled(plugin: Plugin) {
    const [enabled, setEnabled] = useState(
        pluginManager.isPluginEnabled(plugin),
    );

    useEffect(() => {
        const callback = (pluginName: string, _enabled: boolean) => {
            if (pluginName === plugin?.name) {
                setEnabled(_enabled);
            }
        };

        ee.on("enabled-updated", callback);
        return () => {
            ee.off("enabled-updated", callback);
        };
    }, [plugin]);

    return enabled;
}

export default pluginManager;
export { Plugin };
