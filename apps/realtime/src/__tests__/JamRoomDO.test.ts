import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientMessage, ServerMessage } from "@prismdaw/shared";
import { JamRoomDO } from "../JamRoomDO";
import type { Env } from "../env";

vi.mock("cloudflare:workers", () => {
    interface MockDurableObjectContext {
        storage: {
            get: <V>(key: string) => Promise<V | undefined>;
            put: (key: string, value: unknown) => Promise<void>;
        };
        getWebSockets: () => WebSocket[];
        acceptWebSocket: (ws: WebSocket) => void;
    }

    class MockDurableObject<T = unknown> {
        ctx: MockDurableObjectContext;
        env: T;
        private sockets: WebSocket[] = [];
        private store = new Map<string, unknown>();

        constructor(ctx: unknown, env: T) {
            this.env = env;
            const customCtx = (ctx ?? {}) as Partial<MockDurableObjectContext>;

            this.ctx = {
                storage: customCtx.storage ?? {
                    get: async <V>(key: string) => this.store.get(key) as V | undefined,
                    put: async (key: string, value: unknown) => {
                        this.store.set(key, structuredClone(value));
                    },
                },
                getWebSockets:
                    customCtx.getWebSockets ?? (() => this.sockets.filter((s) => s.readyState === 1)),
                acceptWebSocket:
                    customCtx.acceptWebSocket ??
                    ((ws: WebSocket) => {
                        if (!this.sockets.includes(ws)) {
                            this.sockets.push(ws);
                        }
                    }),
            };
        }
    }

    return { DurableObject: MockDurableObject };
});

type MockWebSocketPairInstance = {
    0: WebSocket;
    1: WebSocket;
};

type MockWebSocketPairConstructor = new () => MockWebSocketPairInstance;

type GlobalWithWebSocketPair = typeof globalThis & {
    WebSocketPair?: MockWebSocketPairConstructor;
};

function createMockServerSocket(sent: string[]) {
    let attachment: unknown = null;
    const ws = {
        readyState: 1,
        send: (payload: string) => {
            sent.push(payload);
        },
        serializeAttachment: (value: unknown) => {
            attachment = structuredClone(value);
        },
        deserializeAttachment: () => attachment,
        close: () => {
            ws.readyState = 3;
        },
    };
    return ws as unknown as WebSocket & { sent: string[] };
}

function createTestJamRoomDO() {
    const connectedSockets: Array<WebSocket & { sent: string[] }> = [];
    const storageMap = new Map<string, unknown>();

    const ctx = {
        storage: {
            get: async <V>(key: string) => storageMap.get(key) as V | undefined,
            put: async (key: string, value: unknown) => {
                storageMap.set(key, structuredClone(value));
            },
        },
        getWebSockets: () => connectedSockets.filter((s) => s.readyState === 1),
        acceptWebSocket: (ws: WebSocket) => {
            const typed = ws as WebSocket & { sent: string[] };
            if (!connectedSockets.includes(typed)) {
                connectedSockets.push(typed);
            }
        },
    };

    const env = {} as Env;
    const DOConstructor = JamRoomDO as unknown as new (ctx: unknown, env: Env) => JamRoomDO;
    const roomDO = new DOConstructor(ctx, env);

    const attachClient = async (params: {
        roomId?: string;
        userId: string;
        displayName: string;
        role?: "host" | "performer" | "spectator";
    }) => {
        const sent: string[] = [];
        const serverSocket = createMockServerSocket(sent);
        const clientSocket = {} as WebSocket;

        const roomId = params.roomId ?? "room-test";
        const query = new URLSearchParams({
            userId: params.userId,
            displayName: params.displayName,
            ...(params.role ? { role: params.role } : {}),
        });

        const req = new Request(`https://example.com/rooms/${roomId}/ws?${query.toString()}`, {
            headers: { Upgrade: "websocket" },
        });

        const globalWithPair = globalThis as GlobalWithWebSocketPair;
        const previousPair = globalWithPair.WebSocketPair;
        const OriginalResponse = globalThis.Response;

        const MockPair = class {
            0 = clientSocket;
            1 = serverSocket;
        } as unknown as MockWebSocketPairConstructor;

        const MockResponse = class {
            status: number;
            webSocket?: unknown;
            body: BodyInit | null;

            constructor(body: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
                this.body = body;
                this.status = init?.status ?? 200;
                this.webSocket = init?.webSocket;
                if (this.status === 101) {
                    return this as unknown as Response;
                }
                return new OriginalResponse(body, init) as unknown as Response;
            }
        } as unknown as typeof Response;

        Object.assign(globalThis, {
            WebSocketPair: MockPair,
            Response: MockResponse,
        });

        let response: Response;
        try {
            response = await roomDO.fetch(req);
        } finally {
            Object.assign(globalThis, {
                WebSocketPair: previousPair,
                Response: OriginalResponse,
            });
        }

        return { response, serverSocket, sent };
    };

    return { roomDO, connectedSockets, attachClient };
}

