import { mostSevere } from "./index";

describe("mostSevere", () => {
  it("returns ALLOW when no rules fired", () => {
    expect(mostSevere([])).toBe("ALLOW");
  });

  it("prefers ESCALATE over ALLOW", () => {
    expect(mostSevere(["ALLOW", "ESCALATE"])).toBe("ESCALATE");
  });

  it("prefers REJECT over everything", () => {
    expect(mostSevere(["ESCALATE", "REJECT", "ALLOW"])).toBe("REJECT");
  });
});
