import { auth } from "@/auth";
import { deleteCollection, duplicateNameError, getCollection } from "@/lib/collections";
import { NextResponse } from "next/server";
import crypto from "crypto";

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ collectionId: string }>;
}

// GET a single collection
export async function GET(request: Request, { params }: RouteContext) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const collection = await getCollection(session.user.discordId, collectionId);

    if (!collection) {
      return NextResponse.json({ error: "Collection not found" }, { status: 404 });
    }

    return NextResponse.json(collection);
  } catch (error) {
    console.error("Error fetching collection:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PUT update a collection
export async function PUT(request: Request, { params }: RouteContext) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const body = await request.json();
    const { name, description, isPublic, tracks } = body;

    const collection = await getCollection(session.user.discordId, collectionId);

    if (!collection) {
      return NextResponse.json({ error: "Collection not found" }, { status: 404 });
    }

    // Update fields if provided
    if (name !== undefined) {
      if (typeof name !== "string" || name.trim().length === 0) {
        return NextResponse.json({ error: "Invalid collection name" }, { status: 400 });
      }
      const duplicate = await duplicateNameError(session.user.discordId, name, collectionId);
      if (duplicate) {
        return NextResponse.json({ error: duplicate }, { status: 400 });
      }
      collection.name = name.trim();
    }

    if (description !== undefined) {
      collection.description = description?.trim() || "";
    }

    if (isPublic !== undefined) {
      collection.isPublic = isPublic;
      if (isPublic && !collection.shareCode) {
        collection.shareCode = crypto.randomBytes(6).toString("hex");
      }
    }

    if (tracks !== undefined) {
      collection.tracks = tracks;
    }

    await collection.save();

    return NextResponse.json(collection);
  } catch (error) {
    console.error("Error updating collection:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE a collection
export async function DELETE(request: Request, { params }: RouteContext) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const result = await deleteCollection(session.user.discordId, collectionId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting collection:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