describe("JamRoomDO realtime synchronization (Day 6)", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("routes client mutations, increments monotonic seq, and broadcasts deltas in JamRoomDO", async () => {
        const { roomDO, attachClient } = createTestJamRoomDO();

        const clientA = await attachClient({
            roomId: "room-sync",
            userId: "host-a",
            displayName: "Host A",
            role: "host",
        });

        const clientB = await attachClient({
            roomId: "room-sync",
            userId: "perf-b",
            displayName: "Performer B",
            role: "performer",
        });

        clientB.sent.length = 0;

        await roomDO.webSocketMessage(
            clientA.serverSocket,
            JSON.stringify({
                type: "PATTERN_STEP_TOGGLE",
                patternId: "pat-1",
                channelId: "kick",
                stepIndex: 1,
                active: true,
                velocity: 0.9,
            } satisfies ClientMessage),
        );

        expect(clientB.sent).toHaveLength(1);
        const broadcastFrame = JSON.parse(clientB.sent[0]!) as ServerMessage;
        expect(broadcastFrame.type).toBe("PATTERN_STEP_TOGGLE");
        if (broadcastFrame.type === "PATTERN_STEP_TOGGLE") {
            expect(broadcastFrame.seq).toBeGreaterThan(2);
            expect(broadcastFrame.senderId).toBe("host-a");
            expect(broadcastFrame.stepIndex).toBe(1);
            expect(broadcastFrame.active).toBe(true);
        }

        // Verify per-pattern CHANNEL_VOLUME_UPDATE clamping and broadcast with patternId
        clientB.sent.length = 0;
        await roomDO.webSocketMessage(
            clientA.serverSocket,
            JSON.stringify({
                type: "CHANNEL_VOLUME_UPDATE",
                patternId: "pat-1",
                channelId: "kick",
                volume: 1.5,
            } satisfies ClientMessage),
        );

        expect(clientB.sent).toHaveLength(1);
        const volumeFrame = JSON.parse(clientB.sent[0]!) as ServerMessage;
        expect(volumeFrame.type).toBe("CHANNEL_VOLUME_UPDATE");
        if (volumeFrame.type === "CHANNEL_VOLUME_UPDATE") {
            expect(volumeFrame.patternId).toBe("pat-1");
            expect(volumeFrame.channelId).toBe("kick");
            expect(volumeFrame.volume).toBe(1);
        }

        // Verify NOTE_UPSERT accepts full C2–C7 (36..96) range without clamping to 48..71
        clientB.sent.length = 0;
        await roomDO.webSocketMessage(
            clientA.serverSocket,
            JSON.stringify({
                type: "NOTE_UPSERT",
                patternId: "pat-1",
                channelId: "piano",
                note: {
                    id: "note-high-c7",
                    midi: 96,
                    startStep: 0,
                    durationSteps: 2,
                    velocity: 0.85,
                },
            } satisfies ClientMessage),
        );

        expect(clientB.sent).toHaveLength(1);
        const noteFrame = JSON.parse(clientB.sent[0]!) as ServerMessage;
        expect(noteFrame.type).toBe("NOTE_UPSERT");
        if (noteFrame.type === "NOTE_UPSERT") {
            expect(noteFrame.note.midi).toBe(96);
        }

        // Verify raw "ping" keepalive replies with "pong" without touching room state
        clientA.sent.length = 0;
        await roomDO.webSocketMessage(clientA.serverSocket, "ping");
        expect(clientA.sent).toEqual(["pong"]);

        // Verify ROOM_STATE_REPLACE updates authoritative room state and broadcasts ROOM_SNAPSHOT
        const clientC = await attachClient({
            roomId: "room-voice-relay",
            userId: "user-spectator",
            displayName: "Viewer",
            role: "spectator",
        });

        clientC.sent.length = 0;
        await roomDO.webSocketMessage(
            clientC.serverSocket,
            JSON.stringify({
                type: "ROOM_STATE_REPLACE",
                snapshot: {
                    songTitle: "Blocked Attempt",
                    channels: {},
                    patterns: {},
                    songClips: [],
                    transport: {
                        isPlaying: false,
                        bpm: 120,
                        currentStep: 0,
                        currentBar: 0,
                        songBar: 0,
                        loopEnabled: true,
                        mode: "pattern",
                        playbackMode: "pattern",
                        activePatternId: "pat-1",
                    },
                    shaderUniforms: {
                        presetId: "prism-wave",
                        intensity: 1,
                        speed: 1,
                        colorShift: 0,
                        bassReactivity: 1,
                        midReactivity: 0.8,
                        trebleReactivity: 0.7,
                    },
                },
            } satisfies ClientMessage),
        );
        expect(clientC.sent).toHaveLength(1);
        const forbiddenFrame = JSON.parse(clientC.sent[0]!) as ServerMessage;
        expect(forbiddenFrame.type).toBe("ERROR");

        clientB.sent.length = 0;
        await roomDO.webSocketMessage(
            clientA.serverSocket,
            JSON.stringify({
                type: "ROOM_STATE_REPLACE",
                snapshot: {
                    songTitle: "Loaded Session",
                    channels: {},
                    patterns: {},
                    songClips: [],
                    transport: {
                        isPlaying: false,
                        bpm: 138,
                        currentStep: 0,
                        currentBar: 0,
                        songBar: 0,
                        loopEnabled: true,
                        mode: "pattern",
                        playbackMode: "pattern",
                        activePatternId: "pat-1",
                    },
                    shaderUniforms: {
                        presetId: "neon-tunnel",
                        intensity: 1.2,
                        speed: 1,
                        colorShift: 0.2,
                        bassReactivity: 1,
                        midReactivity: 0.8,
                        trebleReactivity: 0.7,
                    },
                },
            } satisfies ClientMessage),
        );

        expect(clientB.sent).toHaveLength(1);
        const replacedFrame = JSON.parse(clientB.sent[0]!) as ServerMessage;
        expect(replacedFrame.type).toBe("ROOM_SNAPSHOT");
        if (replacedFrame.type === "ROOM_SNAPSHOT") {
            expect(replacedFrame.snapshot.songTitle).toBe("Loaded Session");
            expect(replacedFrame.snapshot.transport.bpm).toBe(138);
            expect(replacedFrame.snapshot.shaderUniforms.presetId).toBe("neon-tunnel");
        }
    });
});