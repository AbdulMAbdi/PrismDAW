import type { JamRoomDO } from "./JamRoomDO";

export interface Env {
  JAM_ROOM: DurableObjectNamespace<JamRoomDO>;
}
