import { NextResponse } from "next/server";
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED, requireOrgAdminApi } from "@/lib/auth/api-admin";
import { purgeBeforeDelete, type DeleteRequest } from "@/lib/preview/purge";
import { countPathAttempts, type PathAttempts } from "@/lib/preview/runs";

/**
 *   PATCH  /api/learning-paths/[id]
 *   DELETE /api/learning-paths/[id]
 *
 * PATCH is admin-only via RLS; DELETE checks the caller's role itself (see the
 * handler). PATCH accepts any subset of: name, description,
 * duration_minutes, is_active, thumbnail_url, visibility, sequence_mode.
 */

const VISIBILITY_VALUES = ["private", "org_public"] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

const SEQUENCE_MODE_VALUES = ["strict", "random"] as const;
type SequenceMode = (typeof SEQUENCE_MODE_VALUES)[number];

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    description?: string | null;
    duration_minutes?: number | string | null;
    is_active?: boolean;
    thumbnail_url?: string | null;
    visibility?: string;
    sequence_mode?: string;
  };
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.name === "string" && body.name.trim()) {
    update.name = body.name.trim();
  }
  if (body.description !== undefined) {
    update.description =
      typeof body.description === "string"
        ? body.description.trim() || null
        : null;
  }
  if (body.duration_minutes !== undefined) {
    if (body.duration_minutes === null || body.duration_minutes === "") {
      update.duration_minutes = null;
    } else {
      const n =
        typeof body.duration_minutes === "string"
          ? parseInt(body.duration_minutes, 10)
          : body.duration_minutes;
      if (!Number.isFinite(n) || n < 0) {
        return NextResponse.json(
          { error: "duration_minutes must be a non-negative integer" },
          { status: 400 }
        );
      }
      update.duration_minutes = n;
    }
  }
  if (typeof body.is_active === "boolean") {
    update.is_active = body.is_active;
  }
  if (body.thumbnail_url !== undefined) {
    update.thumbnail_url = body.thumbnail_url || null;
  }
  if (body.visibility !== undefined) {
    if (!VISIBILITY_VALUES.includes(body.visibility as Visibility)) {
      return NextResponse.json(
        {
          error: `visibility must be one of: ${VISIBILITY_VALUES.join(", ")}`,
        },
        { status: 400 }
      );
    }
    update.visibility = body.visibility;
  }
  if (body.sequence_mode !== undefined) {
    if (!SEQUENCE_MODE_VALUES.includes(body.sequence_mode as SequenceMode)) {
      return NextResponse.json(
        {
          error: `sequence_mode must be one of: ${SEQUENCE_MODE_VALUES.join(", ")}`,
        },
        { status: 400 }
      );
    }
    update.sequence_mode = body.sequence_mode;
  }

  if (Object.keys(update).length === 1) {
    return NextResponse.json({ ok: true, noop: true });
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("learning_paths")
    .update(update)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

const PATH_HAS_ATTEMPTS = "This Learning Path has learner attempts. Deactivate it instead.";
const PATH_KEPT_ATTEMPTS = "This item holds earlier staff attempts that are kept. Archive it instead";
const PATH_HAS_RECORDS = "This item has learner records (requests or completions). Archive it instead";
const PREVIEW_ADDED = "Preview data was added while deleting. Try again";

/** The 409 of a path that attempts hold, or null when none does. */
function heldByAttempts(held: PathAttempts): string | null {
  if (held.tagged === 0) return null;
  return held.byRole === held.tagged ? PATH_KEPT_ATTEMPTS : PATH_HAS_ATTEMPTS;
}

/**
 * Why the database refused the path's delete (23503), read once (ADR 0024
 * step 85): an attempt, a learner's request, a completion of the path or of
 * one of its steps, or a test run started in the meantime.
 */
async function refusalOf(svc: SupabaseClient, pathId: string): Promise<string> {
  const held = heldByAttempts(await countPathAttempts(svc, pathId));
  if (held) return held;
  for (const [table, column] of [
    ["attempt_requests", "learning_path_id"],
    ["learning_path_completions", "path_id"],
    ["learning_path_step_completions", "path_id"],
  ] as const) {
    const { data, error } = await svc.from(table).select("id").eq(column, pathId).limit(1);
    if (error) throw new Error(`${table} read failed: ${error.message}`);
    if ((data ?? []).length > 0) return PATH_HAS_RECORDS;
  }
  return PREVIEW_ADDED;
}

/**
 * Deletes a Learning Path of the caller's organisation (ADR 0024 steps 40 and
 * 85). Body: { orgSlug, confirm?, selection_hash? }. The caller must be an
 * administrator of that organisation; a path of another one is a 404.
 *
 * Without `confirm` it answers { deleted: false, counts, selection_hash }, the
 * summary of the preview data the delete takes along, and deletes nothing.
 * With `confirm` and that hash: the preview data, then the path. In this order:
 *   1. any attempt with the path's tag refuses (409); learner history stays;
 *   2. the preview data is counted, then purged (lib/preview/purge.ts): 503
 *      when a call fails, also on a database without 0107; 409 when a preview
 *      is kept for review;
 *   3. the path, on the caller's session. No row back is a 404. When a key
 *      refuses it (23503) the route reads why once and answers 409.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = ((await request.json().catch(() => null)) ?? {}) as DeleteRequest & { orgSlug?: unknown };
  const auth = await requireOrgAdminApi(typeof body.orgSlug === "string" ? body.orgSlug : null);
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { supabase, org, userId } = auth;

  const notFound = () => NextResponse.json({ error: "Learning Path not found" }, { status: 404 });
  const { data: found, error: findError } = await supabase
    .from("learning_paths")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  // An id that is not a uuid names no path.
  if (findError && findError.code !== "22P02") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (!found) return notFound();

  // Attempts and preview data belong to other users: the service role, after
  // the admin check.
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  let held: string | null;
  try {
    held = heldByAttempts(await countPathAttempts(svc, id));
  } catch (e) {
    console.warn("[learning-paths] delete: attempts not counted:", e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: "Could not check learner history. Nothing was deleted. Try again" }, { status: 503 });
  }
  if (held) return NextResponse.json({ error: held }, { status: 409 });

  const purge = await purgeBeforeDelete(svc, { orgId: org.id, actorId: userId, scope: { learning_path_id: id } }, body);
  if (!purge.go) return NextResponse.json(purge.body, { status: purge.status });

  const { data: deleted, error } = await supabase
    .from("learning_paths")
    .delete()
    .eq("id", id)
    .eq("organization_id", org.id)
    .select("id");
  if (error?.code === "23503") {
    try {
      return NextResponse.json({ error: await refusalOf(svc, id) }, { status: 409 });
    } catch (e) {
      console.warn("[learning-paths] delete: refusal not read:", e instanceof Error ? e.message : "unknown");
      return NextResponse.json({ error: "The Learning Path was not deleted, and the reason could not be read. Try again" }, { status: 503 });
    }
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if ((deleted ?? []).length === 0) return notFound();
  return NextResponse.json({ ok: true, deleted: true });
}
