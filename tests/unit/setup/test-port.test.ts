import { describe, expect, it } from "vitest";

import { parseTestPort } from "../../setup/test-env";

describe("parseTestPort (M05/pre: parallel test servers)", () => {
  it.each([[undefined], [""], ["  "]])("defaults to 3100 for %j", (value) => {
    expect(parseTestPort(value)).toBe(3100);
  });

  it.each([["3101", 3101], ["3102", 3102], ["65535", 65535], ["1024", 1024]])("reads %s", (value, port) => {
    expect(parseTestPort(value)).toBe(port);
  });

  it.each([["abc"], ["3100.5"], ["80"], ["70000"], ["-1"]])("rejects %s", (value) => {
    expect(() => parseTestPort(value)).toThrow(/TEST_PORT must be an integer/);
  });
});
