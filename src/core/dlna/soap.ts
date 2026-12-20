import { XMLParser } from "fast-xml-parser";
import { URL } from "react-native-url-polyfill";

/**
 * 轻量 UPnP AV / DLNA 控制点实现
 *
 * 原生模块只负责 SSDP 发现；部分渲染器（在 description XML 里把服务放在
 * 内嵌 device 中，或 serviceType 不是标准 urn:schemas-upnp-org:...）会导致
 * 原生层拿不到 controlURL。这里直接用设备描述 URL 解析出控制地址，再通过
 * SOAP 调用 AVTransport / RenderingControl，与网易云、QQ 音乐的投屏路径一致。
 */

const AVTRANSPORT_SERVICE = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_SERVICE = "urn:schemas-upnp-org:service:RenderingControl:1";

const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
});

export interface IDlnaControlUrls {
    controlURL: string;
    renderingControlURL?: string;
    eventSubURL?: string;
    avTransportServiceType?: string;
    renderingServiceType?: string;
}

export interface IDlnaTransportStatus {
    isPlaying: boolean;
    duration: number;
    position: number;
    volume: number;
}

export function escapeXml(value: string | number) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function toArray<T>(value: T | T[] | undefined | null): T[] {
    if (value === undefined || value === null) {
        return [];
    }
    return Array.isArray(value) ? value : [value];
}

function toText(value: any): string {
    if (typeof value === "string") {
        return value;
    }
    if (typeof value === "number") {
        return String(value);
    }
    if (value && typeof value === "object" && "#text" in value) {
        return String(value["#text"]);
    }
    return "";
}

function resolveUrl(base: string, path: string) {
    if (!path) {
        return "";
    }
    try {
        return new URL(path, base).toString();
    } catch {
        return path.startsWith("/") ? path : `${base}/${path}`;
    }
}

/** 有些设备把 AVTransport 放在内嵌 device 里，递归查找 */
function findServices(node: any, base: string): IDlnaControlUrls | null {
    if (!node || typeof node !== "object") {
        return null;
    }
    const services = toArray(node.serviceList?.service);
    let avTransport: IDlnaControlUrls | null = null;
    let rendering: Pick<IDlnaControlUrls, "renderingControlURL" | "renderingServiceType"> | null = null;
    for (const service of services) {
        const type = toText(service?.serviceType);
        const controlURL = resolveUrl(base, toText(service?.controlURL));
        if (!controlURL) {
            continue;
        }
        if (type.includes("AVTransport") && !avTransport) {
            avTransport = {
                controlURL,
                eventSubURL: resolveUrl(base, toText(service?.eventSubURL)),
                avTransportServiceType: type,
            };
        }
        if (type.includes("RenderingControl") && !rendering) {
            rendering = {
                renderingControlURL: controlURL,
                renderingServiceType: type,
            };
        }
    }
    if (avTransport) {
        return { ...avTransport, ...(rendering ?? {}) };
    }
    for (const child of toArray(node.deviceList?.device)) {
        const found = findServices(child, base);
        if (found) {
            return found;
        }
    }
    return null;
}

/** 读取设备描述 XML，解析出 AVTransport / RenderingControl 的控制地址 */
export async function fetchControlUrls(
    location?: string,
): Promise<IDlnaControlUrls> {
    if (!location) {
        throw new Error("设备缺少描述地址，请重新搜索设备");
    }
    const response = await fetch(location, {
        headers: { Accept: "text/xml, application/xml" },
    });
    if (!response.ok) {
        throw new Error(`读取设备描述失败 (HTTP ${response.status})`);
    }
    const document = parser.parse(await response.text());
    const root = document.root ?? document;
    const base = toText(root.URLBase) || location;
    const found = findServices(root.device, base);
    if (!found) {
        throw new Error("设备描述中未找到 AVTransport 服务");
    }
    return found;
}

async function soapRequest(
    controlURL: string,
    serviceType: string,
    action: string,
    args: Record<string, string> = {},
) {
    const argumentsXml = Object.entries(args)
        .map(([key, value]) => `<${key}>${value}</${key}>`)
        .join("");
    const body =
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>" +
        "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" " +
        "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">" +
        `<s:Body><u:${action} xmlns:u="${serviceType}">${argumentsXml}</u:${action}>` +
        "</s:Body></s:Envelope>";

    const response = await fetch(controlURL, {
        method: "POST",
        headers: {
            "Content-Type": "text/xml; charset=\"utf-8\"",
            SOAPACTION: `"${serviceType}#${action}"`,
        },
        body,
    });
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`DLNA ${action} 失败 (HTTP ${response.status})`);
    }
    const parsed = parser.parse(text);
    const fault = parsed?.Envelope?.Body?.Fault;
    if (fault) {
        const detail =
            toText(fault.faultstring) ||
            toText(fault.detail?.UPnPError?.errorDescription) ||
            "未知错误";
        throw new Error(`DLNA ${action} 失败: ${detail}`);
    }
    return parsed?.Envelope?.Body?.[`${action}Response`] ?? {};
}

