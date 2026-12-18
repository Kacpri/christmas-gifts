"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  BUDGET_MAX,
  BUDGET_MIN,
  budgetError,
  effectiveListBudget,
  parsePrice,
} from "@/lib/budget";
import { createClient } from "@/lib/supabase/server";
import { DISH_CATEGORY_VALUES } from "@/lib/dishes";
import { declineName } from "@/lib/declension";
import {
  CHAT_PHOTO_MAX_BYTES,
  CHAT_PHOTO_TYPES,
} from "@/lib/chat-photo";
import { isRateLimited } from "@/lib/rate-limit";

export type ActionResult = { ok: boolean; error?: string };

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

async function getListBudget(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<number> {
  const { data } = await supabase
    .from("party")
    .select("list_budget")
    .eq("id", 1)
    .maybeSingle();
  return effectiveListBudget(data?.list_budget ?? null);
}

function replyToIdOf(formData: FormData): number | null {
  const raw = String(formData.get("reply_to_id") ?? "").trim();
  if (!raw) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function touchLastSeen(): Promise<void> {
  const { supabase, user } = await requireUser();
  await supabase
    .from("profiles")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", user.id);
}

export async function addWish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const text = String(formData.get("text") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();

  if (!text) return { ok: false, error: "Wpisz, czego sobie życzysz." };
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return { ok: false, error: "Link musi zaczynać się od http:// lub https://" };
  }
  const parsedPrice = parsePrice(priceRaw);
  if (parsedPrice.kind === "invalid") {
    return { ok: false, error: "Cena musi być dodatnią liczbą." };
  }
  const listBudget = await getListBudget(supabase);
  if (
    parsedPrice.kind === "value" &&
    parsedPrice.grosze > listBudget * 100
  ) {
    return { ok: false, error: budgetError(listBudget) };
  }
  const price = parsedPrice.kind === "value" ? parsedPrice.grosze / 100 : null;

  const { count, error: countError } = await supabase
    .from("wishes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (countError) return { ok: false, error: countError.message };
  if ((count ?? 0) >= 5) {
    return { ok: false, error: "Maksymalnie 5 życzeń." };
  }

  const { data: top } = await supabase
    .from("wishes")
    .select("pos")
    .eq("user_id", user.id)
    .order("pos", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("wishes").insert({
    user_id: user.id,
    text,
    link: link || null,
    price,
    pos: (top?.pos ?? 0) + 1,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function editWish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();
  if (!Number.isInteger(id)) return { ok: false, error: "Nieprawidłowe życzenie." };
  if (!text) return { ok: false, error: "Wpisz, czego sobie życzysz." };
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return { ok: false, error: "Link musi zaczynać się od http:// lub https://" };
  }
  const parsedPrice = parsePrice(priceRaw);
  if (parsedPrice.kind === "invalid") {
    return { ok: false, error: "Cena musi być dodatnią liczbą." };
  }
  const { data: current } = await supabase
    .from("wishes")
    .select("price")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (parsedPrice.kind === "value") {
    const oldGrosze =
      current?.price != null ? Math.round(current.price * 100) : null;
    if (parsedPrice.grosze !== oldGrosze) {
      const listBudget = await getListBudget(supabase);
      if (parsedPrice.grosze > listBudget * 100) {
        return { ok: false, error: budgetError(listBudget) };
      }
    }
  }
  const price = parsedPrice.kind === "value" ? parsedPrice.grosze / 100 : null;
  const { error } = await supabase
    .from("wishes")
    .update({ text, link: link || null, price })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) {
    return {
      ok: false,
      error:
        error.code === "42501"
          ? "Po losowaniu nie można edytować życzeń."
          : error.message,
    };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function removeWish(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return { ok: false, error: "Nieprawidłowe życzenie." };
  const { error } = await supabase
    .from("wishes")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) {
    return {
      ok: false,
      error:
        error.code === "42501"
          ? "Po losowaniu nie można usuwać życzeń."
          : error.message,
    };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function restoreWish(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const text = String(formData.get("text") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();
  const beforeIdRaw = String(formData.get("before_id") ?? "").trim();

  if (!text) return { ok: false, error: "Wpisz, czego sobie życzysz." };
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return { ok: false, error: "Link musi zaczynać się od http:// lub https://" };
  }
  const parsedPrice = parsePrice(priceRaw);
  if (parsedPrice.kind === "invalid") {
    return { ok: false, error: "Cena musi być dodatnią liczbą." };
  }
  const listBudget = await getListBudget(supabase);
  if (parsedPrice.kind === "value" && parsedPrice.grosze > listBudget * 100) {
    return { ok: false, error: budgetError(listBudget) };
  }
  const price = parsedPrice.kind === "value" ? parsedPrice.grosze / 100 : null;

  const { count, error: countError } = await supabase
    .from("wishes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (countError) return { ok: false, error: countError.message };
  if ((count ?? 0) >= 5) {
    return { ok: false, error: "Maksymalnie 5 życzeń." };
  }

  const { data: top } = await supabase
    .from("wishes")
    .select("pos")
    .eq("user_id", user.id)
    .order("pos", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: inserted, error: insertError } = await supabase
    .from("wishes")
    .insert({
      user_id: user.id,
      text,
      link: link || null,
      price,
      pos: (top?.pos ?? 0) + 1,
    })
    .select("id")
    .single();
  if (insertError || !inserted) {
    return {
      ok: false,
      error: insertError?.message ?? "Nie udało się przywrócić życzenia.",
    };
  }
  const newId = inserted.id as number;

  const { data: all, error: allError } = await supabase
    .from("wishes")
    .select("id")
    .eq("user_id", user.id)
    .order("pos", { ascending: true });
  if (allError) return { ok: false, error: allError.message };
  const ids = (all ?? []).map((w) => w.id as number);
  const withoutNew = ids.filter((id) => id !== newId);
  const beforeId = beforeIdRaw !== "" ? Number(beforeIdRaw) : null;
  let target = beforeId != null ? withoutNew.indexOf(beforeId) : -1;
  if (target === -1) target = withoutNew.length;
  const ordered = [
    ...withoutNew.slice(0, target),
    newId,
    ...withoutNew.slice(target),
  ];

  const { error: reorderError } = await supabase.rpc("reorder_wishes", {
    p_ids: ordered,
  });
  if (reorderError) {
    return { ok: false, error: "Nie udało się zapisać kolejności życzeń." };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function addDish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  const category = String(formData.get("category") ?? "");
  const quantity = String(formData.get("quantity") ?? "").trim();
  if (!name || name.length > 120) {
    return { ok: false, error: "Nazwa potrawy: 1–120 znaków." };
  }
  if (!(DISH_CATEGORY_VALUES as string[]).includes(category)) {
    return { ok: false, error: "Wybierz kategorię." };
  }
  const { error } = await supabase
    .from("dishes")
    .insert({ user_id: user.id, name, category, quantity: quantity || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function editDish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim();
  const category = String(formData.get("category") ?? "");
  const quantity = String(formData.get("quantity") ?? "").trim();
  if (!Number.isInteger(id)) return { ok: false, error: "Nieprawidłowa potrawa." };
  if (!name || name.length > 120) {
    return { ok: false, error: "Nazwa potrawy: 1–120 znaków." };
  }
  if (!(DISH_CATEGORY_VALUES as string[]).includes(category)) {
    return { ok: false, error: "Wybierz kategorię." };
  }
  const { error } = await supabase
    .from("dishes")
    .update({ name, category, quantity: quantity || null })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function removeDish(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return { ok: false, error: "Nieprawidłowa potrawa." };
  const { error } = await supabase
    .from("dishes")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function restoreDish(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  const category = String(formData.get("category") ?? "");
  const quantity = String(formData.get("quantity") ?? "").trim();
  if (!name || name.length > 120) {
    return { ok: false, error: "Nazwa potrawy: 1–120 znaków." };
  }
  if (!(DISH_CATEGORY_VALUES as string[]).includes(category)) {
    return { ok: false, error: "Wybierz kategorię." };
  }
  const { error } = await supabase
    .from("dishes")
    .insert({ user_id: user.id, name, category, quantity: quantity || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function saveName(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const firstName = String(formData.get("first_name") ?? "").trim();
  const lastName = String(formData.get("last_name") ?? "").trim();
  if (!firstName || firstName.length > 50) {
    return { ok: false, error: "Imię: 1–50 znaków." };
  }
  if (lastName.length > 50) {
    return { ok: false, error: "Nazwisko: maks. 50 znaków." };
  }
  const { data, error } = await supabase
    .from("profiles")
    .update({ first_name: firstName, last_name: lastName || null })
    .eq("id", user.id)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "Imię i nazwisko są już zablokowane." };
  }
  revalidatePath("/");
  return { ok: true };
}

const AVATAR_MAX_BYTES = 4 * 1024 * 1024;
const ERROR_REPORT_SCREENSHOT_MAX_BYTES = 6 * 1024 * 1024;
const AVATAR_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function uploadAvatar(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const file = formData.get("avatar");
  if (!(file instanceof Blob) || file.size === 0) {
    return { ok: false, error: "Wybierz zdjęcie." };
  }
  const ext = AVATAR_TYPES[file.type];
  if (!ext) {
    return { ok: false, error: "Dozwolone formaty: JPG, PNG, WebP." };
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return { ok: false, error: "Zdjęcie może mieć maks. 4 MB." };
  }
  const path = `${user.id}/avatar.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from("avatars")
    .upload(path, file, { contentType: file.type, upsert: true });
  if (uploadError) return { ok: false, error: uploadError.message };
  const { error } = await supabase
    .from("profiles")
    .update({ avatar_path: path, avatar_updated_at: new Date().toISOString() })
    .eq("id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function deleteAvatar(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const { data: row } = await supabase
    .from("profiles")
    .select("avatar_path")
    .eq("id", user.id)
    .maybeSingle();
  if (row?.avatar_path) {
    await supabase.storage.from("avatars").remove([row.avatar_path]);
  }
  const { error } = await supabase
    .from("profiles")
    .update({ avatar_path: null, avatar_updated_at: null })
    .eq("id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function markReady(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const { count, error: countError } = await supabase
    .from("wishes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (countError) return { ok: false, error: countError.message };
  if ((count ?? 0) < 2) {
    return { ok: false, error: "Dodaj przynajmniej dwa życzenia." };
  }
  const { data: theme } = await supabase
    .from("themes")
    .select("theme")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!theme) return { ok: false, error: "Wpisz temat prezentu." };
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_ready")
    .eq("id", user.id)
    .single();
  if (profile?.is_ready) return { ok: false, error: "Jesteś już gotowy." };
  const { count: assignmentCount, error: assignError } = await supabase
    .from("assignments")
    .select("id", { count: "exact", head: true });
  if (assignError) return { ok: false, error: assignError.message };
  if ((assignmentCount ?? 0) > 0) {
    return { ok: false, error: "Losowanie już się odbyło." };
  }
  const { error } = await supabase
    .from("profiles")
    .update({ is_ready: true })
    .eq("id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function addTask(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const text = String(formData.get("text") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const deadlineRaw = String(formData.get("deadline") ?? "").trim();
  if (!text) return { ok: false, error: "Wpisz zadanie." };
  if (text.length > 200) {
    return { ok: false, error: "Zadanie: maks. 200 znaków." };
  }
  if (description.length > 500) {
    return { ok: false, error: "Opis: maks. 500 znaków." };
  }
  let deadline: string | null = null;
  if (deadlineRaw) {
    const d = new Date(deadlineRaw);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Nieprawidłowy termin." };
    }
    deadline = d.toISOString();
  }
  const { error } = await supabase
    .from("manual_tasks")
    .insert({ user_id: user.id, text, deadline, description: description || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function deleteTask(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowe zadanie." };
  }
  const { error } = await supabase
    .from("manual_tasks")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function toggleTask(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const done = formData.get("done") === "true";
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowe zadanie." };
  }
  const { error } = await supabase
    .from("manual_tasks")
    .update({ done })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function updateTask(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowe zadanie." };
  }
  const text = String(formData.get("text") ?? "").trim();
  if (!text) return { ok: false, error: "Wpisz zadanie." };
  if (text.length > 200) {
    return { ok: false, error: "Zadanie: maks. 200 znaków." };
  }
  const description = String(formData.get("description") ?? "").trim();
  if (description.length > 500) {
    return { ok: false, error: "Opis: maks. 500 znaków." };
  }
  const deadlineRaw = String(formData.get("deadline") ?? "").trim();
  let deadline: string | null = null;
  if (deadlineRaw) {
    const d = new Date(deadlineRaw);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Nieprawidłowy termin." };
    }
    deadline = d.toISOString();
  }
  const { error } = await supabase
    .from("manual_tasks")
    .update({ text, deadline, description: description || null })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function toggleGiftDone(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const done = formData.get("done") === "true";
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowe zadanie." };
  }
  const { error } = await supabase
    .from("assignments")
    .update({ gift_done: done })
    .eq("id", id)
    .eq("drawer_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function saveTheme(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const theme = String(formData.get("theme") ?? "").trim();
  if (!theme) return { ok: false, error: "Wpisz temat prezentu." };
  const { error } = await supabase
    .from("themes")
    .upsert({ user_id: user.id, theme }, { onConflict: "user_id" });
  if (error) {
    return {
      ok: false,
      error:
        error.code === "42501"
          ? "Po losowaniu temat jest zablokowany."
          : error.message,
    };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function runLottery(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może uruchomić losowanie." };
  }
  const { supabase } = org;
  const photoPaths = await collectTablePhotoPaths(supabase, 1);
  const { error } = await supabase.rpc("run_lottery");
  if (error) return { ok: false, error: error.message };
  await removeChatPhotos(supabase, photoPaths);
  revalidatePath("/");
  return { ok: true };
}

async function touchThreadRead(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  lotteryType: number,
  drawerId: string,
  draweeId: string
) {
  await supabase.from("thread_reads").upsert(
    {
      lottery_type: lotteryType,
      drawer_id: drawerId,
      drawee_id: draweeId,
      user_id: userId,
      last_read_at: new Date().toISOString(),
    },
    { onConflict: "lottery_type,drawer_id,drawee_id,user_id" }
  );
}

async function uploadChatPhoto(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  formData: FormData
): Promise<{ path: string | null; error?: string }> {
  const image = formData.get("image");
  if (!(image instanceof Blob) || image.size === 0) {
    return { path: null };
  }
  const ext = CHAT_PHOTO_TYPES[image.type];
  if (!ext) {
    return { path: null, error: "Dozwolone formaty: JPG, PNG, WebP." };
  }
  if (image.size > CHAT_PHOTO_MAX_BYTES) {
    return { path: null, error: "Zdjęcie może mieć maks. 4 MB." };
  }
  const path = `${userId}/${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}.${ext}`;
  const { error } = await supabase.storage
    .from("chat-photos")
    .upload(path, image, { contentType: image.type });
  if (error) return { path: null, error: error.message };
  return { path };
}

function chatPhotoSize(raw: FormDataEntryValue | null): number | null {
  const n = Math.floor(Number(raw ?? 0));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(n, 4096);
}

async function collectTablePhotoPaths(
  supabase: Awaited<ReturnType<typeof createClient>>,
  kind: 1 | 2 | 3
): Promise<string[]> {
  const { data } = await supabase.rpc("chat_photo_paths", { p_kind: kind });
  return (data ?? []) as string[];
}

async function removeChatPhotos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  paths: string[]
): Promise<void> {
  if (paths.length === 0) return;
  await supabase.storage.from("chat-photos").remove(paths);
}

export async function sendMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`msg:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const text = String(formData.get("text") ?? "").trim();
  const lotteryType = Number(formData.get("lottery_type"));
  const drawerId = String(formData.get("drawer_id") ?? "");
  const draweeId = String(formData.get("drawee_id") ?? "");
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  if (!Number.isInteger(lotteryType) || !drawerId || !draweeId) {
    return { ok: false, error: "Nieprawidłowy wątek." };
  }
  const { data: mine } = await supabase
    .from("assignments")
    .select("lottery_type, drawer_id, drawee_id")
    .or(`drawer_id.eq.${user.id},drawee_id.eq.${user.id}`);
  const isMember = (mine ?? []).some(
    (a) =>
      a.lottery_type === lotteryType &&
      a.drawer_id === drawerId &&
      a.drawee_id === draweeId
  );
  if (!isMember) return { ok: false, error: "Nie masz dostępu do tego wątku." };
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("messages").insert({
    lottery_type: lotteryType,
    drawer_id: drawerId,
    drawee_id: draweeId,
    sender_id: user.id,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  await touchThreadRead(supabase, user.id, lotteryType, drawerId, draweeId);
  return { ok: true };
}

export async function editMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteMessage(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function sendGroupMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`gmsg:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const text = String(formData.get("text") ?? "").trim();
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("group_messages").insert({
    sender_id: user.id,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function editGroupMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("group_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteGroupMessage(
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("group_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function clearGroupChat(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może czyścić czat wspólny." };
  }
  const { supabase } = org;
  const photoPaths = await collectTablePhotoPaths(supabase, 2);
  const { error } = await supabase.rpc("clear_group_chat");
  if (error) return { ok: false, error: error.message };
  await removeChatPhotos(supabase, photoPaths);
  return { ok: true };
}

export async function markThreadRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const lotteryType = Number(formData.get("lottery_type"));
  const drawerId = String(formData.get("drawer_id") ?? "");
  const draweeId = String(formData.get("drawee_id") ?? "");
  if (!Number.isInteger(lotteryType) || !drawerId || !draweeId) return;
  await touchThreadRead(supabase, user.id, lotteryType, drawerId, draweeId);
}

export async function sendDm(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`dm:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const text = String(formData.get("text") ?? "").trim();
  const recipientId = String(formData.get("recipient_id") ?? "");
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  if (!recipientId || recipientId === user.id) {
    return { ok: false, error: "Wybierz osobę." };
  }
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("dm_messages").insert({
    sender_id: user.id,
    recipient_id: recipientId,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  await supabase
    .from("dm_reads")
    .upsert(
      {
        user_id: user.id,
        peer_id: recipientId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,peer_id" }
    );
  return { ok: true };
}

export async function editDm(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("dm_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteDm(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("dm_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markDmRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const peerId = String(formData.get("peer_id") ?? "");
  if (!peerId) return;
  await supabase
    .from("dm_reads")
    .upsert(
      {
        user_id: user.id,
        peer_id: peerId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,peer_id" }
    );
}

export async function sendAnonDm(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`anondm:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const text = String(formData.get("text") ?? "").trim();
  const conversationId = Number(formData.get("conversation_id"));
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return { ok: false, error: "Nieprawidłowa rozmowa." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { data: conv } = await supabase
    .from("anon_dm_conversations")
    .select("id, sender_id, recipient_id")
    .eq("id", conversationId)
    .maybeSingle();
  if (!conv || (conv.sender_id !== user.id && conv.recipient_id !== user.id)) {
    return { ok: false, error: "Nie masz dostępu do tej rozmowy." };
  }
  const { error } = await supabase
    .from("anon_dm_messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      text,
      reply_to_id: replyToIdOf(formData),
    });
  if (error) return { ok: false, error: error.message };
  await supabase
    .from("anon_dm_reads")
    .upsert(
      {
        user_id: user.id,
        conversation_id: conversationId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,conversation_id" }
    );
  return { ok: true };
}

export async function editAnonDm(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("anon_dm_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteAnonDm(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("anon_dm_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markAnonDmRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const conversationId = Number(formData.get("conversation_id"));
  if (!Number.isInteger(conversationId) || conversationId <= 0) return;
  await supabase
    .from("anon_dm_reads")
    .upsert(
      {
        user_id: user.id,
        conversation_id: conversationId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,conversation_id" }
    );
}

async function childChatConversation(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  conversationId: number
): Promise<{ childId: number; openerId: string } | null> {
  const { data: conv } = await supabase
    .from("child_chat_conversations")
    .select("id, child_id, user_id")
    .eq("id", conversationId)
    .maybeSingle();
  if (!conv) return null;
  if (conv.user_id === userId) {
    return { childId: conv.child_id, openerId: conv.user_id };
  }
  const { data: cp } = await supabase
    .from("child_parents")
    .select("child_id")
    .eq("child_id", conv.child_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!cp) return null;
  return { childId: conv.child_id, openerId: conv.user_id };
}

export async function sendChildChatMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`childchat:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const text = String(formData.get("text") ?? "").trim();
  const conversationId = Number(formData.get("conversation_id"));
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return { ok: false, error: "Nieprawidłowa rozmowa." };
  }
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  const conv = await childChatConversation(supabase, user.id, conversationId);
  if (!conv) {
    return { ok: false, error: "Nie masz dostępu do tej rozmowy." };
  }
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("child_chat_messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  await supabase
    .from("child_chat_reads")
    .upsert(
      {
        user_id: user.id,
        conversation_id: conversationId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,conversation_id" }
    );
  return { ok: true };
}

export async function editChildChatMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("child_chat_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteChildChatMessage(
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("child_chat_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markChildChatRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const conversationId = Number(formData.get("conversation_id"));
  if (!Number.isInteger(conversationId) || conversationId <= 0) return;
  await supabase
    .from("child_chat_reads")
    .upsert(
      {
        user_id: user.id,
        conversation_id: conversationId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,conversation_id" }
    );
}

export async function cancelLottery(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może anulować losowanie." };
  }
  const { supabase } = org;
  const photoPaths = await collectTablePhotoPaths(supabase, 1);
  const { error } = await supabase.rpc("cancel_lottery");
  if (error) return { ok: false, error: error.message };
  await removeChatPhotos(supabase, photoPaths);
  revalidatePath("/");
  return { ok: true };
}

export async function removeUser(formData: FormData): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może zarządzać uczestnikami." };
  }
  const { supabase, user } = org;
  const id = String(formData.get("id") ?? "");
  if (!id || id === user.id) {
    return { ok: false, error: "Nie można usunąć samego siebie." };
  }
  const { error } = await supabase.rpc("remove_participant", { p_id: id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

async function requireOrganizer() {
  const { supabase, user } = await requireUser();
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_organizer")
    .eq("id", user.id)
    .single();
  if (!profile?.is_organizer) return null;
  return { supabase, user };
}

export async function setNameForUser(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może zarządzać uczestnikami." };
  }
  const { supabase } = org;
  const id = String(formData.get("id") ?? "");
  const firstName = String(formData.get("first_name") ?? "").trim();
  const lastName = String(formData.get("last_name") ?? "").trim();
  if (!id) return { ok: false, error: "Nieprawidłowy uczestnik." };
  if (!firstName || firstName.length > 50) {
    return { ok: false, error: "Imię: 1–50 znaków." };
  }
  if (lastName.length > 50) {
    return { ok: false, error: "Nazwisko: maks. 50 znaków." };
  }
  const { data, error } = await supabase
    .from("profiles")
    .update({ first_name: firstName, last_name: lastName || null })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "Nie udało się zapisać nazwy." };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function setReadyForUser(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może zarządzać uczestnikami." };
  }
  const { supabase } = org;
  const id = String(formData.get("id") ?? "");
  const isReady = formData.get("is_ready") === "true";
  if (!id) return { ok: false, error: "Nieprawidłowy uczestnik." };
  const { data, error } = await supabase
    .from("profiles")
    .update({ is_ready: isReady })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "Nie udało się zmienić gotowości." };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function sendLotteryEmails(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`emails:${user.id}`, 5, 60_000)) {
    return { ok: false, error: "Zbyt wiele prób. Spróbuj za chwilę." };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_organizer")
    .eq("id", user.id)
    .single();
  if (!profile?.is_organizer) {
    return { ok: false, error: "Tylko organizator może wysyłać wyniki." };
  }

  const { data, error } = await supabase.rpc("lottery_email_data");
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as {
    recipient_email: string;
    recipient_name: string;
    list_drawee_name: string;
    list_wishes: { text: string; price: number | null; link: string | null }[];
    theme_drawee_name: string;
    theme_text: string | null;
  }[];
  if (rows.length === 0) {
    return { ok: false, error: "Losowanie się jeszcze nie odbyło." };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return { ok: false, error: "Brak sesji." };

  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-lottery-emails`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        emails: rows.map((r) => ({
          to: r.recipient_email,
          name: r.recipient_name,
          listPerson: declineName(r.list_drawee_name, "gen"),
          listWishes: r.list_wishes ?? [],
          themePerson: declineName(r.theme_drawee_name, "gen"),
          theme: r.theme_text ?? "",
        })),
      }),
    }
  );
  const payload = (await res.json()) as {
    error?: string;
    results?: { to: string; ok: boolean; error?: string }[];
  };
  if (!res.ok) {
    return {
      ok: false,
      error: payload.error ?? `Błąd wysyłki (HTTP ${res.status}).`,
    };
  }
  const failed = (payload.results ?? []).filter((r) => !r.ok);
  if (failed.length > 0) {
    return {
      ok: false,
      error: `Nie udało się wysłać: ${failed.map((f) => f.to).join(", ")}`,
    };
  }
  return { ok: true };
}

function parseBudgetInput(raw: string): number | null | "invalid" {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < BUDGET_MIN || n > BUDGET_MAX) {
    return "invalid";
  }
  return n;
}

export async function saveParty(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może edytować imprezę." };
  }
  const { supabase } = org;
  const startsRaw = String(formData.get("starts_at") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();
  let startsAt: string | null = null;
  if (startsRaw) {
    const d = new Date(startsRaw);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Nieprawidłowa data lub godzina imprezy." };
    }
    startsAt = d.toISOString();
  }
  if (location.length > 200) {
    return { ok: false, error: "Lokalizacja: maks. 200 znaków." };
  }
  if (notes.length > 1000) {
    return { ok: false, error: "Notatki: maks. 1000 znaków." };
  }
  if (label.length > 100) {
    return { ok: false, error: "Etykieta: maks. 100 znaków." };
  }
  const { error } = await supabase
    .from("party")
    .upsert(
      {
        id: 1,
        starts_at: startsAt,
        location: location || null,
        notes: notes || null,
        label: label || "imprezy",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function savePartyBudgets(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może edytować budżety." };
  }
  const { supabase } = org;
  const listBudget = parseBudgetInput(
    String(formData.get("list_budget") ?? "").trim()
  );
  const themeBudget = parseBudgetInput(
    String(formData.get("theme_budget") ?? "").trim()
  );
  if (listBudget === "invalid" || themeBudget === "invalid") {
    return {
      ok: false,
      error: `Budżet: podaj liczbę od ${BUDGET_MIN} do ${BUDGET_MAX.toLocaleString("pl-PL")}.`,
    };
  }
  const { error } = await supabase
    .from("party")
    .upsert(
      {
        id: 1,
        list_budget: listBudget,
        theme_budget: themeBudget,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

const TOGGLEABLE_PANELS = [
  "zadania",
  "wishes",
  "potrawy",
  "playlista",
  "children",
  "group-chat",
] as const;

export async function savePanelVisibility(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return {
      ok: false,
      error: "Tylko organizator może zmieniać widoczność paneli.",
    };
  }
  const { supabase } = org;
  const hidden = String(formData.get("hidden") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const id of hidden) {
    if (!(TOGGLEABLE_PANELS as readonly string[]).includes(id)) {
      return { ok: false, error: "Nieznany panel." };
    }
  }
  const { error } = await supabase
    .from("party")
    .upsert(
      {
        id: 1,
        panel_visibility: { hidden },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function sendReadyReminders(
  _prev: ActionResult,
  _formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może wysyłać przypomnienia." };
  }
  if (isRateLimited(`reminders:${org.user.id}`, 5, 60_000)) {
    return { ok: false, error: "Zbyt wiele prób. Spróbuj za chwilę." };
  }
  const { supabase } = org;
  const { data, error } = await supabase.rpc("not_ready_emails");
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as { email: string; full_name: string }[];
  if (rows.length === 0) {
    return { ok: false, error: "Wszyscy uczestnicy są już gotowi." };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return { ok: false, error: "Brak sesji." };

  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-reminders`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        reminders: rows.map((r) => ({ to: r.email, name: r.full_name })),
      }),
    }
  );
  const payload = (await res.json()) as {
    error?: string;
    results?: { to: string; ok: boolean; error?: string }[];
  };
  if (!res.ok) {
    return {
      ok: false,
      error: payload.error ?? `Błąd wysyłki (HTTP ${res.status}).`,
    };
  }
  const failed = (payload.results ?? []).filter((r) => !r.ok);
  if (failed.length > 0) {
    return {
      ok: false,
      error: `Nie udało się wysłać: ${failed.map((f) => f.to).join(", ")}`,
    };
  }
  return { ok: true };
}

export async function createErrorReport(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`report:${user.id}`, 3, 60_000)) {
    return { ok: false, error: "Zbyt wiele zgłoszeń. Spróbuj za chwilę." };
  }
  try {
    await supabase.rpc("ensure_profile");
  } catch {
    // samonaprawiający profil jest best-effort
  }
  const description = String(formData.get("description") ?? "").trim();
  if (!description || description.length > 500) {
    return { ok: false, error: "Opis: 1–500 znaków." };
  }
  let screenshotPath: string | null = null;
  const screenshot = formData.get("screenshot");
  if (screenshot instanceof Blob && screenshot.size > 0) {
    if (screenshot.type !== "image/png") {
      return { ok: false, error: "Zrzut ekranu musi być w formacie PNG." };
    }
    if (screenshot.size > ERROR_REPORT_SCREENSHOT_MAX_BYTES) {
      return { ok: false, error: "Zrzut ekranu może mieć maks. 6 MB." };
    }
    const name = `${user.id}/${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 10)}.png`;
    const { error: uploadError } = await supabase.storage
      .from("error-reports")
      .upload(name, screenshot, { contentType: "image/png" });
    if (uploadError) return { ok: false, error: uploadError.message };
    screenshotPath = name;
  }
  const { error } = await supabase
    .from("error_reports")
    .insert({ user_id: user.id, description, screenshot_path: screenshotPath });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function deleteErrorReport(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const org = await requireOrganizer();
  if (!org) {
    return { ok: false, error: "Tylko organizator może usuwać zgłoszenia." };
  }
  const { supabase } = org;
  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, error: "Nieprawidłowe zgłoszenie." };
  const { data: row } = await supabase
    .from("error_reports")
    .select("screenshot_path")
    .eq("id", id)
    .maybeSingle();
  const { error } = await supabase.from("error_reports").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (row?.screenshot_path) {
    await supabase.storage.from("error-reports").remove([row.screenshot_path]);
  }
  revalidatePath("/");
  return { ok: true };
}

export async function addChild(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > 100) {
    return { ok: false, error: "Imię dziecka: 1–100 znaków." };
  }
  const { data: childId, error } = await supabase.rpc("create_child", {
    p_name: name,
  });
  if (error) return { ok: false, error: error.message };
  const file = formData.get("photo");
  if (file instanceof Blob && file.size > 0) {
    const ext = AVATAR_TYPES[file.type];
    if (!ext) {
      return { ok: false, error: "Dozwolone formaty: JPG, PNG, WebP." };
    }
    if (file.size > AVATAR_MAX_BYTES) {
      return { ok: false, error: "Zdjęcie może mieć maks. 4 MB." };
    }
    const path = `${user.id}/child-${childId}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(path, file, { contentType: file.type, upsert: true });
    if (uploadError) return { ok: false, error: uploadError.message };
    const { error: updateError } = await supabase
      .from("children")
      .update({
        avatar_path: path,
        avatar_updated_at: new Date().toISOString(),
      })
      .eq("id", childId);
    if (updateError) return { ok: false, error: updateError.message };
  }
  revalidatePath("/");
  return { ok: true };
}

async function isChildParent(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  childId: number
): Promise<boolean> {
  const { data } = await supabase
    .from("child_parents")
    .select("child_id")
    .eq("child_id", childId)
    .eq("user_id", userId)
    .maybeSingle();
  return data !== null;
}

export async function editChild(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const childId = Number(formData.get("child_id"));
  const name = String(formData.get("name") ?? "").trim();
  if (!Number.isInteger(childId) || childId <= 0) {
    return { ok: false, error: "Nieprawidłowe dziecko." };
  }
  if (!name || name.length > 100) {
    return { ok: false, error: "Imię dziecka: 1–100 znaków." };
  }
  if (!(await isChildParent(supabase, user.id, childId))) {
    return { ok: false, error: "Tylko rodzic może edytować dziecko." };
  }
  const patch: {
    name: string;
    avatar_path?: string | null;
    avatar_updated_at?: string;
  } = { name };
  const file = formData.get("photo");
  const removePhoto = formData.get("remove_photo") === "1";
  if (file instanceof Blob && file.size > 0) {
    const ext = AVATAR_TYPES[file.type];
    if (!ext) {
      return { ok: false, error: "Dozwolone formaty: JPG, PNG, WebP." };
    }
    if (file.size > AVATAR_MAX_BYTES) {
      return { ok: false, error: "Zdjęcie może mieć maks. 4 MB." };
    }
    const path = `${user.id}/child-${childId}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(path, file, { contentType: file.type, upsert: true });
    if (uploadError) return { ok: false, error: uploadError.message };
    patch.avatar_path = path;
    patch.avatar_updated_at = new Date().toISOString();
  } else if (removePhoto) {
    patch.avatar_path = null;
    patch.avatar_updated_at = new Date().toISOString();
  }
  const { data: old } = await supabase
    .from("children")
    .select("avatar_path")
    .eq("id", childId)
    .maybeSingle();
  const { error } = await supabase
    .from("children")
    .update(patch)
    .eq("id", childId);
  if (error) return { ok: false, error: error.message };
  const oldPath = (old as { avatar_path: string | null } | null)?.avatar_path;
  if (
    oldPath &&
    oldPath.startsWith(`${user.id}/`) &&
    oldPath !== (patch.avatar_path ?? null)
  ) {
    await supabase.storage.from("avatars").remove([oldPath]);
  }
  revalidatePath("/");
  return { ok: true };
}

export async function addChildParent(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const childId = Number(formData.get("child_id"));
  const userId = String(formData.get("user_id") ?? "");
  if (!Number.isInteger(childId) || !userId) {
    return { ok: false, error: "Nieprawidłowe dane." };
  }
  const { error } = await supabase
    .from("child_parents")
    .insert({ child_id: childId, user_id: userId, is_creator: false });
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23505"
          ? "Ta osoba jest już rodzicem tego dziecka."
          : error.message,
    };
  }
  revalidatePath("/");
  return { ok: true };
}

export async function removeChildParent(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const childId = Number(formData.get("child_id"));
  const userId = String(formData.get("user_id") ?? "");
  if (!Number.isInteger(childId) || !userId) {
    return { ok: false, error: "Nieprawidłowe dane." };
  }
  const { error } = await supabase
    .from("child_parents")
    .delete()
    .eq("child_id", childId)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function deleteChild(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const childId = Number(formData.get("child_id"));
  if (!Number.isInteger(childId)) {
    return { ok: false, error: "Nieprawidłowe dziecko." };
  }
  if (!(await isChildParent(supabase, user.id, childId))) {
    return { ok: false, error: "Tylko rodzic może usunąć dziecko." };
  }
  const { data: wishRows } = await supabase
    .from("child_wishes")
    .select("id, image_path")
    .eq("child_id", childId);
  const wishIds = (wishRows ?? []).map((w) => w.id);
  const wishImagePaths = (wishRows ?? [])
    .map((w) => w.image_path)
    .filter((p): p is string => Boolean(p));
  if (wishIds.length > 0) {
    const { data: reservationRows, error: reservationError } = await supabase.rpc(
      "child_reservation_data"
    );
    if (reservationError) return { ok: false, error: reservationError.message };
    const reservations = (reservationRows ?? []) as {
      child_wish_id: number;
    }[];
    const wishIdSet = new Set(wishIds);
    if (reservations.some((r) => wishIdSet.has(r.child_wish_id))) {
      return {
        ok: false,
        error:
          "Nie można usunąć dziecka z zarezerwowanymi lub kupionymi prezentami.",
      };
    }
  }
  const { data: deleted, error } = await supabase
    .from("children")
    .delete()
    .eq("id", childId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!deleted || deleted.length === 0) {
    return {
      ok: false,
      error:
        "Nie można usunąć dziecka z zarezerwowanymi lub kupionymi prezentami.",
    };
  }
  if (wishImagePaths.length > 0) {
    await supabase.storage.from("wish-images").remove(wishImagePaths);
  }
  revalidatePath("/");
  return { ok: true };
}

const WISH_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const WISH_IMAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function extractOgImage(html: string, pageUrl: string): string | null {
  const patterns = [
    /<meta\b[^>]*property=["']og:image(?:secure_url)?["'][^>]*content=["']([^"']+)["']/i,
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image(?:secure_url)?["']/i,
    /<meta\b[^>]*name=["']twitter:image[:\w]*["'][^>]*content=["']([^"']+)["']/i,
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*name=["']twitter:image[:\w]*["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    const raw = m?.[1];
    if (raw) {
      try {
        return new URL(raw.trim(), pageUrl).toString();
      } catch {
        return null;
      }
    }
  }
  return null;
}

type WishImageResult =
  | { path: string }
  | { path: null; reason: "not-found" | "failed" };

async function fetchWishImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  childId: number,
  wishId: number,
  link: string
): Promise<WishImageResult> {
  let finalUrl = link;
  let html: string;
  try {
    const res = await fetch(link, {
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ChristmasGifts/1.0)" },
    });
    if (!res.ok) return { path: null, reason: "failed" };
    finalUrl = res.url || link;
    html = await res.text();
  } catch {
    return { path: null, reason: "failed" };
  }
  const imageUrl = extractOgImage(html, finalUrl);
  if (!imageUrl) return { path: null, reason: "not-found" };
  let blob: Blob;
  let ext: string;
  try {
    const res = await fetch(imageUrl, {
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ChristmasGifts/1.0)" },
    });
    if (!res.ok) return { path: null, reason: "failed" };
    const contentType = (res.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    ext = WISH_IMAGE_EXT[contentType];
    if (!ext) return { path: null, reason: "not-found" };
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > WISH_IMAGE_MAX_BYTES) {
      return { path: null, reason: "failed" };
    }
    blob = new Blob([buf], { type: contentType });
  } catch {
    return { path: null, reason: "failed" };
  }
  const path = `${childId}/${wishId}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}.${ext}`;
  const { error } = await supabase.storage
    .from("wish-images")
    .upload(path, blob, { contentType: blob.type });
  if (error) return { path: null, reason: "failed" };
  return { path };
}

async function removeWishImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  imagePath: string | null
): Promise<void> {
  if (!imagePath) return;
  await supabase.storage.from("wish-images").remove([imagePath]);
}

function validateWishPhoto(photo: FormDataEntryValue | null): string | null {
  if (!(photo instanceof Blob) || photo.size === 0) return null;
  if (!WISH_IMAGE_EXT[photo.type]) {
    return "Dozwolone formaty: JPG, PNG, WebP.";
  }
  if (photo.size > WISH_IMAGE_MAX_BYTES) {
    return "Zdjęcie może mieć maks. 4 MB.";
  }
  return null;
}

async function storeWishPhoto(
  supabase: Awaited<ReturnType<typeof createClient>>,
  childId: number,
  wishId: number,
  photo: Blob
): Promise<string | null> {
  const ext = WISH_IMAGE_EXT[photo.type];
  if (!ext) return null;
  const path = `${childId}/${wishId}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}.${ext}`;
  const { error } = await supabase.storage
    .from("wish-images")
    .upload(path, photo, { contentType: photo.type });
  if (error) return null;
  return path;
}

export async function addChildWish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const childId = Number(formData.get("child_id"));
  const text = String(formData.get("text") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();
  if (!Number.isInteger(childId)) {
    return { ok: false, error: "Nieprawidłowe dziecko." };
  }
  if (!(await isChildParent(supabase, user.id, childId))) {
    return { ok: false, error: "Tylko rodzic może zarządzać życzeniami dziecka." };
  }
  if (!text) return { ok: false, error: "Wpisz, czego dziecko sobie życzy." };
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return { ok: false, error: "Link musi zaczynać się od http:// lub https://" };
  }
  const parsedPrice = parsePrice(priceRaw);
  if (parsedPrice.kind === "invalid") {
    return { ok: false, error: "Cena musi być dodatnią liczbą." };
  }
  const price = parsedPrice.kind === "value" ? parsedPrice.grosze / 100 : null;
  const photo = formData.get("photo");
  const photoError = validateWishPhoto(photo);
  if (photoError) return { ok: false, error: photoError };
  const { data: top } = await supabase
    .from("child_wishes")
    .select("pos")
    .eq("child_id", childId)
    .order("pos", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: inserted, error } = await supabase
    .from("child_wishes")
    .insert({
      child_id: childId,
      text,
      link: link || null,
      price,
      pos: (top?.pos ?? 0) + 1,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  if (inserted) {
    if (photo instanceof Blob && photo.size > 0) {
      const path = await storeWishPhoto(supabase, childId, inserted.id, photo);
      if (path) {
        await supabase
          .from("child_wishes")
          .update({ image_path: path, image_source: "upload" })
          .eq("id", inserted.id);
      }
    } else if (link) {
      const img = await fetchWishImage(supabase, childId, inserted.id, link);
      if (img.path) {
        await supabase
          .from("child_wishes")
          .update({ image_path: img.path, image_source: "og" })
          .eq("id", inserted.id);
      }
    }
  }
  revalidatePath("/");
  return { ok: true };
}

export async function editChildWish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  const link = String(formData.get("link") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "").trim();
  if (!Number.isInteger(id)) {
    return { ok: false, error: "Nieprawidłowe życzenie." };
  }
  const { data: wishRow } = await supabase
    .from("child_wishes")
    .select("child_id, link, image_path, image_source")
    .eq("id", id)
    .maybeSingle();
  if (!wishRow) return { ok: false, error: "Nieprawidłowe życzenie." };
  if (!(await isChildParent(supabase, user.id, wishRow.child_id))) {
    return { ok: false, error: "Tylko rodzic może zarządzać życzeniami dziecka." };
  }
  if (!text) return { ok: false, error: "Wpisz, czego dziecko sobie życzy." };
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return { ok: false, error: "Link musi zaczynać się od http:// lub https://" };
  }
  const parsedPrice = parsePrice(priceRaw);
  if (parsedPrice.kind === "invalid") {
    return { ok: false, error: "Cena musi być dodatnią liczbą." };
  }
  const price = parsedPrice.kind === "value" ? parsedPrice.grosze / 100 : null;
  const photo = formData.get("photo");
  const photoError = validateWishPhoto(photo);
  if (photoError) return { ok: false, error: photoError };
  const removePhoto = formData.get("remove_photo") === "1";
  const { error } = await supabase
    .from("child_wishes")
    .update({ text, link: link || null, price })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (photo instanceof Blob && photo.size > 0) {
    const path = await storeWishPhoto(supabase, wishRow.child_id, id, photo);
    if (path) {
      await removeWishImage(supabase, wishRow.image_path);
      await supabase
        .from("child_wishes")
        .update({ image_path: path, image_source: "upload" })
        .eq("id", id);
    }
  } else if (removePhoto) {
    await removeWishImage(supabase, wishRow.image_path);
    await supabase
      .from("child_wishes")
      .update({ image_path: null, image_source: null })
      .eq("id", id);
  } else {
    const newLink = link || null;
    if (newLink !== (wishRow.link ?? null) && wishRow.image_source !== "upload") {
      await removeWishImage(supabase, wishRow.image_path);
      let imagePath: string | null = null;
      if (newLink) {
        const img = await fetchWishImage(supabase, wishRow.child_id, id, newLink);
        if (img.path) imagePath = img.path;
      }
      await supabase
        .from("child_wishes")
        .update({
          image_path: imagePath,
          image_source: imagePath ? "og" : null,
        })
        .eq("id", id);
    }
  }
  revalidatePath("/");
  return { ok: true };
}

export async function fetchChildWishImage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) {
    return { ok: false, error: "Nieprawidłowe życzenie." };
  }
  const { data: wishRow } = await supabase
    .from("child_wishes")
    .select("child_id, link, image_path")
    .eq("id", id)
    .maybeSingle();
  if (!wishRow) return { ok: false, error: "Nieprawidłowe życzenie." };
  if (!(await isChildParent(supabase, user.id, wishRow.child_id))) {
    return { ok: false, error: "Tylko rodzic może zarządzać życzeniami dziecka." };
  }
  if (!wishRow.link) {
    return { ok: false, error: "To życzenie nie ma linku do sklepu." };
  }
  const img = await fetchWishImage(supabase, wishRow.child_id, id, wishRow.link);
  if (img.path === null) {
    return {
      ok: false,
      error:
        img.reason === "not-found"
          ? "Nie znaleziono zdjęcia produktu na tej stronie."
          : "Nie udało się pobrać zdjęcia. Spróbuj ponownie.",
    };
  }
  await removeWishImage(supabase, wishRow.image_path);
  const { error } = await supabase
    .from("child_wishes")
    .update({ image_path: img.path, image_source: "og" })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function removeChildWish(
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) {
    return { ok: false, error: "Nieprawidłowe życzenie." };
  }
  const { data: wishRow } = await supabase
    .from("child_wishes")
    .select("child_id, image_path")
    .eq("id", id)
    .maybeSingle();
  if (!wishRow) return { ok: false, error: "Nieprawidłowe życzenie." };
  if (!(await isChildParent(supabase, user.id, wishRow.child_id))) {
    return { ok: false, error: "Tylko rodzic może zarządzać życzeniami dziecka." };
  }
  const { error } = await supabase.from("child_wishes").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  await removeWishImage(supabase, wishRow.image_path);
  revalidatePath("/");
  return { ok: true };
}

export async function reserveChildWish(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const wishId = Number(formData.get("wish_id"));
  if (!Number.isInteger(wishId)) {
    return { ok: false, error: "Nieprawidłowy prezent." };
  }
  const isAnonymous = formData.get("is_anonymous") === "1";
  const { error } = await supabase
    .from("child_wish_reservations")
    .insert({
      child_wish_id: wishId,
      user_id: user.id,
      is_anonymous: isAnonymous,
    });
    if (error) {
      return {
        ok: false,
        error:
          error.code === "23505"
            ? "Ten prezent jest już zarezerwowany."
            : error.message,
      };
    }
    return { ok: true };
}

export async function cancelChildWishReservation(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const wishId = Number(formData.get("wish_id"));
  if (!Number.isInteger(wishId)) {
    return { ok: false, error: "Nieprawidłowy prezent." };
  }
  const { error } = await supabase.rpc("cancel_child_wish_reservation", {
    p_wish_id: wishId,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markChildWishPurchased(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const wishId = Number(formData.get("wish_id"));
  if (!Number.isInteger(wishId)) {
    return { ok: false, error: "Nieprawidłowy prezent." };
  }
  const { error } = await supabase.rpc("set_child_wish_purchased", {
    p_wish_id: wishId,
    p_purchased: true,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function unmarkChildWishPurchased(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const wishId = Number(formData.get("wish_id"));
  if (!Number.isInteger(wishId)) {
    return { ok: false, error: "Nieprawidłowy prezent." };
  }
  const { error } = await supabase.rpc("set_child_wish_purchased", {
    p_wish_id: wishId,
    p_purchased: false,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

async function zrutkaForUser(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  zrutkaId: number
): Promise<{
  zrutka: {
    id: number;
    child_wish_id: number;
    creator_id: string;
    target_amount: number;
    status: string;
  };
  isMember: boolean;
} | null> {
  const { data: z } = await supabase
    .from("zrutki")
    .select("id, child_wish_id, creator_id, target_amount, status")
    .eq("id", zrutkaId)
    .maybeSingle();
  if (!z) return null;
  const { data: m } = await supabase
    .from("zrutka_members")
    .select("user_id")
    .eq("zrutka_id", zrutkaId)
    .eq("user_id", userId)
    .maybeSingle();
  return { zrutka: z, isMember: m !== null };
}

export async function createZrutka(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const wishId = Number(formData.get("wish_id"));
  if (!Number.isInteger(wishId) || wishId <= 0) {
    return { ok: false, error: "Nieprawidłowe życzenie." };
  }
  const parsedShare = parsePrice(String(formData.get("share") ?? "").trim());
  if (parsedShare.kind !== "value" || parsedShare.grosze <= 0) {
    return { ok: false, error: "Podaj kwotę swojego udziału." };
  }
  const { data: wish } = await supabase
    .from("child_wishes")
    .select("id, price")
    .eq("id", wishId)
    .maybeSingle();
  if (!wish) return { ok: false, error: "Nieprawidłowe życzenie." };
  const parsedTarget = parsePrice(String(formData.get("target") ?? "").trim());
  let target: number;
  if (parsedTarget.kind === "value") {
    if (parsedTarget.grosze <= 0) {
      return { ok: false, error: "Cel musi być dodatnią kwotą." };
    }
    target = parsedTarget.grosze / 100;
  } else if (wish.price != null) {
    target = wish.price;
  } else {
    return { ok: false, error: "Podaj kwotę celu zrzutki." };
  }
  const { data: reservation } = await supabase
    .from("child_wish_reservations")
    .select("child_wish_id")
    .eq("child_wish_id", wishId)
    .maybeSingle();
  if (reservation) {
    return {
      ok: false,
      error: "Ten prezent jest już zarezerwowany — zrzutka jest niedostępna.",
    };
  }
  const { data: zrutka, error } = await supabase
    .from("zrutki")
    .insert({
      child_wish_id: wishId,
      creator_id: user.id,
      target_amount: target,
    })
    .select("id")
    .single();
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23505"
          ? "To życzenie ma już aktywną zrzutkę."
          : error.message,
    };
  }
  const { error: memberError } = await supabase
    .from("zrutka_members")
    .insert({
      zrutka_id: zrutka.id,
      user_id: user.id,
      share: parsedShare.grosze / 100,
    });
  if (memberError) return { ok: false, error: memberError.message };
  revalidatePath("/");
  return { ok: true };
}

export async function joinZrutka(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const parsedShare = parsePrice(String(formData.get("share") ?? "").trim());
  if (parsedShare.kind !== "value" || parsedShare.grosze <= 0) {
    return { ok: false, error: "Podaj kwotę swojego udziału." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (found.zrutka.status !== "active") {
    return { ok: false, error: "Ta zrzutka jest już zakończona." };
  }
  if (found.isMember) {
    return { ok: false, error: "Jesteś już uczestnikiem tej zrzutki." };
  }
  const { error } = await supabase.from("zrutka_members").insert({
    zrutka_id: zrutkaId,
    user_id: user.id,
    share: parsedShare.grosze / 100,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function updateZrutkaShare(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const parsedShare = parsePrice(String(formData.get("share") ?? "").trim());
  if (parsedShare.kind !== "value" || parsedShare.grosze <= 0) {
    return { ok: false, error: "Podaj kwotę swojego udziału." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (found.zrutka.status !== "active") {
    return { ok: false, error: "Ta zrzutka jest już zakończona." };
  }
  if (!found.isMember) {
    return { ok: false, error: "Nie jesteś uczestnikiem tej zrzutki." };
  }
  const { error } = await supabase
    .from("zrutka_members")
    .update({ share: parsedShare.grosze / 100 })
    .eq("zrutka_id", zrutkaId)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function leaveZrutka(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (found.zrutka.creator_id === user.id) {
    return {
      ok: false,
      error: "Twórca zrzutki nie może z niej wyjść — zakończ zrzutkę.",
    };
  }
  if (!found.isMember) {
    return { ok: false, error: "Nie jesteś uczestnikiem tej zrzutki." };
  }
  const { error } = await supabase
    .from("zrutka_members")
    .delete()
    .eq("zrutka_id", zrutkaId)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function closeZrutka(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (found.zrutka.creator_id !== user.id) {
    return { ok: false, error: "Tylko twórca może zakończyć zrzutkę." };
  }
  if (found.zrutka.status !== "active") {
    return { ok: false, error: "Ta zrzutka jest już zakończona." };
  }
  const { error } = await supabase
    .from("zrutki")
    .update({ status: "closed", closed_at: new Date().toISOString() })
    .eq("id", zrutkaId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function updateZrutkaTarget(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const parsedTarget = parsePrice(String(formData.get("target") ?? "").trim());
  if (parsedTarget.kind !== "value" || parsedTarget.grosze <= 0) {
    return { ok: false, error: "Cel musi być dodatnią kwotą." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (found.zrutka.creator_id !== user.id) {
    return { ok: false, error: "Tylko twórca może zmieniać cel zrzutki." };
  }
  if (found.zrutka.status !== "active") {
    return { ok: false, error: "Ta zrzutka jest już zakończona." };
  }
  const { error } = await supabase
    .from("zrutki")
    .update({ target_amount: parsedTarget.grosze / 100 })
    .eq("id", zrutkaId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function sendZrutkaMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`zrutkachat:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) {
    return { ok: false, error: "Nieprawidłowa zrzutka." };
  }
  const text = String(formData.get("text") ?? "").trim();
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  const found = await zrutkaForUser(supabase, user.id, zrutkaId);
  if (!found) return { ok: false, error: "Nieprawidłowa zrzutka." };
  if (!found.isMember) {
    return { ok: false, error: "Nie masz dostępu do tej rozmowy." };
  }
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("zrutka_chat_messages").insert({
    zrutka_id: zrutkaId,
    sender_id: user.id,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  await supabase
    .from("zrutka_chat_reads")
    .upsert(
      {
        user_id: user.id,
        zrutka_id: zrutkaId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,zrutka_id" }
    );
  return { ok: true };
}

export async function editZrutkaMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("zrutka_chat_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteZrutkaMessage(
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("zrutka_chat_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markZrutkaRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const zrutkaId = Number(formData.get("zrutka_id"));
  if (!Number.isInteger(zrutkaId) || zrutkaId <= 0) return;
  await supabase
    .from("zrutka_chat_reads")
    .upsert(
      {
        user_id: user.id,
        zrutka_id: zrutkaId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,zrutka_id" }
    );
}

async function groupChatForUser(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  groupId: number
): Promise<{ id: number; creatorId: string; isMember: boolean } | null> {
  const { data: g } = await supabase
    .from("group_chats")
    .select("id, creator_id")
    .eq("id", groupId)
    .maybeSingle();
  if (!g) return null;
  const { data: m } = await supabase
    .from("group_chat_members")
    .select("user_id")
    .eq("group_chat_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  return {
    id: g.id as number,
    creatorId: g.creator_id as string,
    isMember: m != null,
  };
}

export async function addGroupMembers(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const groupId = Number(formData.get("group_chat_id"));
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return { ok: false, error: "Nieprawidłowy czat." };
  }
  const memberIds = String(formData.get("member_ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (memberIds.length === 0) {
    return { ok: false, error: "Wybierz co najmniej jedną osobę." };
  }
  const found = await groupChatForUser(supabase, user.id, groupId);
  if (!found) return { ok: false, error: "Nieprawidłowy czat." };
  if (found.creatorId !== user.id) {
    return { ok: false, error: "Tylko twórca może dodawać osoby." };
  }
  const { error } = await supabase
    .from("group_chat_members")
    .upsert(
      memberIds.map((uid) => ({ group_chat_id: groupId, user_id: uid })),
      { onConflict: "group_chat_id,user_id" }
    );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function removeGroupMember(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const groupId = Number(formData.get("group_chat_id"));
  const userId = String(formData.get("user_id") ?? "");
  if (!Number.isInteger(groupId) || groupId <= 0 || !userId) {
    return { ok: false, error: "Nieprawidłowe dane." };
  }
  const found = await groupChatForUser(supabase, user.id, groupId);
  if (!found) return { ok: false, error: "Nieprawidłowy czat." };
  if (found.creatorId !== user.id) {
    return { ok: false, error: "Tylko twórca może usuwać osoby." };
  }
  if (userId === found.creatorId) {
    return { ok: false, error: "Twórca może tylko odejść z czatu." };
  }
  const { error } = await supabase
    .from("group_chat_members")
    .delete()
    .eq("group_chat_id", groupId)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function leaveGroupChat(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const groupId = Number(formData.get("group_chat_id"));
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return { ok: false, error: "Nieprawidłowy czat." };
  }
  const { error } = await supabase
    .from("group_chat_members")
    .delete()
    .eq("group_chat_id", groupId)
    .eq("user_id", user.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function sendGroupChatMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  if (isRateLimited(`groupchat:${user.id}`, 10, 60_000)) {
    return { ok: false, error: "Zbyt wiele wiadomości. Spróbuj za chwilę." };
  }
  const groupId = Number(formData.get("group_chat_id"));
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return { ok: false, error: "Nieprawidłowy czat." };
  }
  const text = String(formData.get("text") ?? "").trim();
  if (text.length > 500) {
    return { ok: false, error: "Wiadomość: maks. 500 znaków." };
  }
  const found = await groupChatForUser(supabase, user.id, groupId);
  if (!found) return { ok: false, error: "Nieprawidłowy czat." };
  if (!found.isMember) {
    return { ok: false, error: "Nie masz dostępu do tej rozmowy." };
  }
  const photo = await uploadChatPhoto(supabase, user.id, formData);
  if (photo.error) return { ok: false, error: photo.error };
  if (!text && !photo.path) {
    return { ok: false, error: "Wpisz wiadomość lub dodaj zdjęcie." };
  }
  const imageWidth = chatPhotoSize(formData.get("image_width"));
  const imageHeight = chatPhotoSize(formData.get("image_height"));
  const { error } = await supabase.from("group_chat_messages").insert({
    group_chat_id: groupId,
    sender_id: user.id,
    text,
    image_path: photo.path,
    image_width: imageWidth,
    image_height: imageHeight,
    reply_to_id: replyToIdOf(formData),
  });
  if (error) return { ok: false, error: error.message };
  await supabase
    .from("group_chat_reads")
    .upsert(
      {
        user_id: user.id,
        group_chat_id: groupId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,group_chat_id" }
    );
  return { ok: true };
}

export async function editGroupChatMessage(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  const text = String(formData.get("text") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  if (!text || text.length > 500) {
    return { ok: false, error: "Wiadomość: 1–500 znaków." };
  }
  const { error } = await supabase
    .from("group_chat_messages")
    .update({ text, edited_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteGroupChatMessage(
  formData: FormData
): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "Nieprawidłowa wiadomość." };
  }
  const { error } = await supabase
    .from("group_chat_messages")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("sender_id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function markGroupChatRead(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const groupId = Number(formData.get("group_chat_id"));
  if (!Number.isInteger(groupId) || groupId <= 0) return;
  await supabase
    .from("group_chat_reads")
    .upsert(
      {
        user_id: user.id,
        group_chat_id: groupId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,group_chat_id" }
    );
}
