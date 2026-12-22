import { dispatch } from "@/server/api/router";
import "@/server/api/account";
import "@/server/api/projects";
import "@/server/api/admin";

export const dynamic = "force-dynamic";
export { dispatch as GET, dispatch as POST, dispatch as PUT, dispatch as PATCH, dispatch as DELETE };
