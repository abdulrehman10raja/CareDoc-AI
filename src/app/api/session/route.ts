import { run } from "@/server/platform/runtime";
export async function POST(request: Request) {
  return run(request, "session");
}
export async function DELETE(request: Request) {
  return run(request, "reset");
}
