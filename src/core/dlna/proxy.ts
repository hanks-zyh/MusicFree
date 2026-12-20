import { Buffer } from "buffer";
import DeviceInfo from "react-native-device-info";
import RNFS from "react-native-fs";
import TcpSocket from "react-native-tcp-socket";

/**
 * DLNA 本地代理
 *
 * 小爱音箱等渲染器只会裸 GET 我们下发的 URL，无法携带插件要求的
 * Referer / User-Agent 等请求头。这里先用带请求头的下载把音源缓存到
 * 本地，再在手机局域网内起一个支持 Range 的 HTTP 服务，把代理地址推给
 * 音箱，从而绕过请求头限制。
 */

const PORT = 18889;
const CHUNK_SIZE = 64 * 1024;

let server: TcpSocket.Server | null = null;
let cachePath: string | null = null;
let audioMime = "audio/mpeg";

export interface IAudioProxy {
    url: string;
    filePath: string;
}

function safeHeaders(headers?: Record<string, string>) {
    const allowed = [
        "referer",
        "user-agent",
        "cookie",
        "authorization",
        "origin",
        "accept",
    ];
    const result: Record<string, string> = {};
    Object.entries(headers ?? {}).forEach(([key, value]) => {
        if (allowed.includes(key.toLowerCase()) && value) {
            result[key] = value;
        }
    });
    return result;
}

function getExtension(url: string) {
    const match = /\.[a-z0-9]{2,4}(?:[?#]|$)/i.exec(url);
    if (!match) {
        return "mp3";
    }
    const token = match[0];
    const suffix = token.search(/[?#]/);
    return (suffix === -1 ? token.slice(1) : token.slice(1, suffix)) || "mp3";
}

async function handleRequest(socket: TcpSocket.Socket, data: string) {
    if (!data.includes("\r\n\r\n") || !cachePath) {
        return;
    }
    const head = data.split("\r\n\r\n")[0];
    const lines = head.split("\r\n");
    const method = (lines[0] ?? "").split(" ")[0]?.toUpperCase();
    const rangeLine = lines.find(line => /^range:/i.test(line));

    let size = 0;
    try {
        size = (await RNFS.stat(cachePath)).size;
    } catch {
        socket.end();
        return;
    }

    let start = 0;
    let end = Math.max(0, size - 1);
    let status = 200;
    const match = rangeLine ? /bytes=(\d+)-(\d*)/i.exec(rangeLine) : null;
    if (match) {
        start = Math.min(Number(match[1]), end);
        end = match[2] ? Math.min(Number(match[2]), end) : end;
        status = 206;
    }
    const length = Math.max(0, end - start + 1);

    const responseHeaders = [
        `HTTP/1.1 ${status} ${status === 206 ? "Partial Content" : "OK"}`,
        `Content-Type: ${audioMime}`,
        `Content-Length: ${length}`,
        "Accept-Ranges: bytes",
        "Connection: close",
        ...(status === 206
            ? [`Content-Range: bytes ${start}-${end}/${size}`]
            : []),
        "",
        "",
    ].join("\r\n");
    socket.write(responseHeaders, "utf8");

    if (method === "HEAD" || length === 0) {
        socket.end();
        return;
    }

    let offset = start;
    while (offset <= end && !socket.destroyed) {
        const currentLength = Math.min(CHUNK_SIZE, end - offset + 1);
        try {
            const base64 = await RNFS.read(
                cachePath,
                currentLength,
                offset,
                "base64",
            );
            await new Promise<void>((resolve, reject) => {
                socket.write(Buffer.from(base64, "base64"), undefined, err =>
                    err ? reject(err) : resolve(),
                );
            });
        } catch {
            break;
        }
        offset += currentLength;
    }
    socket.end();
}

export async function startAudioProxy(
    sourceUrl: string,
    headers: Record<string, string> | undefined,
    mimeType: string,
    userAgent?: string,
): Promise<IAudioProxy> {
    await stopAudioProxy();

    const name = `dlna-${Date.now()}.${getExtension(sourceUrl)}`;
    const path = `${RNFS.CachesDirectoryPath}/${name}`;
    const requestHeaders = safeHeaders(headers);
    if (userAgent && !requestHeaders["User-Agent"] && !requestHeaders["user-agent"]) {
        requestHeaders["User-Agent"] = userAgent;
    }

    const download = await RNFS.downloadFile({
        fromUrl: sourceUrl,
        toFile: path,
        headers: requestHeaders,
    }).promise;
    if (download.statusCode !== 200) {
        throw new Error(`准备投屏音源失败 (HTTP ${download.statusCode})`);
    }

    cachePath = path;
    audioMime = mimeType;

    const newServer = TcpSocket.createServer(socket => {
        socket.on("data", data => {
            handleRequest(socket, typeof data === "string" ? data : data.toString()).catch(
                () => socket.end(),
            );
        });
        socket.on("error", () => {});
    });
    await new Promise<void>((resolve, reject) => {
        newServer.on("error", reject);
        newServer.listen(
            { port: PORT, host: "0.0.0.0", reuseAddress: true },
            resolve,
        );
    });
    server = newServer;

    const ip = await DeviceInfo.getIpAddress();
    return { url: `http://${ip}:${PORT}/${name}`, filePath: path };
}

export async function stopAudioProxy() {
    const currentServer = server;
    server = null;
    if (currentServer) {
        await new Promise<void>(resolve => {
            currentServer.close(() => resolve());
        }).catch(() => {});
    }
    if (cachePath) {
        const path = cachePath;
        cachePath = null;
        await RNFS.unlink(path).catch(() => {});
    }
}
