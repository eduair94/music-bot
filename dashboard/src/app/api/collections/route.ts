import { auth } from "@/auth";
import { createCollection, listCollectionDocs } from "@/lib/collections";
import { NextResponse } from "next/server";

export const dynamic = 'force-dynamic';

// GET all collections for the current user
export async function GET() {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const collections = await listCollectionDocs(session.user.discordId);

    return NextResponse.json(collections);
  } catch (error) {
    console.error("Error fetching collections:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST create a new collection
export async function POST(request: Request) {
  const session = await auth();
  
  if (!session?.user?.discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { name, description, isPublic, tracks } = body;

    const result = await createCollection(session.user.discordId, { name, description, isPublic, tracks });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(result.value, { status: 201 });
  } catch (error) {
    console.error("Error creating collection:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
