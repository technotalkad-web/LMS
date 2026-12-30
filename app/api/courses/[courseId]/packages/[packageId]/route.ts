import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSupportedLanguage } from "@/lib/i18n/languages";
import { deactivationRefusal, isReadyVersion, type DeactivationRefusal } from "@/lib/courses/default-rule";
import { isLearnerHistoryError } from "@/lib/courses/learner-history";
import { languageHeld, type LanguageHeld } from "@/lib/preview/runs";

/**
 * PATCH /api/courses/{courseId}/packages/{packageId}
 *
 * Updates package metadata. Admin-only, tenant-scoped. Body fields are
 * all optional — send only the ones you want to change:
 *
 *   { display_name?: string | null, is_active?: boolean, language?: string }
 *
 * - display_name: human-friendly label shown in the picker. NULL falls
 *   back to the canonical native name of the language code.
 * - is_active: false hides the package from the learner picker without
 *   losing learner attempts/data. True re-enables. Hiding the language
 *   that holds the course default answers 409 `default_slot` while another
 *   active language with a ready current version exists (ADR 0008 step 12);
 *   a failed default-slot read answers 503 with nothing changed. Showing or
 *   hiding the default language bumps `courses.updated_at`, since it changes
 *   the course's catalogue availability (step 14).
 * - language: lets admins PROMOTE a legacy NULL-language default
 *   package to a real language code when they\'re adding a 2nd
 *   variant. (E.g. existing course was effectively English; admin
 *   labels it \'en\' before uploading Hindi.)
 *
 * DELETE on this same path lives in DELETE handler below.
 *
 * Closes #158 Phase 1c (PATCH half).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ courseId: string; packageId: string }> }
) {
  const { courseId, packageId } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    display_name?: string | null;
    is_active?: boolean;
    language?: string | null;
    orgSlug?: string;
  };

  if (!body.orgSlug) {
    return NextResponse.json({ error: "orgSlug required" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user: caller } } = await supabase.auth.getUser();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // ADR 0030: the org and the caller's role, from a membership that counts.
  const callerMem = await resolveOrgMembership(supabase, { slug: body.orgSlug }, caller.id);
  if (callerMem === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (callerMem === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = callerMem.org;
  const cr = callerMem.role;
  if (!(cr === "super_owner" || cr === "owner" || cr === "admin")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // Verify the package belongs to a course in this org.
  const { data: pkg } = await svc
    .from("course_packages")
    .select("id, course_id, language, is_active, courses!inner(organization_id)")
    .eq("id", packageId)
    .maybeSingle();
  if (!pkg || (pkg as { course_id: string }).course_id !== courseId) {
    return NextResponse.json({ error: "Package not found" }, { status: 404 });
  }
  const pkgRow = pkg as {
    id: string;
    course_id: string;
    language: string | null;
    is_active: boolean | null;
    courses: { organization_id: string } | Array<{ organization_id: string }>;
  };
  const orgIdFromJoin = Array.isArray(pkgRow.courses)
    ? pkgRow.courses[0]?.organization_id
    : pkgRow.courses?.organization_id;
  if (orgIdFromJoin !== org.id) {
    return NextResponse.json({ error: "Cross-tenant" }, { status: 403 });
  }

  const update: Record<string, unknown> = {};
  if (body.display_name !== undefined) {
    update.display_name = body.display_name?.trim() || null;
  }
  if (body.is_active !== undefined) {
    update.is_active = !!body.is_active;
  }
  if (body.language !== undefined) {
    if (body.language === null) {
      // Demoting back to NULL is rarely useful; allow it but only for
      // the special case where no other NULL package exists on this
      // course (unique-index would block otherwise).
      update.language = null;
    } else {
      if (!isSupportedLanguage(body.language)) {
        return NextResponse.json(
          { error: `Unsupported language code "${body.language}"` },
          { status: 400 }
        );
      }
      // Refuse if another package already has this language on this course.
      const { data: clash } = await svc
        .from("course_packages")
        .select("id")
        .eq("course_id", courseId)
        .eq("language", body.language)
        .neq("id", packageId)
        .maybeSingle();
      if (clash) {
        return NextResponse.json(
          { error: `Course already has a "${body.language}" package` },
          { status: 409 }
        );
      }
      update.language = body.language;
    }
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ ok: true, noop: true });
  }

  // ADR 0008 step 12: the language holding the course default cannot be
  // hidden while another active language with a ready current version
  // exists (set that one as the default first). The only active language
  // may be hidden; the course then has no launchable language until a
  // default is set. Fail closed: a failed read changes nothing (503).
  const activeChanges = update.is_active !== undefined && update.is_active !== (pkgRow.is_active !== false);
  let holdsDefault = false;
  if (activeChanges) {
    const check = await defaultSlotGuard(svc, courseId, packageId);
    if ("error" in check) return defaultSlotReadFailed(check.error);
    holdsDefault = check.holdsDefault;
    if (update.is_active === false && check.refusal) {
      return NextResponse.json({ error: check.refusal.error, message: check.refusal.message }, { status: check.refusal.status });
    }
  }

  const { error } = await svc
    .from("course_packages")
    .update(update)
    .eq("id", packageId);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Showing or hiding the default language changes the course's catalogue
  // availability (step 14): date the course so an `updated_since` delta sees it.
  if (holdsDefault) await touchCourse(svc, courseId);

  return NextResponse.json({ ok: true });
}

/**
 * Does `packageId` hold the course default (the default version belongs to
 * it), and would hiding or deleting it take the default away from learners
 * while another active language with a ready current version could hold it?
 * Reads only; service role (the caller passed the admin and tenant checks).
 * Any failed read answers `{ error }` so the caller changes nothing.
 */
