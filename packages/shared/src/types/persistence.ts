import type { RoomSnapshot } from "./realtime";

export interface SavedProjectSummary {
  id: string;
  roomId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedProjectRecord extends SavedProjectSummary {
  snapshot: RoomSnapshot;
}

export interface SaveProjectRequest {
  roomId: string;
  name: string;
  snapshot: RoomSnapshot;
}
