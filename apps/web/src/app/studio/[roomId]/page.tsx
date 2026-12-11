import { BoothPanel } from "@/components/daw/BoothPanel";
import { ChannelRack } from "@/components/daw/ChannelRack";
import { MixerPanel } from "@/components/daw/MixerPanel";
import { PatternBar } from "@/components/daw/PatternBar";
import { PianoRoll } from "@/components/daw/PianoRoll";
import { RoomSidebar } from "@/components/daw/RoomSidebar";
import { RoomWorkspaceGate } from "@/components/daw/RoomWorkspaceGate";
import { ShaderPanel } from "@/components/daw/ShaderPanel";
import { SongGrid } from "@/components/daw/SongGrid";
import { TransportBar } from "@/components/daw/TransportBar";

export interface RoomPageProps {
  params: Promise<{ roomId: string }>;
}

export default async function RoomPage({ params }: RoomPageProps) {
  const { roomId } = await params;

  return (
    <RoomWorkspaceGate roomId={roomId}>
      <div className="flex min-h-screen flex-col overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <TransportBar roomId={roomId} />

        <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
          <main className="min-w-0 flex-1 space-y-3 p-2.5 sm:space-y-4 sm:p-4">
            <ShaderPanel />
            <PatternBar />
            <ChannelRack />
            <MixerPanel />
            <PianoRoll />
            <SongGrid />
            <BoothPanel />
          </main>

          <RoomSidebar />
        </div>
      </div>
    </RoomWorkspaceGate>
  );
}