async function defaultSlotGuard(
  svc: SupabaseClient,
  courseId: string,
  packageId: string
): Promise<{ holdsDefault: boolean; refusal: DeactivationRefusal | null } | { error: string }> {
  const { data: c, error: cErr } = await svc.from("courses").select("current_version_id").eq("id", courseId).maybeSingle();
  if (cErr) return { error: cErr.message };
  const defaultVersionId = (c as { current_version_id: string | null } | null)?.current_version_id ?? null;
  if (!defaultVersionId) return { holdsDefault: false, refusal: null };
  const { data: dv, error: dvErr } = await svc.from("course_versions").select("package_id").eq("id", defaultVersionId).maybeSingle();
  if (dvErr) return { error: dvErr.message };
  const holdsDefault = (dv as { package_id: string | null } | null)?.package_id === packageId;
  if (!holdsDefault) return { holdsDefault: false, refusal: null };

  const { data: others, error: oErr } = await svc
    .from("course_packages")
    .select("id, current_version_id")
    .eq("course_id", courseId)
    .eq("is_active", true)
    .neq("id", packageId);
  if (oErr) return { error: oErr.message };
  const currentIds = ((others ?? []) as Array<{ current_version_id: string | null }>)
    .map((p) => p.current_version_id)
    .filter((id): id is string => !!id);
  let otherActiveReadySlotExists = false;
  if (currentIds.length > 0) {
    // select("*") for 0077 deploy safety (upload_status).
    const { data: vers, error: vErr } = await svc.from("course_versions").select("*").in("id", currentIds);
    if (vErr) return { error: vErr.message };
    otherActiveReadySlotExists = ((vers ?? []) as Array<{ upload_status?: string | null }>).some((v) =>
      isReadyVersion(v.upload_status)
    );
  }
  return { holdsDefault, refusal: deactivationRefusal({ holdsDefault, otherActiveReadySlotExists }) };
}

function defaultSlotReadFailed(message: string) {
  console.error("[packages] default-slot check failed:", message);
  return NextResponse.json(
    { error: "Could not check the course default; nothing was changed. Try again." },
    { status: 503 }
  );
}

/** Bumps courses.updated_at (no trigger maintains it). Fail-soft. */
async function touchCourse(svc: SupabaseClient, courseId: string) {
  const { error } = await svc.from("courses").update({ updated_at: new Date().toISOString() }).eq("id", courseId);
  if (error) console.warn("[packages] course updated_at bump failed:", error.message);
}

