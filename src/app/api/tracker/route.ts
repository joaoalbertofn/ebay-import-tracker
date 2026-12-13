import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import {
  TrackerStorageError,
  loadUserTrackerData,
  saveUserTrackerData,
} from '@/lib/trackerStorage';
import { validateTrackerPayload } from '@/lib/validation';

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const record = await loadUserTrackerData(userId);
    return NextResponse.json(record);
  } catch (err) {
    console.error('[GET /api/tracker] Storage error:', err);
    if (err instanceof TrackerStorageError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { error: 'Erro interno ao carregar os dados.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const validation = validateTrackerPayload(body);
    if (!validation.success || !validation.data) {
      return NextResponse.json(
        { error: validation.error || 'Invalid payload' },
        { status: 400 }
      );
    }

    const { updatedAt } = await saveUserTrackerData(
      userId,
      validation.data.shipments,
      validation.data.cdItems
    );

    return NextResponse.json({ ok: true, updatedAt });
  } catch (err) {
    console.error('[POST /api/tracker] Storage error:', err);
    if (err instanceof TrackerStorageError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    return NextResponse.json(
      { error: 'Erro interno ao salvar os dados.' },
      { status: 500 }
    );
  }
}
