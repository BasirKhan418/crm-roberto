import { describe, expect, it } from "vitest"

import { userInitials } from "@/lib/user-initials"

describe("test report v3 (display): avatar initials", () => {
  it("never shows one round letter on its own", () => {
    expect(userInitials("Olavo")).toBe("OL")
    expect(userInitials("Olavo Silva")).toBe("OS")
    expect(userInitials("  élodie   durand  dupont ")).toBe("ÉD")
    expect(userInitials("O")).toBe("O")
  })

  it("falls back when the name is empty", () => {
    expect(userInitials("")).toBe("U")
    expect(userInitials(undefined, "?")).toBe("?")
  })
})