/**
 * DELETE /api/courses/{courseId}/packages/{packageId}
 *
 * Hard-delete a package. Refuses with 409 if any course_attempts exist
 * for versions in this package (admin should deactivate via PATCH
 * is_active: false instead, preserving learner history). The 409 says which:
 * learner attempts, earlier staff attempts that are kept, or preview data
 * only (ADR 0024 step 85). It deletes no preview data. It refuses with 409
 * `default_slot` when it holds the course default while another active
 * language with a ready current version exists (ADR 0008 step 12).
 *
 * The delete itself runs on the caller's session, never the service role:
 * deleting a package cascades to its course_versions and on to their
 * course_attempts, and the learner-history guard on course_versions (0098,
 * 0100) is skipped for the service role. The count above cannot see an
 * attempt inserted after it; on the session the guard refuses that delete
 * with learner_history_exists (409) and nothing is deleted (ADR 0003 step 10:
 * learner history is never deleted). RLS "org admins write packages" (0030)
 * admits the roles this route admits.
 *
 * Closes #158 Phase 1c (DELETE half).
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ courseId: string; packageId: string }> }
) {
  const { courseId, packageId } = await params;
  const url = new URL(request.url);
  const orgSlug = url.searchParams.get("orgSlug");
  if (!orgSlug) return NextResponse.json({ error: "orgSlug required" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user: caller } } = await supabase.auth.getUser();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // ADR 0030: the org and the caller's role, from a membership that counts.
  const callerMem = await resolveOrgMembership(supabase, { slug: orgSlug }, caller.id);
  if (callerMem === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (callerMem === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = callerMem.org;
  const cr = callerMem.role;
  if (!(cr === "super_owner" || cr === "owner" || cr === "admin")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // Tenant guard: the course must belong to the caller's org. The caller is only
  // authorized as admin of `orgSlug`; the reads below run on the service-role
  // client (bypasses RLS), and the delete itself on the caller's session (see
  // the comment above the handler). Without this, an admin of org A could delete a
  // package from org B's course by passing org B's courseId/packageId. (The PATCH
  // handler already does this join; DELETE was missing it.)
  const { data: courseOwner } = await svc
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!courseOwner) {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }

  // Verify package belongs to this course before anything of it is counted.
  const { data: pkg } = await svc
    .from("course_packages").select("id, course_id").eq("id", packageId).maybeSingle();
  if (!pkg || (pkg as { course_id: string }).course_id !== courseId) {
    return NextResponse.json({ error: "Package not found" }, { status: 404 });
  }

  // Refuse if any course_attempts exist for versions in this package.
  // A count that cannot be read refuses too (503).
  const { data: versions, error: versionsError } = await svc
    .from("course_versions")
    .select("id")
    .eq("package_id", packageId);
  const versionIds = ((versions ?? []) as Array<{ id: string }>).map((v) => v.id);
  let held: LanguageHeld = null;
  try {
    if (versionsError) throw new Error(`versions read failed: ${versionsError.message}`);
    if (versionIds.length > 0) held = await languageHeld(svc, packageId, versionIds);
  } catch (e) {
    console.warn("[packages] delete: attempts not counted:", e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: "Could not check learner history. Nothing was deleted. Try again" }, { status: 503 });
  }
  if (held) {
    const why = {
      learner: `Cannot delete: ${held.count} learner attempts exist on this language. Deactivate instead (PATCH { is_active: false }) to preserve history.`,
      "by-role": "Earlier staff attempts are kept on this language. Deactivate it instead",
      preview: "Only preview data exists on this language. Delete this course's preview data in Preview Reports, then delete the language",
    }[held.by];
    return NextResponse.json({ error: why, attempt_count: held.count }, { status: 409 });
  }

  // ADR 0008 step 12, applied to delete: deleting the language that holds
  // the course default clears the default (the FK sets it to null), so it is
  // refused while another active language with a ready current version could
  // hold it. Fail closed on a failed read.
  const check = await defaultSlotGuard(svc, courseId, packageId);
  if ("error" in check) return defaultSlotReadFailed(check.error);
  if (check.refusal) {
    return NextResponse.json(
      {
        error: check.refusal.error,
        message: "This language holds the course default. Set another language as the default first, then delete this one.",
      },
      { status: check.refusal.status }
    );
  }

  const { data: deleted, error } = await supabase
    .from("course_packages")
    .delete()
    .eq("id", packageId)
    .select("id");
  if (error) {
    if (isLearnerHistoryError(error)) {
      return NextResponse.json(
        {
          error: "Cannot delete: learner attempts exist on this language. Deactivate instead (PATCH { is_active: false }) to preserve history.",
          attempt_count: null,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  // RLS filters rather than errors: no row back means nothing was deleted
  // here. A concurrent delete already removed it (404); otherwise RLS refused.
  if (((deleted ?? []) as unknown[]).length !== 1) {
    const { data: stillThere } = await svc.from("course_packages").select("id").eq("id", packageId).maybeSingle();
    if (!stillThere) return NextResponse.json({ error: "Package not found" }, { status: 404 });
    return NextResponse.json({ error: "Package not deleted" }, { status: 403 });
  }

  // The default went with it: date the course for catalogue deltas.
  if (check.holdsDefault) await touchCourse(svc, courseId);

  return NextResponse.json({ ok: true });
}
