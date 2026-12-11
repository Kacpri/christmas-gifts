import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { isRateLimited } from "@/lib/rate-limit";
import { findItunesPreview } from "@/lib/itunes";
import { getTrack } from "@/lib/spotify";

async function fetchPreviewAudio(url: string): Promise<Response | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok || !res.body) return null;
    const contentType = res.headers.get("content-type") ?? "audio/x-m4p";
    return new Response(res.body, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=604800, immutable",
      },
    });
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Nie zalogowano." }, { status: 401 });
  }
  const params = request.nextUrl.searchParams;
  const trackId = (params.get("trackId") ?? "").trim();
  const name = (params.get("name") ?? "").trim();
  const artists = (params.get("artists") ?? "").trim();
  if (!trackId || !name || !artists) {
    return NextResponse.json({ error: "Nieprawidłowy utwór." }, { status: 400 });
  }
  if (isRateLimited(`spotify-preview:${user.id}`, 30, 60_000)) {
    return NextResponse.json(
      { error: "Zbyt wiele podglądów. Poczekaj chwilę." },
      { status: 429 }
    );
  }
  try {
    const track = await getTrack(trackId);
    if (track.previewUrl) {
      const audio = await fetchPreviewAudio(track.previewUrl);
      if (audio) return audio;
    }
  } catch {
    // Spotify niedostępne albo brak preview_url — idziemy do iTunes
  }
  try {
    const previewUrl = await findItunesPreview(name, artists);
    if (!previewUrl) {
      return NextResponse.json(
        { error: "Brak podglądu dla tego utworu." },
        { status: 404 }
      );
    }
    const audio = await fetchPreviewAudio(previewUrl);
    if (!audio) {
      return NextResponse.json(
        { error: "Podgląd teraz nie działa." },
        { status: 502 }
      );
    }
    return audio;
  } catch {
    return NextResponse.json(
      { error: "Podgląd teraz nie działa." },
      { status: 502 }
    );
  }
}
