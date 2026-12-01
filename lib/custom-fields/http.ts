import { NextResponse } from "next/server";

/** Response for a repository failure `{ status, message, field? }` (M02 routes). */
export function repositoryFailure(result: { status: number; message: string; field?: string }) {
  return NextResponse.json(
    {
      success: false,
      message: result.message,
      ...(result.field
        ? { errors: [{ field: result.field, message: result.message, code: "custom" }], fieldErrors: { [result.field]: [result.message] } }
        : {}),
    },
    { status: result.status }
  );
}

export function internalError(label: string, error: unknown) {
  console.error(label, error);
  return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
