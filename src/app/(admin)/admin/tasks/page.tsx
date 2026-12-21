import { redirect } from "next/navigation";
import { TasksApp } from "@/components/admin/tasks/TasksApp";
import { getAdminRequestContext } from "@/lib/authz/admin-request-context";
import { getBoard, isSuperAdmin } from "@/modules/workspace/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tasks" };

/** Admin Tasks workspace: super admins only (also guarded by the admin route map). */
export default async function AdminTasksPage() {
  const ctx = await getAdminRequestContext();
  if (!isSuperAdmin(ctx)) redirect("/admin/dashboard");
  const board = await getBoard(ctx);
  return <TasksApp initial={board} />;
}
