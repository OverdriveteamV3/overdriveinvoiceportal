import { NextResponse } from "next/server";
import { addTask, completeTask, deleteTask, listTasks, setTaskDone, updateTask } from "@/lib/crm/db";
import { crmError, requireCrmAdmin } from "@/lib/crm/http";

export async function GET() {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  try {
    return NextResponse.json({ tasks: await listTasks(profile.profileId) });
  } catch (error) {
    return crmError(error);
  }
}

export async function POST(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  const body = await request.json();
  const action = String(body.action ?? "complete");
  try {
    if (action === "create") {
      const text = String(body.body ?? "").trim();
      if (!text) return NextResponse.json({ error: "Task text is required." }, { status: 400 });
      await addTask({
        profileId: profile.profileId,
        body: text.slice(0, 240),
        dueOn: body.dueOn ? String(body.dueOn) : null,
      });
    } else if (action === "update") {
      const text = String(body.body ?? "").trim();
      if (!text) return NextResponse.json({ error: "Task text is required." }, { status: 400 });
      await updateTask({
        id: String(body.id ?? ""),
        profileId: profile.profileId,
        body: text.slice(0, 240),
        dueOn: body.dueOn ? String(body.dueOn) : null,
      });
    } else if (action === "delete") {
      await deleteTask(String(body.id ?? ""), profile.profileId);
    } else if (typeof body.done === "boolean") {
      await setTaskDone(String(body.id ?? ""), profile.profileId, body.done);
    } else {
      await completeTask(String(body.id ?? ""), profile.profileId);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return crmError(error);
  }
}