function formatTime(seconds: number) {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    return [hours, minutes, rest].map(it => String(it).padStart(2, "0")).join(":");
}

function parseTime(value: any) {
    const text = toText(value);
    if (!text) {
        return 0;
    }
    const parts = text.split(":").map(Number);
    if (parts.some(Number.isNaN)) {
        return 0;
    }
    return parts.reduce((total, part) => total * 60 + part, 0);
}

function getProtocolInfo(mimeType: string) {
    // DLNA 渲染器（尤其小米/小爱）通常需要明确的 DLNA.ORG_PN
    const profiles: Record<string, string> = {
        "audio/mpeg": "MP3",
        "audio/mp4": "MP4_AAC",
        "audio/flac": "FLAC",
        "audio/wav": "WAV",
        "audio/ogg": "OGG",
    };
    const profile = profiles[mimeType];
    return profile
        ? `http-get:*:${mimeType}:DLNA.ORG_PN=${profile};DLNA.ORG_OP=01;DLNA.ORG_CI=0`
        : `http-get:*:${mimeType}:DLNA.ORG_OP=01`;
}

export async function setAVTransportURI(
    urls: IDlnaControlUrls,
    url: string,
    title: string,
    mimeType: string,
) {
    const metadata =
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" " +
        "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\" " +
        "xmlns:dc=\"http://purl.org/dc/elements/1.1/\">" +
        "<item id=\"0\" parentID=\"-1\" restricted=\"1\">" +
        `<dc:title>${escapeXml(title)}</dc:title>` +
        "<upnp:class>object.item.audioItem.musicTrack</upnp:class>" +
        `<res protocolInfo="${escapeXml(getProtocolInfo(mimeType))}">${escapeXml(url)}</res>` +
        "</item></DIDL-Lite>";
    await soapRequest(urls.controlURL, urls.avTransportServiceType ?? AVTRANSPORT_SERVICE, "SetAVTransportURI", {
        InstanceID: "0",
        CurrentURI: escapeXml(url),
        CurrentURIMetaData: escapeXml(metadata),
    });
}

export function play(urls: IDlnaControlUrls) {
    return soapRequest(urls.controlURL, urls.avTransportServiceType ?? AVTRANSPORT_SERVICE, "Play", {
        InstanceID: "0",
        Speed: "1",
    });
}

export function pause(urls: IDlnaControlUrls) {
    return soapRequest(urls.controlURL, urls.avTransportServiceType ?? AVTRANSPORT_SERVICE, "Pause", {
        InstanceID: "0",
    });
}

export function stop(urls: IDlnaControlUrls) {
    return soapRequest(urls.controlURL, urls.avTransportServiceType ?? AVTRANSPORT_SERVICE, "Stop", {
        InstanceID: "0",
    });
}

export function seek(urls: IDlnaControlUrls, position: number) {
    return soapRequest(urls.controlURL, urls.avTransportServiceType ?? AVTRANSPORT_SERVICE, "Seek", {
        InstanceID: "0",
        Unit: "REL_TIME",
        Target: escapeXml(formatTime(position)),
    });
}

export async function getTransportStatus(
    urls: IDlnaControlUrls,
): Promise<IDlnaTransportStatus> {
    const positionInfo = await soapRequest(
        urls.controlURL,
        urls.avTransportServiceType ?? AVTRANSPORT_SERVICE,
        "GetPositionInfo",
        { InstanceID: "0" },
    );
    const transportInfo = await soapRequest(
        urls.controlURL,
        urls.avTransportServiceType ?? AVTRANSPORT_SERVICE,
        "GetTransportInfo",
        { InstanceID: "0" },
    );
    const state = toText(transportInfo.CurrentTransportState).toUpperCase();
    return {
        isPlaying: state === "PLAYING",
        duration: parseTime(positionInfo.TrackDuration),
        position: parseTime(positionInfo.RelTime),
        volume: 100,
    };
}

export async function setVolume(urls: IDlnaControlUrls, volume: number) {
    if (!urls.renderingControlURL) {
        return;
    }
    await soapRequest(
        urls.renderingControlURL,
        urls.renderingServiceType ?? RENDERING_SERVICE,
        "SetVolume",
        {
            InstanceID: "0",
            Channel: "Master",
            DesiredVolume: escapeXml(Math.max(0, Math.min(100, Math.round(volume)))),
        },
    );
}
