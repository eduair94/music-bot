import { auth } from "@/auth";
import { addTracks, removeTracks, type TrackInput } from "@/lib/collections";
import { NextResponse } from "next/server";

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ collectionId: string }>;
}

// POST add a track to collection
export async function POST(request: Request, { params }: RouteContext) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const body = await request.json();
    const { track, tracks } = body;

    // Add single track or multiple tracks
    const tracksToAdd: TrackInput[] = tracks || (track ? [track] : []);

    const result = await addTracks(session.user.discordId, collectionId, tracksToAdd);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ 
      success: true, 
      tracksAdded: result.value.tracksAdded,
      totalTracks: result.value.totalTracks 
    });
  } catch (error) {
    console.error("Error adding tracks:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE remove tracks from collection
export async function DELETE(request: Request, { params }: RouteContext) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const body = await request.json();
    const { indexes, url } = body;

    const result = await removeTracks(session.user.discordId, collectionId, { indexes, url });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ 
      success: true, 
      removedCount: result.value.removedCount,
      totalTracks: result.value.totalTracks 
    });
  } catch (error) {
    console.error("Error removing tracks:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
